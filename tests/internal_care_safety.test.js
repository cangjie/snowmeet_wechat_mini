const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage, tap, settle } = require('./reception_harness');

function setup(t, type, request) {
  const oldApp = global.getApp, oldWx = global.wx;
  const calls = { status: [], updates: [], toast: [], modal: [] };
  global.getApp = () => ({ globalData: { sessionKey: 'sk' } });
  global.wx = { showToast: x => calls.toast.push(x.title), showModal: x => calls.modal.push(x) };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; });
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {
    updateCarePromise: (...args) => { calls.updates.push(args); return Promise.resolve(); },
    updateCareTaskStatusPromise: (...args) => { calls.status.push(args); return request ? request() : Promise.resolve(); }
  });
  page.loadOrder = () => { calls.reloaded = (calls.reloaded || 0) + 1; };
  page._uiState = { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} };
  page.setData({ order: { type }, cares: [{ id: 7, equipment: '双板', tasks: [{ id: 8, task_name: '安全检查', status: '未开始', valid: 1 }], _photos: [] }] });
  return { page, calls };
}

test('内部养护双板和单板只需可选备注，直接完成安全检查', async t => {
  for (const equipment of ['双板', '单板']) {
    const { page, calls } = setup(t, '内部养护');
    page.setData({ 'cares[0].equipment': equipment });
    page.onSafeMemoBlur({ currentTarget: { dataset: { cidx: 0 } }, detail: { value: '板面有划痕' } });
    page.onSafeCheck(tap({ cidx: 0 }));
    await settle();
    assert.deepEqual(calls.status[0], [8, '已完成', '养护详情页安全检查', 'sk', null, null, '板面有划痕']);
    assert.equal(calls.updates.length, 0);
    assert.equal(calls.modal.length, 0);
    assert.equal(calls.reloaded, 1);
  }
});

test('空备注可以完成，提交中防重复且失败后可重试', async t => {
  let reject;
  let attempt = 0;
  const { page, calls } = setup(t, '内部养护', () => ++attempt === 1
    ? new Promise((resolve, fail) => { reject = fail; }) : Promise.resolve());
  page.onSafeCheck(tap({ cidx: 0 }));
  page.onSafeCheck(tap({ cidx: 0 }));
  assert.equal(calls.status.length, 1);
  assert.equal(calls.status[0][6], '');
  reject(new Error('网络错误'));
  await settle();
  assert.equal(page.data.cares[0]._safeSubmitting, false);
  assert.ok(calls.toast.includes('安全确认失败，请重试'));
  page.onSafeCheck(tap({ cidx: 0 }));
  await settle();
  assert.equal(calls.status.length, 2);
  assert.equal(calls.reloaded, 1);
});

test('顾客养护仍校验身高和双板脱落值', t => {
  const { page, calls } = setup(t, '养护');
  page.setData({ 'cares[0].brand': 'Head', 'cares[0].scale': '170', 'cares[0]._photos': [{}] });
  page.onSafeCheck(tap({ cidx: 0 }));
  assert.equal(calls.toast.pop(), '身高必填');
  page.setData({ 'cares[0].height': '170' });
  page.onSafeCheck(tap({ cidx: 0 }));
  assert.equal(calls.toast.pop(), '脱落值必填');
  assert.equal(calls.status.length, 0);
});

test('内部养护安全检查仅显示备注和确认按钮', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/admin/care/care_order_detail/care_order_detail.wxml'), 'utf8');
  const panel = wxml.slice(wxml.indexOf('<!-- 安全检查录入区 -->'), wxml.indexOf('<!-- 寄存或快递（非雪季） -->'));
  assert.match(panel, /wx:if="\{\{order\.type !== '内部养护'\}\}" class="kv-grid"/);
  assert.match(panel, /order\.type !== '内部养护' && care\._photos\.length === 0/);
  assert.match(panel, /如果雪板有损坏迹象，请在此填写。/);
  assert.match(panel, /catchtap="onSafeCheck"/);
});
