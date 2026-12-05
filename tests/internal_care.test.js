const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, loadComponent, tap, settle } = require('./reception_harness');
const util = require('../utils/util');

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
