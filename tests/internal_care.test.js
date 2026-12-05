const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, loadComponent, tap, settle } = require('./reception_harness');
const util = require('../utils/util');

test('内部养护按批次展开装备，照片预览及翻页按批次计算', async t => {
  const oldApp = global.getApp, oldWx = global.wx, oldRequest = util.performWebRequest;
  const requests = [], previews = [], navigations = [];
  global.getApp = () => ({ globalData: { sessionKey: 's', requestPrefix: 'https://example.test/' }, loginPromiseNew: Promise.resolve() });
  global.wx = { previewImage: x => previews.push(x), navigateTo: x => navigations.push(x.url), showToast: () => {} };
  util.performWebRequest = async url => {
    requests.push(url);
    return { total: 3, completed: 1, batchTotal: 2, staffStats: [], items: url.endsWith('page=1') ? [{ id: 5, code: 'NB_1', shop: '门店', cares: [
      { id: 11, equipment: '单板', brand: 'Burton', serials: 'A', status: '已完成', tasks: [], careImages: [
        { title: '开单照片', image: { file_path_name: '/a.jpg', thumbUrl: '/at.jpg' } },
        { title: '维修前', image: { file_path_name: '/repair.mp4' } },
        { title: '开单照片', image: { file_path_name: '/b.jpg' } }] },
      { id: 12, equipment: '双板', brand: 'Head', serials: 'B', status: '未开始', tasks: [], careImages: [] }
    ] }] : [{ id: 4, code: 'NB_2', cares: [{ id: 13, status: '未开始', tasks: [], careImages: [] }] }] };
  };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; util.performWebRequest = oldRequest; });
  const page = loadPage('pages/careadmin/internal_list/internal_list.js', { IMAGE_HOST: 'https://img.test' });
  await page.onShow();
  assert.equal(page.data.items[0].boards.length, 2);
  assert.equal(page.data.pending, 2);
  assert.equal(page.data.items[0].statusLabel, '进行中');
  assert.equal(page.data.items[0].expanded, false);
  page.toggleBatch(tap({ index: 0 }));
  assert.equal(page.data.items[0].expanded, true);
  page.preview(tap({ index: 0, board: 0 }));
  assert.deepEqual(previews[0], { current: 'https://img.test/a.jpg', urls: ['https://img.test/a.jpg', 'https://img.test/b.jpg'] });
  page.detail(tap({ order: 5, id: 12 }));
  assert.match(navigations[0], /orderId=5&careId=12/);
  page.batchDetail(tap({ order: 5 }));
  assert.match(navigations[1], /orderId=5$/);
  page.more();
  await settle();
  assert.equal(page.data.items.length, 2);
  assert.match(requests[1], /ListBatches\?.*page=2/);
  page.more();
  assert.equal(requests.length, 2);
});

test('内部开单校验照片并一次提交多件装备，重试保留请求编号', async (t) => {
  const oldApp = global.getApp, oldWx = global.wx, oldRequest = util.performWebRequest;
  const sent = [], toasts = [];
  global.getApp = () => ({ globalData: { sessionKey: 'session', requestPrefix: 'https://example.test/' } });
  global.wx = { showToast: x => toasts.push(x.title), redirectTo: () => {} };
  util.performWebRequest = async (url, body) => { sent.push(body); if (sent.length === 1) throw new Error('lost response'); return {}; };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; util.performWebRequest = oldRequest; });
  const page = loadPage('pages/careadmin/internal_create/internal_create.js', {});
  page.onLoad();
  page.setData({ shop: '崇礼旗舰店' });
  await page.submit();
  assert.equal(sent.length, 0);
  assert.equal(toasts[0], '请完成所有装备信息和照片');
  const complete = { equipment: '单板', serials: 'S1', brand: 'Burton', scale: '150', edge: true, edgeDegree: '89', imageIds: [1] };
  page.setData({ items: [complete, { ...complete, equipment: '双板', serials: 'S2', imageIds: [2] }] });
  await page.submit();
  await page.submit();
  assert.equal(sent.length, 2);
  assert.equal(sent[0].equipment.length, 2);
  assert.equal(sent[0].requestId, sent[1].requestId);
});

test('热蜡、机打蜡、养板互斥', () => {
  const oldApp = global.getApp;
  global.getApp = () => ({ globalData: {} });
  try {
    const page = loadPage('pages/careadmin/internal_create/internal_create.js', {});
    page.toggle(tap({ i: 0, key: 'wax' }));
    page.toggle(tap({ i: 0, key: 'machineWax' }));
    assert.equal(page.data.items[0].wax, false);
    assert.equal(page.data.items[0].machineWax, true);
    page.toggle(tap({ i: 0, key: 'maintainBoard' }));
    assert.equal(page.data.items[0].machineWax, false);
    assert.equal(page.data.items[0].maintainBoard, true);
  } finally { global.getApp = oldApp; }
});

test('内部标签显示装备编号，不显示顾客取板和金额', t => {
  const previousApp = global.getApp;
  global.getApp = () => ({ globalData: {} });
  t.after(() => { global.getApp = previousApp; });
  const care = { id: 3, equipment: '单板', brand: '测试', scale: '150', serials: 'BOARD-123', need_edge: 1,
    need_wax: 0, free_wax: 0, need_unwax: 0, task_flow_code: 'NB-261127-3', create_date: '2026-11-27T12:00:00' };
  const order = { type: '内部养护', id: 42, code: 'NB_261127_42', biz_date: '2026-11-27T12:00:00', paidAmount: 0 };
  const printer = loadComponent('components/care/print_care_label.js', {}, { care, order });
  Object.assign(printer.data, { order, connectingIndex: 0, availablePrinters: [{ printer: { name: 'GP-3120TUC' } }] });
  const command = new TextDecoder('gb18030').decode(Uint8Array.from(printer.getCommand('【存根】')));
  assert.match(command, /装备编号：BOARD-123/);
  assert.match(command, /内部养护/);
  assert.doesNotMatch(command, /取板|金额：/);
});

const BOARDS = [{ id: 1, brand_name: 'Burton', displayedName: 'Burton/伯顿' }];
const SKIS = [{ id: 2, brand_name: 'Atomic', displayedName: 'Atomic/阿托米克' }];
const NITRO = { id: 3, brand_name: 'Nitro', displayedName: 'Nitro/尼卓' };

function openCreate(t, fake) {
  const oldApp = global.getApp, oldWx = global.wx, oldRequest = util.performWebRequest;
  const toasts = [], asked = [], added = [], sent = [];
  global.getApp = () => ({ globalData: { sessionKey: 'session', requestPrefix: 'https://example.test/' } });
  global.wx = { showToast: x => toasts.push(x.title), redirectTo: () => {} };
  util.performWebRequest = async (url, body) => { sent.push(body); return {}; };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; util.performWebRequest = oldRequest; });
  const page = loadPage('pages/careadmin/internal_create/internal_create.js', Object.assign({
    getEquipBrandsPromise: async type => { asked.push(type); return (type === '单板' ? BOARDS : SKIS).slice(); },
    getCareOthersServicePromise: async type => type === '单板' ? ['补板底', '绑带'] : ['补板底', '前固定器'],
    addCareBrandPromise: async (...args) => { added.push(args); return { used: NITRO, aliasName: null, brands: BOARDS.concat([NITRO]) }; }
  }, fake || {}));
  page.onLoad();
  return { page, toasts, asked, added, sent };
}
// 点第 i 件装备的品牌弹出选品牌弹层，再点其中第 index 个品牌
const pick = (page, i, index) => { page.brandTap(tap({ i })); page.brandPicked({ detail: { index } }); };
// 点第 i 件装备的品牌，再点弹层末尾的「＋ 新增品牌」
const pickAdd = (page, i) => { page.brandTap(tap({ i })); page.brandPickerAdd(); };
const names = list => list.map(b => b.displayedName);
const typeInto = (page, field, value) => page.addBrandInput({ currentTarget: { dataset: { field } }, detail: { value } });

test('每件新装备默认修刃、热蜡、刮蜡，可单独调整且互不影响', t => {
  const { page } = openCreate(t);
  const chosen = x => [x.edge, x.wax, x.unwax, x.machineWax, x.maintainBoard, x.repair];
  assert.deepEqual(chosen(page.data.items[0]), [true, true, true, false, false, false]);
  page.add();
  assert.deepEqual(chosen(page.data.items[1]), [true, true, true, false, false, false]);
  page.toggle(tap({ i: 0, key: 'edge' }));
  assert.equal(page.data.items[0].edge, false);
  assert.equal(page.data.items[1].edge, true);
});

test('新增装备自动展开新卡片，点击标题只展开当前卡片且保留录入内容', t => {
  const { page } = openCreate(t);
  assert.equal(page.data.expandedIndex, 0);
  page.setData({ 'items[0].serials': 'BOARD-1', 'items[0].brand': 'Atomic' });
  page.add();
  assert.equal(page.data.expandedIndex, 1);
  assert.equal(page.data.items[0].serials, 'BOARD-1');
  page.toggleEquipment(tap({ i: 0 }));
  assert.equal(page.data.expandedIndex, 0);
  assert.equal(page.data.items[0].brand, 'Atomic');
  page.toggleEquipment(tap({ i: 0 }));
  assert.equal(page.data.expandedIndex, -1);
  page.toggleEquipment(tap({ i: 1 }));
  assert.equal(page.data.expandedIndex, 1);
});

test('删除装备时保持正确的展开项；删除最后一件后重新展开空卡片', t => {
  const { page } = openCreate(t);
  page.add(); page.add();
  page.setData({ 'items[2].serials': 'KEEP' });
  page.remove(tap({ i: 0 }));
  assert.equal(page.data.expandedIndex, 1);
  assert.equal(page.data.items[1].serials, 'KEEP');
  page.remove(tap({ i: 1 }));
  assert.equal(page.data.expandedIndex, 0);
  page.remove(tap({ i: 0 }));
  assert.equal(page.data.items.length, 1);
  assert.equal(page.data.expandedIndex, 0);
  assert.equal(page.data.items[0].serials, '');
});

test('提交时自动展开第一件信息不完整的装备', async t => {
  const { page, sent } = openCreate(t);
  page.setData({ shop: '崇礼旗舰店' });
  page.add();
  assert.equal(page.data.expandedIndex, 1);
  await page.submit();
  assert.equal(page.data.expandedIndex, 0);
  assert.equal(sent.length, 0);
});

test('装备卡片标题切换折叠，删除按钮不触发标题点击', t => {
  const fs = require('node:fs'), path = require('node:path');
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages/careadmin/internal_create/internal_create.wxml'), 'utf8');
  const { page } = openCreate(t);
  assert.match(wxml, /bindtap="toggleEquipment"/);
  assert.match(wxml, /catchtap="remove"/);
  assert.match(wxml, /<block wx:if="\{\{expandedIndex === i\}\}">/);
  assert.equal(typeof page.toggleEquipment, 'function');
});

test('点击照片预览大图，删除只影响当前装备和对应图片编号', async t => {
  const { page, sent, toasts } = openCreate(t);
  const previews = [];
  global.wx.previewImage = x => previews.push(x);
  page.add();
  page.setData({ shop: '崇礼旗舰店', 'items[0].equipment': '双板', 'items[0].serials': 'S1',
    'items[0].brand': 'Atomic', 'items[0].scale': '170', 'items[0].images': ['a.jpg', 'b.jpg'], 'items[0].imageIds': [11, 12],
    'items[1].equipment': '单板', 'items[1].serials': 'S2', 'items[1].brand': 'Burton', 'items[1].scale': '150',
    'items[1].images': ['c.jpg'], 'items[1].imageIds': [13] });
  page.previewPhoto(tap({ i: 0, photoIndex: 1 }));
  assert.deepEqual(previews, [{ current: 'b.jpg', urls: ['a.jpg', 'b.jpg'] }]);
  page.deletePhoto(tap({ i: 0, photoIndex: 0 }));
  assert.deepEqual(page.data.items[0].images, ['b.jpg']);
  assert.deepEqual(page.data.items[0].imageIds, [12]);
  assert.deepEqual(page.data.items[1].imageIds, [13]);
  await page.submit();
  assert.deepEqual(sent[0].equipment.map(x => x.imageIds), [[12], [13]]);
  page.deletePhoto(tap({ i: 0, photoIndex: 0 }));
  await page.submit();
  assert.equal(sent.length, 1);
  assert.ok(toasts.includes('请完成所有装备信息和照片'));
});

test('上传新照片期间删除旧照片，上传完成后图片和编号仍一一对应', async t => {
  let finishUpload;
  const gate = new Promise(resolve => { finishUpload = resolve; });
  const { page } = openCreate(t, { uploadFilePromise: async id => id == null ? gate : { id: 22 } });
  page.setData({ 'items[0].images': ['old.jpg'], 'items[0].imageIds': [21] });
  global.wx.chooseMedia = args => args.success({ tempFiles: [{ tempFilePath: 'new.jpg' }] });
  page.photo(tap({ i: 0 }));
  assert.equal(page.data.items[0].uploading, true);
  page.deletePhoto(tap({ i: 0, photoIndex: 0 }));
  finishUpload({ id: 22 });
  await settle();
  assert.deepEqual(page.data.items[0].images, ['new.jpg']);
  assert.deepEqual(page.data.items[0].imageIds, [22]);
  assert.equal(page.data.items[0].uploading, false);
});

test('维修按装备类型提供项目、多选和自填，提交时保留当前输入', async t => {
  const { page, sent, toasts } = openCreate(t);
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  page.toggle(tap({ i: 0, key: 'repair' }));
  page.setData({ shop: '崇礼旗舰店', 'items[0].serials': 'S1', 'items[0].brand': 'Burton', 'items[0].scale': '150', 'items[0].imageIds': [1] });
  await page.submit();
  assert.equal(sent.length, 0);
  assert.ok(toasts.includes('请完成所有装备信息和照片'));
  assert.deepEqual(page.data.items[0].repairOptions.map(x => x.name), ['补板底', '绑带']);
  page.repairToggle(tap({ i: 0, name: '补板底' }));
  page.repairToggle(tap({ i: 0, name: '绑带' }));
  page.repairToggle(tap({ i: 0, name: '补板底' }));
  page.setData({ 'items[0].repairInput': ' 调整螺丝 ' });
  await page.submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].equipment[0].repairMemo, '绑带,调整螺丝');
  assert.equal(sent[0].equipment[0].repair, true);
  assert.deepEqual([sent[0].equipment[0].edge, sent[0].equipment[0].wax, sent[0].equipment[0].unwax], [true, true, true]);
  assert.equal(sent[0].equipment[0].repairOptions, undefined);
});

test('两件装备的维修项目独立；切换类型清除旧选择并显示对应选项', async t => {
  const { page } = openCreate(t);
  page.add();
  page.equip(tap({ i: 0, value: '单板' }));
  page.equip(tap({ i: 1, value: '双板' }));
  await settle();
  page.repairToggle(tap({ i: 0, name: '绑带' }));
  page.repairToggle(tap({ i: 1, name: '前固定器' }));
  page.equip(tap({ i: 0, value: '双板' }));
  assert.equal(page.data.items[0].repairMemo, '');
  assert.deepEqual(page.data.items[0].repairOptions.map(x => x.name), ['补板底', '前固定器']);
  assert.equal(page.data.items[1].repairMemo, '前固定器');
});

test('维修项目加载失败可重试，自填项目在重试后保留并可取消', async t => {
  let calls = 0;
  const { page } = openCreate(t, { getCareOthersServicePromise: async () => {
    calls++; if (calls === 1) throw new Error('offline'); return ['补板底'];
  } });
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  assert.equal(page.data.items[0].repairLoadFailed, true);
  page.appendRepair({ currentTarget: { dataset: { i: 0 } }, detail: { value: '自定义维修' } });
  page.retryRepair(tap({ i: 0 }));
  await settle();
  assert.deepEqual(page.data.items[0].repairOptions.map(x => [x.name, x.selected]), [['补板底', false], ['自定义维修', true]]);
  page.repairToggle(tap({ i: 0, name: '自定义维修' }));
  assert.equal(page.data.items[0].repairMemo, '');
});

test('维修项目区支持选择、自填及重试，事件均绑定到页面方法', t => {
  const fs = require('node:fs'), path = require('node:path');
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages/careadmin/internal_create/internal_create.wxml'), 'utf8');
  const { page } = openCreate(t);
  assert.match(wxml, /wx:if="\{\{item\.repair\}\}"/);
  for (const [event, handler] of [['bindtap', 'repairToggle'], ['bindtap', 'retryRepair'], ['bindblur', 'appendRepair'], ['bindconfirm', 'appendRepair']]) {
    assert.ok(wxml.includes(`${event}="${handler}"`));
    assert.equal(typeof page[handler], 'function');
  }
});

test('选类型后列出该类型品牌_改类型清掉品牌', async t => {
  const { page, asked } = openCreate(t);
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  assert.deepEqual(names(page.data.boardBrandList), ['Burton/伯顿']);
  pick(page, 0, 0);
  assert.equal(page.data.items[0].brand, 'Burton/伯顿');
  // 再点一下同一个类型：品牌保留，列表不重复拉
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  assert.equal(page.data.items[0].brand, 'Burton/伯顿');
  assert.deepEqual(asked, ['单板']);
  page.equip(tap({ i: 0, value: '双板' }));
  await settle();
  assert.equal(page.data.items[0].brand, '');
  assert.deepEqual(names(page.data.skiBrandList), ['Atomic/阿托米克']);
  assert.deepEqual(asked, ['单板', '双板']);
});

test('品牌列表没拉到时，再点一下类型会重新拉', async t => {
  let calls = 0;
  const { page } = openCreate(t, { getEquipBrandsPromise: async () => { calls++; if (calls === 1) throw 'x'; return BOARDS.slice(); } });
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  assert.deepEqual(page.data.boardBrandList, []);
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  assert.deepEqual(names(page.data.boardBrandList), ['Burton/伯顿']);
});

test('选品牌写进提交内容', async t => {
  const { page, sent } = openCreate(t);
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  pick(page, 0, 0);
  page.setData({ shop: '崇礼旗舰店', 'items[0].serials': 'S1', 'items[0].scale': '150', 'items[0].edge': true, 'items[0].imageIds': [1] });
  await page.submit();
  assert.equal(sent.length, 1);
  assert.equal(sent[0].equipment[0].brand, 'Burton/伯顿');
});

test('新增品牌后选中', async t => {
  const { page, toasts, added } = openCreate(t);
  page.add();
  page.equip(tap({ i: 1, value: '单板' }));
  await settle();
  pickAdd(page, 1);
  assert.equal(page.data.addBrand.show, true);
  assert.equal(page.data.items[1].brand, '');
  page.confirmAddBrand();
  assert.equal(added.length, 0);
  assert.equal(toasts.pop(), '请填写英文名称');
  typeInto(page, 'name', ' Nitro ');
  typeInto(page, 'chineseName', ' 尼卓 ');
  page.confirmAddBrand();
  page.confirmAddBrand();
  // 请求回来之前弹层不能关：关掉后还能删装备，结果就会写到别的装备上
  page.closeAddBrand();
  assert.equal(page.data.addBrand.show, true);
  await settle();
  assert.deepEqual(added, [['单板', 'Nitro', '尼卓', 'session']]);
  assert.equal(page.data.items[1].brand, 'Nitro/尼卓');
  assert.equal(page.data.items[0].brand, '');
  assert.equal(page.data.addBrand.show, false);
  assert.deepEqual(names(page.data.boardBrandList), ['Burton/伯顿', 'Nitro/尼卓']);
  assert.ok(!toasts.some(x => /现在用/.test(x)));
});

test('内部开单新增品牌时输入旧名字：选中现在的品牌并提示；失败时弹层和输入保留', async t => {
  let fail = true;
  const { page, toasts } = openCreate(t, {
    addCareBrandPromise: async () => { if (fail) throw '品牌名太长或保存失败，没有新增'; return { used: NITRO, aliasName: 'Nitr0', brands: [NITRO] }; }
  });
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  pickAdd(page, 0);
  typeInto(page, 'name', 'Nitr0');
  page.confirmAddBrand();
  await settle();
  assert.equal(page.data.addBrand.show, true);
  assert.equal(page.data.addBrand.name, 'Nitr0');
  assert.equal(page.data.items[0].brand, '');
  assert.ok(!toasts.includes('新增品牌失败'));
  fail = false;
  page.confirmAddBrand();
  await settle();
  assert.equal(page.data.items[0].brand, 'Nitro/尼卓');
  assert.ok(toasts.includes('「Nitr0」现在用「Nitro/尼卓」'));
});

test('没选类型不能选品牌', async t => {
  const { page, toasts, asked } = openCreate(t);
  page.needType();
  page.brandTap(tap({ i: 0 }));
  assert.deepEqual(toasts, ['请先选择装备类型', '请先选择装备类型']);
  assert.equal(page.data.items[0].brand, '');
  assert.equal(page.data.brandPicker.show, false);
  assert.equal(page.data.addBrand.show, false);
  assert.deepEqual(asked, []);
});

test('内部开单页面：品牌用选择器不再手输，事件都接到了方法上', t => {
  const wxml = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'pages/careadmin/internal_create/internal_create.wxml'), 'utf8');
  assert.doesNotMatch(wxml, /data-key="brand"/);
  // 品牌改用选品牌弹层（输入首字母筛选），不再用滚动选择框
  assert.doesNotMatch(wxml, /<picker\b/);
  assert.match(wxml, /bindtap="brandTap"/);
  assert.match(wxml, /<brand-picker[^>]*bind:select="brandPicked"[^>]*bind:add="brandPickerAdd"[^>]*bind:close="brandPickerClose"/);
  assert.equal(JSON.parse(require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'pages/careadmin/internal_create/internal_create.json'), 'utf8')).usingComponents['brand-picker'], '/components/brand_picker/brand_picker');
  const { page } = openCreate(t);
  const handlers = [...wxml.matchAll(/(?:bind|catch)(?:tap|input|touchmove|change)="(\w+)"/g), ...wxml.matchAll(/bind:(?:select|add|close)="(\w+)"/g)].map(m => m[1]);
  for (const name of handlers) assert.equal(typeof page[name], 'function', name);
  for (const name of ['needType', 'brandTap', 'brandPicked', 'brandPickerAdd', 'brandPickerClose', 'addBrandInput', 'confirmAddBrand', 'closeAddBrand']) assert.ok(handlers.includes(name), name + ' 没有绑定');
});

test('内部开单点品牌：弹出选品牌弹层，列该件装备类型的品牌，已选的打勾，末尾有「＋ 新增品牌」', async t => {
  const { page } = openCreate(t);
  page.equip(tap({ i: 0, value: '单板' }));
  await settle();
  page.brandTap(tap({ i: 0 }));
  assert.equal(page.data.brandPicker.show, true);
  assert.equal(page.data.brandPicker.allowAdd, true);
  assert.deepEqual(names(page.data.brandPicker.brands), ['Burton/伯顿']);
  assert.equal(page.data.brandPicker.selected, '');
  page.brandPicked({ detail: { index: 0 } });
  assert.equal(page.data.brandPicker.show, false);
  page.brandTap(tap({ i: 0 }));
  assert.equal(page.data.brandPicker.selected, 'Burton/伯顿');
});

test('内部开单有两件装备时：弹层选的品牌写到点开它的那一件上；点遮罩关掉不改', async t => {
  const { page } = openCreate(t);
  page.add();
  page.equip(tap({ i: 0, value: '单板' }));
  page.equip(tap({ i: 1, value: '双板' }));
  await settle();
  pick(page, 1, 0);
  assert.equal(page.data.items[1].brand, 'Atomic/阿托米克');
  assert.equal(page.data.items[0].brand, '');
  page.brandTap(tap({ i: 0 }));
  page.brandPickerClose();
  assert.equal(page.data.brandPicker.show, false);
  assert.equal(page.data.items[0].brand, '');
});

test('内部开单在弹层里点「＋ 新增品牌」：弹层关掉，新增品牌框对着点开它的那件装备和类型', async t => {
  const { page } = openCreate(t);
  page.add();
  page.equip(tap({ i: 1, value: '单板' }));
  await settle();
  pickAdd(page, 1);
  assert.equal(page.data.brandPicker.show, false);
  assert.equal(page.data.addBrand.show, true);
  assert.equal(page.data.addBrand.index, 1);
  assert.equal(page.data.addBrand.equipment, '单板');
});

test('内部养护列表和开单页不用原生 button，事件绑定有效且上传中防重入', t => {
  const fs = require('node:fs');
  const path = require('node:path');
  const listWxml = fs.readFileSync(path.join(__dirname, '..', 'pages/careadmin/internal_list/internal_list.wxml'), 'utf8');
  const createWxml = fs.readFileSync(path.join(__dirname, '..', 'pages/careadmin/internal_create/internal_create.wxml'), 'utf8');
  assert.doesNotMatch(listWxml, /<button\b/);
  assert.doesNotMatch(createWxml, /<button\b/);

  const oldApp = global.getApp;
  global.getApp = () => ({ globalData: { sessionKey: 's', requestPrefix: 'https://example.test/' }, loginPromiseNew: Promise.resolve() });
  t.after(() => { global.getApp = oldApp; });
  const listPage = loadPage('pages/careadmin/internal_list/internal_list.js', {});
  const listHandlers = [...listWxml.matchAll(/(?:bind|catch)(?:tap|input|touchmove|change)="(\w+)"/g)].map(m => m[1]);
  for (const name of listHandlers) assert.equal(typeof listPage[name], 'function', name);
  for (const name of ['create', 'detail', 'more']) assert.ok(listHandlers.includes(name), name + ' 没有绑定');

  const { page } = openCreate(t);
  let chosen = 0;
  global.wx.chooseMedia = () => { chosen++; };
  page.setData({ 'items[0].uploading': true });
  page.photo(tap({ i: 0 }));
  assert.equal(chosen, 0);
});
