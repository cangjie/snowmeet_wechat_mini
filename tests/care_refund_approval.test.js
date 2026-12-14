const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle, tap } = require('./reception_harness');

test('普通员工为已开始养护提交退款申请，不直接调用退款', async t => {
  const originalApp = global.getApp, originalWx = global.wx;
  const calls = [], toasts = [];
  global.getApp = () => ({ globalData: { sessionKey: 's', staff: { title_level: 100 } } });
  global.wx = { showToast: x => toasts.push(x.title) };
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {
    careRefundApprovalRequiredPromise: async () => ({ required: true }),
    requestCareRefundApprovalPromise: async (id, refunds) => { calls.push(['request', id, refunds[0].amount]); },
    refundPromise: async () => { calls.push(['refund']); },
  });
  t.after(() => { global.getApp = originalApp; global.wx = originalWx; });
  page.loadOrder = () => {};
  page.setData({ order: { id: 4, paidAmount: 100, refundAmount: 0,
    availablePayments: [{ id: 8, status: '支付成功', unRefundedAmount: 100 }] },
    refundPopup: { amount: '100', memo: '顾客要求退款', refunding: false } });
  page.onConfirmRefund(); await settle();
  assert.deepEqual(calls, [['request', 4, 100]]);
  assert.deepEqual(toasts, ['退款申请已提交，等待店长授权']);
});

test('店长同页看开单和退款申请，确认后立即发起退款', async t => {
  const originalApp = global.getApp, originalWx = global.wx;
  const calls = [], toasts = [], modals = [], navigations = [];
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 's', staff: { title_level: 200 } } });
  global.wx = {
    showToast: x => toasts.push(x.title),
    showModal: x => { modals.push(x); x.success({ confirm: true }); },
    navigateTo: x => navigations.push(x.url),
  };
  const page = loadPage('pages/admin/reception/recept_auth_list.js', {
    getTodayAuthCellListPromise: async () => [{ id: 1, cell: '13800000000', authed: false }],
    listCareRefundApprovalsPromise: async () => [{ id: 9, order_id: 4, orderCode: 'TEST', amount: 100,
      reason: '顾客申请', status: 'pending', payments: [{ method: '现金', amount: 100 }] }],
    approveCareRefundPromise: async id => calls.push(id),
    rejectCareRefundPromise: async id => calls.push('reject-' + id),
  });
  t.after(() => { page.onUnload(); global.getApp = originalApp; global.wx = originalWx; });
  page.onLoad(); page.onShow(); await settle();
  assert.equal(page.data.authList.length, 1);
  assert.equal(page.data.refundApprovals.length, 1);
  page.openRefundOrder(tap({ orderId: 4 }));
  assert.deepEqual(navigations, ['/pages/admin/care/care_order_detail/care_order_detail?id=4']);
  page.approveRefund(tap({ id: 9 })); await settle();
  assert.deepEqual(calls, [9]);
  assert.match(modals[0].content, /立即发起退款/);
  assert.match(modals[0].content, /线下退款/);
  assert.deepEqual(toasts, ['退款已发起，请查看订单结果']);
  page.rejectRefund(tap({ id: 9 })); await settle();
  assert.deepEqual(calls, [9, 'reject-9']);
  assert.match(modals[1].content, /不会发起退款/);
});
