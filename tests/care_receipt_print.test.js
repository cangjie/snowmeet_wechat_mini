const test = require('node:test');
const assert = require('node:assert/strict');
const { loadComponent } = require('./reception_harness');

// 标签上的「今日 / 明日」按打印当天算，测试要把当天钉住
function freeze(t, iso) {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ['Date'], now: new Date(iso).getTime() });
}

function receipt(t, { created = '2026-10-25T12:11:00', bizDate = created, pickDate = null, urgent = 0, now = bizDate } = {}) {
  const previousApp = global.getApp;
  global.getApp = () => ({ globalData: {} });
  t.after(() => { global.getApp = previousApp; });
  const care = { id: 25757, equipment: '双板', brand: '测试品牌', scale: '180', need_edge: 1, need_wax: 0,
    free_wax: 0, need_unwax: 0, task_flow_code: 'WF-261025-001', customerName: '测试顾客', customerCell: '',
    create_date: created, member_pick_date: pickDate, urgent };
  const order = { id: 72071, code: 'WF_YH_261025_00006', biz_date: bizDate, paidAmount: 0 };
  const component = loadComponent('components/care/print_care_label.js', {}, { care, order });
  Object.assign(component.data, { order, connectingIndex: 0, availablePrinters: [{ printer: { name: 'GP-3120TUC' } }] });
  return label => {
    freeze(t, now);
    return new TextDecoder('gb18030').decode(Uint8Array.from(component.getCommand(label)));
  };
}

for (const label of ['【存根】', '【客户联】']) {
  test(label + '：已付款购卡养护无取板日期仍可生成实际打印指令', t => {
    const print = receipt(t);
    const command = print(label);
    assert.match(command, /"明日\(10-26\)"/);
    assert.match(command, /https:\/\/mini\.snowmeet\.top\/mapp\/admin\/care\/care_order_detail\?orderId=72071&careId=25757/);
    assert.match(command, /PRINT 1,1/);
  });

  test(label + '：立等默认当日，已指定取板日期优先', t => {
    const urgentPrint = receipt(t, { urgent: 1 });
    assert.match(urgentPrint(label), /"今日\(10-25\)"/);
    const scheduledPrint = receipt(t, { pickDate: '2026-10-30T00:00:00' });
    assert.match(scheduledPrint(label), /"10-30"/);
    // 过了取板日期再补打：只写日期
    assert.match(receipt(t, { now: '2026-10-28T09:00:00' })(label), /"10-26"/);
  });

  test(label + '：跨月、跨年仍为次日取板，采用订单业务日期', t => {
    const monthEnd = receipt(t, { created: '2026-10-30T18:00:00', bizDate: '2026-10-31T12:00:00' });
    assert.match(monthEnd(label), /"明日\(11-1\)"/);
    assert.match(monthEnd(label), /订单日期：10-31/);
    const yearEnd = receipt(t, { created: '2026-12-31T18:00:00' });
    assert.match(yearEnd(label), /"明日\(1-1\)"/);
  });
}

// ---- 含包 / 含杖：存根打两张，标签上写明 ----
function printWith(t, careExtra) {
  const previousApp = global.getApp;
  global.getApp = () => ({ globalData: {} });
  t.after(() => { global.getApp = previousApp; });
  const care = Object.assign({ id: 25757, equipment: '双板', brand: '测试品牌', scale: '180', need_edge: 1, need_wax: 0,
    free_wax: 0, need_unwax: 0, task_flow_code: 'WF-261025-001', customerName: '测试顾客', customerCell: '',
    create_date: '2026-10-25T12:11:00', urgent: 0 }, careExtra);
  const order = { id: 72071, code: 'WF_YH_261025_00006', biz_date: '2026-10-25T12:11:00', paidAmount: 0 };
  const component = loadComponent('components/care/print_care_label.js', {}, { care, order });
  Object.assign(component.data, { order, connectingIndex: 0, availablePrinters: [{ printer: { name: 'GP-3120TUC' } }] });
  const text = label => new TextDecoder('gb18030').decode(Uint8Array.from(component.getCommand(label)));
  return { component, text };
}

// 装备那一行：「双板 Salomon - 170」，带包 / 杖时后面空一格加括号（用户 2026-12-12）
const EQUIP = /TEXT 20,138,"(TSS\d+)\.BF2",0,1,1,"([^"]*)"/;
const equipLine = command => command.match(EQUIP).slice(1);

test('含包：存根打两张，长度后面写「(包)」；顾客联一张，也写', t => {
  const { component, text } = printWith(t, { with_bag: true });
  const stub = text('【存根】');
  assert.equal(component.data.copies, 2);
  assert.deepEqual(equipLine(stub), ['TSS32', '双板 测试品牌 - 180 (包)']);
  assert.doesNotMatch(stub, /含包|含杖|杖/);
  const receiptText = text('【客户联】');
  assert.equal(component.data.copies, 1);
  assert.deepEqual(equipLine(receiptText), ['TSS32', '双板 测试品牌 - 180 (包)']);
});

test('含杖：存根打两张，长度后面写「(杖)」', t => {
  const { component, text } = printWith(t, { with_pole: true });
  const stub = text('【存根】');
  assert.equal(component.data.copies, 2);
  assert.deepEqual(equipLine(stub), ['TSS32', '双板 测试品牌 - 180 (杖)']);
  assert.doesNotMatch(stub, /含包|含杖|包/);
});

test('不含包也不含杖（含历史数据 NULL / false）：存根一张，长度后面什么都不写', t => {
  for (const flags of [{}, { with_bag: null, with_pole: null }, { with_bag: false, with_pole: false }]) {
    const { component, text } = printWith(t, flags);
    const stub = text('【存根】');
    assert.equal(component.data.copies, 1, JSON.stringify(flags));
    assert.deepEqual(equipLine(stub), ['TSS32', '双板 测试品牌 - 180']);
  }
});

test('既含包又含杖：写「(包+杖)」，存根两张', t => {
  const { component, text } = printWith(t, { with_bag: true, with_pole: true });
  const stub = text('【存根】');
  assert.equal(component.data.copies, 2);
  assert.deepEqual(equipLine(stub), ['TSS32', '双板 测试品牌 - 180 (包+杖)']);
});

test('装备那一行太长、原字号会打不下时，只把这一行改小一号', t => {
  const long = printWith(t, { with_pole: true, brand: 'Black Diamond Equipment' });
  assert.deepEqual(equipLine(long.text('【存根】')), ['TSS24', '双板 Black Diamond Equipment - 180 (杖)']);
  const short = printWith(t, { with_pole: true, brand: 'Black Diamond/黑钻' });
  assert.deepEqual(equipLine(short.text('【存根】')), ['TSS32', '双板 Black Diamond - 180 (杖)']);
});

test('品牌只印英文名：斜杠后的中文名去掉；只有中文名、或斜杠后不是中文的照印', t => {
  for (const [brand, shown] of [['Salomon/萨洛蒙', 'Salomon'], ['Black Diamond/黑钻', 'Black Diamond'], ['迪卡侬', '迪卡侬'],
    ['K2/Line', 'K2/Line'], ['Burton', 'Burton'], [null, '未填']]) {
    const { text } = printWith(t, { brand });
    for (const label of ['【存根】', '【客户联】']) {
      assert.ok(text(label).includes('"双板 ' + shown + ' - 180"'), String(brand) + ' -> ' + shown);
    }
  }
});

test('打印确认提示：含包 / 含杖时写明共 2 张；没有时还是原来的提示', t => {
  const modals = [];
  const previousWx = global.wx;
  global.wx = { showModal: o => modals.push(o.content) };
  t.after(() => { global.wx = previousWx; });
  printWith(t, { with_bag: true }).component.printCommonLabel({});
  printWith(t, { with_pole: true }).component.printCommonLabel({});
  printWith(t, {}).component.printCommonLabel({});
  assert.deepEqual(modals, ['即将打印【标签存根】，共 2 张（含包）', '即将打印【标签存根】，共 2 张（含杖）', '即将打印【标签存根】']);
});

test('打两张是真的发两遍：存根含包时同一份指令通过蓝牙写出两次，不含时只写一次；顾客联永远一次', t => {
  const bytesWritten = (careExtra, printType) => {
    const { component } = printWith(t, careExtra);
    const writes = [];
    const previousWx = global.wx;
    global.wx = { writeBLECharacteristicValue: o => { writes.push(o.value.byteLength); o.success && o.success({}); o.complete && o.complete({}); }, showToast() {} };
    try {
      Object.assign(component.data, { printType, currentDevice: { deviceId: 'd', writeServiceId: 's', writeUUID: 'w' } });
      component.print({});
    } finally { global.wx = previousWx; }
    const single = component.getCommand(printType === '顾客小票' ? '【客户联】' : '【存根】').length;
    return { total: writes.reduce((a, b) => a + b, 0), single };
  };
  const bag = bytesWritten({ with_bag: true }, '标签存根');
  assert.equal(bag.total, bag.single * 2);
  const plain = bytesWritten({}, '标签存根');
  assert.equal(plain.total, plain.single);
  const receiptBag = bytesWritten({ with_bag: true }, '顾客小票');
  assert.equal(receiptBag.total, receiptBag.single);
});

test('养护存根和客户联完整打印顾客姓名和电话', t => {
  const { text } = printWith(t, { customerName: '张小明', customerCell: '13800138000' });
  for (const label of ['【存根】', '【客户联】']) {
    // 标签上姓名、手机号分两行
    assert.match(text(label), /"张小明"[\s\S]*"13800138000"/);
  }
});

// ---- 第一行【存根】+任务编号；姓名、手机号分两行；右上角取板日期横竖都放大（用户 2026-12-12） ----
function top(t, { printerName = 'GP-3120TUC', label = '【存根】', care = {} } = {}) {
  const { component, text } = printWith(t, Object.assign({ customerName: '张小明', customerCell: '13800138000' }, care));
  component.data.availablePrinters = [{ printer: { name: printerName } }];
  freeze(t, '2026-10-25T09:00:00');
  const { texts } = boxes(text(label));
  // 只有取板日期高度放大
  return { texts, pick: texts.filter(b => b.ym === 2) };
}
const shape = b => [b.text, b.font, b.xm, b.ym];

test('第一行：【存根】/【客户联】后面跟任务编号，原字号', t => {
  for (const label of ['【存根】', '【客户联】']) {
    const row = top(t, { label }).texts.find(b => b.y === 20);
    assert.deepEqual([row.x, row.font, row.text], [20, 'TSS32.BF2', label + ' WF-261025-001']);
  }
});

test('姓名和手机号分两行，右边让给取板日期', t => {
  const lines = top(t).texts.filter(b => b.x === 20 && (b.y === 62 || b.y === 98));
  assert.deepEqual(lines.map(b => [b.y, b.text]), [[62, '张小明'], [98, '13800138000']]);
});

test('取板日期不带「取」字，横竖都放大，存根和客户联一样大', t => {
  for (const label of ['【存根】', '【客户联】']) {
    const at = date => shape(top(t, { label, care: { member_pick_date: date } }).pick[0]);
    assert.deepEqual(at('2026-10-25T00:00:00'), ['今日(10-25)', 'TSS24.BF2', 2, 2]);
    assert.deepEqual(at('2026-10-26T00:00:00'), ['明日(10-26)', 'TSS24.BF2', 2, 2]);
    assert.deepEqual(at('2026-12-30T00:00:00'), ['12-30', 'TSS32.BF2', 2, 2]);
  }
});

test('Printer_ 打印机只用 24 点字，取板日期同样横竖放大', t => {
  const { pick } = top(t, { printerName: 'Printer_001', care: { member_pick_date: '2026-10-26T00:00:00' } });
  assert.deepEqual(shape(pick[0]), ['明日(10-26)', 'TSS24.BF2', 2, 2]);
});

test('姓名特别长时取板日期收窄一档，不压姓名', t => {
  const { pick, texts } = top(t, { care: { customerName: '阿布都热合曼江买买提', member_pick_date: '2026-10-26T00:00:00' } });
  assert.deepEqual(shape(pick[0]), ['明日(10-26)', 'TSS32.BF2', 1, 2]);
  const name = texts.find(b => b.y === 62 && b.x === 20);
  assert.ok(pick[0].x >= name.right + 8, '取板日期压到了姓名');
});

// ---- 版面（用户 2026-12-12 要求）：取板日期在右上角、加大加黑；订单日期在二维码上头 ----
// 标签 75×50mm、203dpi ≈ 600×400 点。按点阵字体估算每段文字占的框：中文占整格，西文半格；二维码 37 格 × 每格 4 点
function boxes(command) {
  const texts = [...command.matchAll(/TEXT (\d+),(\d+),"(TSS(\d+)\.BF2)",0,(\d+),(\d+),"([^"]*)"/g)].map(m => {
    const [x, y, size, xm, ym] = [m[1], m[2], m[4], m[5], m[6]].map(Number);
    const width = [...m[7]].reduce((w, c) => w + (c.charCodeAt(0) > 255 ? size : size / 2), 0) * xm;
    return { x, y, right: x + width, bottom: y + size * ym, xm, ym, font: m[3], text: m[7] };
  });
  const [, qx, qy, cell] = command.match(/QRCODE (\d+),(\d+),L,(\d+),/).map(Number);
  return { texts, qr: { x: qx, y: qy, right: qx + 37 * cell, bottom: qy + 37 * cell, text: '二维码' } };
}
const apart = (a, b) => a.right <= b.x || b.right <= a.x || a.bottom <= b.y || b.bottom <= a.y;
// 纸张实际打得到的右边界（用户 2026-12-12 实打：标称 600 点，靠右的字打不下；线上原版一直印到 540 点）
const RIGHT = 540;
// 每样东西都在能打到的范围内、两两不重叠（加黑的第二遍只和第一遍重叠）
function assertClean(all, twin, original) {
  for (const a of twin ? all.concat(twin) : all) {
    assert.ok(a.x >= 0 && a.right <= RIGHT && a.bottom <= 400, '打不下：' + a.text);
  }
  for (const a of all) {
    for (const b of all) {
      if (a !== b) assert.ok(apart(a, b), '「' + a.text + '」压到了「' + b.text + '」');
    }
    if (twin && a !== original) assert.ok(apart(a, twin), '「' + a.text + '」压到了加黑的取板日期');
  }
}

// 能同时出现的内容全给上
const FULL = { urgent: 1, with_bag: true, with_pole: true, need_wax: 1, seal_board: 1, repair_more: '打磨', repair_memo: '补板底,绑带维修',
  brand: 'Black Diamond/黑钻', member_pick_date: '2026-10-25T00:00:00', customerName: '阿布都热合曼江', customerCell: '13800138000' };

for (const printerName of ['GP-3120TUC', 'Printer_001']) {
  for (const label of ['【存根】', '【客户联】']) {
    for (const [name, extra, now, expected] of [
      ['今天取', {}, '2026-10-25T09:00:00', '今日(10-25)'],
      ['明天取', {}, '2026-10-24T09:00:00', '明日(10-25)'],
      ['以后取', { member_pick_date: '2026-12-30T00:00:00' }, '2026-10-25T09:00:00', '12-30'],
      ['非雪季', { biz_type: '非雪季养护', need_edge: 0 }, '2026-10-25T09:00:00', '今日(10-25)'],
    ]) {
      test(label + '（' + printerName + '，' + name + '）：取板日期在右上角、订单日期在二维码上头，整张不重叠、打得下', t => {
        const { component, text } = printWith(t, Object.assign({}, FULL, extra));
        component.data.availablePrinters = [{ printer: { name: printerName } }];
        component.data.order.paidAmount = 99999;
        freeze(t, now);
        const { texts, qr } = boxes(text(label));
        const pick = texts.filter(b => b.text === expected);
        assert.equal(pick.length, 2);
        assert.deepEqual(pick.map(b => [b.xm, b.ym]), [[2, 2], [2, 2]]);
        assert.deepEqual([pick[1].x - pick[0].x, pick[1].y - pick[0].y], [2, 0]);
        assert.equal(pick[1].right, RIGHT, '要贴着右边');
        const first = texts.find(b => b.y === 20);
        assert.equal(first.text, label + ' (急)WF-261025-001');
        const equip = texts.find(b => b.text.startsWith('双板'));
        assert.ok(pick[0].y >= first.bottom && pick[0].bottom <= equip.y, '要在第一行下面、装备那一行上面');
        const date = texts.find(b => b.text === '订单日期：10-25');
        assert.ok(date.bottom <= qr.y && qr.y - date.bottom <= 12, '订单日期要紧挨在二维码上头');
        assert.ok(Math.abs((date.x + date.right) / 2 - (qr.x + qr.right) / 2) <= 1, '订单日期要对着二维码居中');
        assertClean(texts.filter(b => b !== pick[1]).concat(qr), pick[1], pick[0]);
      });
    }
  }
}

test('内部养护标签没有取板日期，订单日期同样在二维码上头', t => {
  const { component, text } = printWith(t, {});
  component.properties.order.type = '内部养护';
  const command = text('【存根】');
  assert.doesNotMatch(command, /今日|明日| 取"|取板/);
  assert.match(command, /TEXT 344,176,"TSS24\.BF2",0,1,1,"订单日期：10-25"/);
  const { texts, qr } = boxes(command);
  assertClean(texts.concat(qr));
});

// ---- 备注一行放不下时改小字分两行，印在二维码左边（用户 2026-12-12 要求） ----
// 二维码左边留 4 格（16 点）白边，字不能伸进去
function memoLines(t, printerName, memo) {
  const { component, text } = printWith(t, Object.assign({}, FULL, { repair_memo: memo, member_pick_date: '2026-12-30T00:00:00' }));
  component.data.availablePrinters = [{ printer: { name: printerName } }];
  freeze(t, '2026-10-25T09:00:00');
  const { texts, qr } = boxes(text('【存根】'));
  const pick = texts.filter(b => b.text === '12-30');
  assertClean(texts.filter(b => b !== pick[1]).concat(qr), pick[1], pick[0]);
  const lines = texts.filter(b => b.x === 20 && b.y >= 300 && b.y < 350);
  assert.ok(lines.every(b => b.right <= qr.x - 16), '备注伸进了二维码的白边');
  return lines;
}

for (const [printerName, normalFont] of [['GP-3120TUC', 'TSS32.BF2'], ['Printer_001', 'TSS24.BF2']]) {
  test(printerName + '：一行放得下的备注还是一行、原字号', t => {
    const lines = memoLines(t, printerName, '补板底,绑带维修');
    assert.deepEqual(lines.map(b => [b.y, b.font, b.text]), [[305, normalFont, '注：补板底,绑带维修']]);
  });

  test(printerName + '：一行放不下时改小字分两行，字一个不少', t => {
    const memo = '补板底,绑带维修,换固定器螺丝';
    const lines = memoLines(t, printerName, memo);
    assert.deepEqual(lines.map(b => [b.y, b.font]), [[300, 'TSS24.BF2'], [325, 'TSS24.BF2']]);
    assert.equal(lines.map(b => b.text).join(''), '注：' + memo);
  });

  test(printerName + '：24 个汉字两行正好印全，再多一个才在末尾用省略号', t => {
    const memo = '一二三四五六七八九十甲乙丙丁戊己庚辛壬癸子丑寅卯';
    assert.equal(memo.length, 24);
    assert.equal(memoLines(t, printerName, memo).map(b => b.text).join(''), '注：' + memo);
    const cut = memoLines(t, printerName, memo + '辰').map(b => b.text);
    assert.equal(cut.length, 2);
    assert.match(cut[1], /…$/);
    assert.ok(('注：' + memo).startsWith(cut[0] + cut[1].slice(0, -1)), '省略号之前的字要和原备注一致');
  });
}
