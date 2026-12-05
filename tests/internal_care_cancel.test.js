const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage, tap, settle } = require('./reception_harness');
const util = require('../utils/util');

test('取消指定装备并记录原因，不影响同批其它装备；重复点击只提交一次', async t => {
  const oldApp = global.getApp, oldWx = global.wx, oldRequest = util.performWebRequest;
  const calls = [], modals = [], toasts = [];
  global.getApp = () => ({ globalData: { sessionKey: 'sk', requestPrefix: 'https://example.test/api/' } });
  global.wx = { showModal: x => modals.push(x), showToast: x => toasts.push(x.title) };
  let resolve;
  util.performWebRequest = (url, body) => { calls.push({ url, body }); return new Promise(r => { resolve = r; }); };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; util.performWebRequest = oldRequest; });
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {});
  page.setData({ order: { type: '内部养护' }, cares: [{ id: 12, _status: '进行中' }, { id: 13, _status: '未开始' }] });
  page.loadOrder = () => { calls.push('reload'); };
  page.onCancelInternalCare(tap({ cidx: 0 }));
  modals[0].success({ confirm: true, content: '   ' });
  assert.equal(calls.length, 0);
  assert.match(toasts[0], /填写取消原因/);
  page.onCancelInternalCare(tap({ cidx: 0 }));
  modals[1].success({ confirm: true, content: '  设备报废  ' });
  modals[1].success({ confirm: true, content: '设备报废' });
  assert.deepEqual(calls[0].body, { careId: 12, reason: '设备报废' });
  assert.match(calls[0].url, /InternalCare\/Cancel\?sessionKey=sk/);
  assert.equal(calls.length, 1);
  resolve();
  await settle();
  assert.equal(calls[1], 'reload');
});

test('已取消装备的任务只能查看，不再显示开始、完成或重新开始操作', t => {
  const oldApp = global.getApp;
  global.getApp = () => ({ globalData: { staff: { id: 5 } } });
  t.after(() => { global.getApp = oldApp; });
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {});
  page._uiState = { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} };
  const care = page._renderCare({ id: 12, is_cancel: true, equipment: '双板', careImages: [], tasks: [
    { id: 1, task_name: '安全检查', status: '已完成', valid: 1 },
    { id: 2, task_name: '修刃', status: '已开始', valid: 1 },
    { id: 3, task_name: '热蜡', status: '强行中止', valid: 1 }
  ] });
  assert.equal(care._status, '已取消');
  assert.ok(care._tasks.every(task => !task._current && !task._running));
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/admin/care/care_order_detail/care_order_detail.wxml'), 'utf8');
  assert.match(wxml, /order\.type === '内部养护' && !care\.is_cancel && task\.status === '强行中止'/);
  assert.match(wxml, /catchtap="onCancelInternalCare"/);
  assert.match(wxml, /care\.cancel_reason/);
});

test('批次列表排除已取消的待完成数，混合状态正确展示', async t => {
  const oldApp = global.getApp, oldWx = global.wx, oldRequest = util.performWebRequest;
  global.getApp = () => ({ globalData: { sessionKey: 'sk', requestPrefix: '' }, loginPromiseNew: Promise.resolve() });
  global.wx = { showToast() {} };
  util.performWebRequest = async () => ({ total: 3, completed: 1, cancelled: 1, batchTotal: 1, staffStats: [], items: [
    { id: 1, cares: [{ id: 1, status: '已取消' }, { id: 2, status: '已完成' }, { id: 3, status: '未开始' }] }
  ] });
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; util.performWebRequest = oldRequest; });
  const page = loadPage('pages/careadmin/internal_list/internal_list.js', {});
  await page.onShow();
  assert.equal(page.data.pending, 1);
  assert.equal(page.data.cancelled, 1);
  assert.equal(page.data.items[0].statusLabel, '进行中');
  assert.equal(page.data.items[0].boards[0].statusLabel, '已取消');
});
