const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, settle } = require('./reception_harness');

function setup(t) {
  const previousApp = global.getApp, previousWx = global.wx;
  global.getApp = () => ({ globalData: { sessionKey: 'staff', requestPrefix: 'https://example.test/api/' }, loginPromiseNew: Promise.resolve() });
  const toasts = [];
  global.wx = { showModal: opts => opts.success({ confirm: true }), showToast: opts => toasts.push(opts.title) };
  t.after(() => { global.getApp = previousApp; global.wx = previousWx; });
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {});
  page._collectRunning = () => {};
  page.loadOrder = () => {};
  return { page, toasts };
}
const order = patch => ({ id: 20, type: '养护', valid: 1, recepting: 0, dealed: 0, closed: 0,
  total_amount: 120, paying_amount: 120, cares: [], payments: [], ...patch });

test('仅未收款未生效的养护订单显示关闭按钮', t => {
  const { page } = setup(t);
  page.renderOrder(order());
  assert.equal(page.data.payment.canCloseOrder, true);
  page.renderOrder(order({ careCardSale: { careOrderId: 20, retailOrderId: 21, completed: false } }));
  assert.equal(page.data.payment.canCloseOrder, true);
  for (const patch of [{ closed: 1 }, { dealed: 1 }, { paidAmount: 10 }, { type: '租赁' },
    { payments: [{ valid: 1, is_debt: 1, status: '待支付' }] }, { recepting: 1 },
    { careCardSale: { careOrderId: 20, retailOrderId: 21, completed: false, hasPaymentOrDebt: true } },
    { careCardSale: { careOrderId: 20, retailOrderId: 21, completed: true } }]) {
    page.renderOrder(order(patch));
    assert.equal(page.data.payment.canCloseOrder, false, JSON.stringify(patch));
  }
});

test('确认关闭只发送一次请求，成功后刷新订单', async t => {
  const { page, toasts } = setup(t);
  page.renderOrder(order());
  const util = require('../utils/util.js');
  const oldRequest = util.performWebRequest;
  t.after(() => { util.performWebRequest = oldRequest; });
  let resolve, calls = 0, refreshed = 0;
  page.loadOrder = () => { refreshed++; };
  util.performWebRequest = (url, body) => {
    calls++; assert.match(url, /Order\/CloseUnpaidCareOrder\/20\?sessionKey=staff/); assert.deepEqual(body, {});
    return new Promise(r => { resolve = r; });
  };
  page.onCloseOrder(); page.onCloseOrder();
  assert.equal(calls, 1);
  resolve({ id: 20, closed: 1 });
  await settle();
  assert.equal(refreshed, 1);
  assert.ok(toasts.includes('订单已关闭'));
});

test('取消确认不请求关闭；关闭失败时刷新但不显示成功', async t => {
  const { page, toasts } = setup(t);
  page.renderOrder(order());
  const util = require('../utils/util.js');
  const oldRequest = util.performWebRequest;
  t.after(() => { util.performWebRequest = oldRequest; });
  let calls = 0, refreshed = 0;
  page.loadOrder = () => { refreshed++; };
  util.performWebRequest = async () => { calls++; throw new Error('支付单未能确认关闭'); };
  global.wx.showModal = opts => opts.success({ confirm: false });
  page.onCloseOrder();
  assert.equal(calls, 0);
  global.wx.showModal = opts => opts.success({ confirm: true });
  page.onCloseOrder();
  await settle();
  assert.equal(calls, 1);
  assert.equal(refreshed, 1);
  assert.equal(page.data.order.closed, 0);
  assert.ok(!toasts.includes('订单已关闭'));
});
