const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, loadComponent, tap } = require('./reception_harness');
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
