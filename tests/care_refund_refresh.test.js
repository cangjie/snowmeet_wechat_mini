const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./reception_harness');

const PAGE = 'pages/admin/care/care_order_detail/care_order_detail.js';

function makeOrder(state) {
  const confirmed = state === 1;
  return {
    id: 20, type: '养护', valid: 1, dealed: 1, closed: confirmed ? 1 : 0,
    paidAmount: 10, refundAmount: 10, availablePayments: [],
    availableRefunds: [{ payment_id: 41, amount: 10, state }],
    cares: [{ id: 30, equipment: '双板', careImages: [], tasks: confirmed
      ? [{ id: 3, task_name: '发板', status: '未开始', sort: 60, valid: 1 }]
      : [{ id: 2, task_name: '修刃', status: '未开始', sort: 20, valid: 1 },
        { id: 3, task_name: '发板', status: '未开始', sort: 60, valid: 1 }] }],
  };
}

function setup(t, readOrder, extraData = {}) {
  const oldApp = global.getApp, oldWx = global.wx;
  const toasts = [];
  global.getApp = () => ({ globalData: { sessionKey: 'test', staff: {} } });
  global.wx = { showToast: o => toasts.push(o.title) };
  const page = loadPage(PAGE, { getOrderByStaffPromise: readOrder, ...extraData });
  page._uiState = { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} };
  page.setData({ orderId: 20 });
  t.after(() => {
    clearTimeout(page._refundSyncTimer);
    page._refundSync = null;
    global.getApp = oldApp;
    global.wx = oldWx;
  });
  return { page, toasts };
}

test('普通养护退款提交受理后进入自动刷新，不提前提示退款成功', async t => {
  const submitted = [];
  const { page, toasts } = setup(t, async () => makeOrder(0), {
    refundPromise: async (...args) => { submitted.push(args); return makeOrder(0); },
  });
  const initial = makeOrder(0);
  initial.refundAmount = 0;
  initial.availableRefunds = [];
  initial.availablePayments = [{ id: 41, status: '支付成功', amount: 10, unRefundedAmount: 10, create_date: '2026-12-14' }];
  page.renderOrder(initial);
  page.onOpenRefundPopup();
  page.setData({ 'refundPopup.amount': '10', 'refundPopup.memo': '顾客申请退款' });
  page.onConfirmRefund();
  await settle();
  assert.equal(submitted.length, 1);
  assert.equal(page.data.refundSyncPending, true);
  assert.deepEqual(toasts, ['退款处理中']);
});

test('微信退款受理后等待确认，确认时当前页面自动更新为仅发板', async t => {
  let result = makeOrder(0);
  const { page, toasts } = setup(t, async () => result);
  page._startRefundSync({ availableRefunds: [] }, [{ payment_id: 41, amount: 10 }]);
  await settle();
  assert.equal(page.data.refundSyncPending, true);
  assert.deepEqual(page.data.cares[0]._tasks.map(t => t.task_name), ['修刃', '发板']);
  page.onTaskStart({ currentTarget: { dataset: { taskId: 2, taskName: '修刃' } } });
  assert.equal(toasts[0], '退款处理中，请等待订单刷新');

  result = makeOrder(1);
  page._pollRefundSync(page._refundSync);
  await settle();
  assert.equal(page.data.refundSyncPending, false);
  assert.equal(page.data.order.closed, 1);
  assert.deepEqual(page.data.cares[0]._tasks.map(t => t.task_name), ['发板']);
  assert.equal(toasts[1], '退款成功');
});

test('先前已完成的部分退款不能冒充本次退款成功', async t => {
  let order = makeOrder(1);
  order.closed = 0;
  order.availableRefunds = [{ payment_id: 41, amount: 5, state: 1 }, { payment_id: 41, amount: 5, state: 0 }];
  const { page } = setup(t, async () => order);
  page._startRefundSync({ availableRefunds: [{ payment_id: 41, amount: 5, state: 1 }] }, [{ payment_id: 41, amount: 5 }]);
  await settle();
  assert.equal(page.data.refundSyncPending, true);
  order = { ...order, availableRefunds: [{ payment_id: 41, amount: 5, state: 1 }, { payment_id: 41, amount: 5, state: 1 }] };
  page._pollRefundSync(page._refundSync);
  await settle();
  assert.equal(page.data.refundSyncPending, false);
});

test('退款久未确认时不提示成功，继续低频检查直至确认', async t => {
  const { page, toasts } = setup(t, async () => makeOrder(0));
  page._startRefundSync({ availableRefunds: [] }, [{ payment_id: 41, amount: 10 }]);
  await settle();
  page._refundSync.attempts = 39;
  page._pollRefundSync(page._refundSync);
  await settle();
  assert.equal(page.data.refundSyncPending, true);
  assert.notEqual(page._refundSync, null);
  assert.deepEqual(toasts, ['退款结果仍在确认，页面会继续更新']);
});

test('多笔支付各自退款都确认后才结束等待', async t => {
  let order = makeOrder(1);
  order.availableRefunds = [{ payment_id: 41, amount: 6, state: 1 }, { payment_id: 42, amount: 4, state: 0 }];
  const { page } = setup(t, async () => order);
  page._startRefundSync({ availableRefunds: [] }, [{ payment_id: 41, amount: 6 }, { payment_id: 42, amount: 4 }]);
  await settle();
  assert.equal(page.data.refundSyncPending, true);
  order = { ...order, availableRefunds: [{ payment_id: 41, amount: 6, state: 1 }, { payment_id: 42, amount: 4, state: 1 }] };
  page._pollRefundSync(page._refundSync);
  await settle();
  assert.equal(page.data.refundSyncPending, false);
});

test('离开页面暂停查询，返回页面后继续查询退款', async t => {
  let reads = 0;
  const { page } = setup(t, async () => { reads++; return makeOrder(0); });
  page._loadedOnce = true;
  page._startRefundSync({ availableRefunds: [] }, [{ payment_id: 41, amount: 10 }]);
  await settle();
  page._stopElapsedTimer = () => {};
  page._closeScan = () => {};
  page.onHide();
  assert.equal(page._refundSync.paused, true);
  page.onShow();
  await settle();
  assert.equal(reads, 2);
  assert.equal(page._refundSync.paused, false);
  page.onUnload();
  assert.equal(page._refundSync, null);
});
