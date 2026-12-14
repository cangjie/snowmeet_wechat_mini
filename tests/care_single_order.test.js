const test = require('node:test');
const assert = require('node:assert/strict');
const { loadPage, loadComponent, settle } = require('./reception_harness');

function setup(t) {
  const oldApp = global.getApp, oldWx = global.wx;
  const navigations = [], toasts = [];
  global.getApp = () => ({ globalData: { sessionKey: 'test' }, loginPromiseNew: Promise.resolve() });
  global.wx = {
    navigateTo: o => { navigations.push(o.url); if (o.success) o.success(); },
    showToast: o => toasts.push(o.title)
  };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; });
  return { navigations, toasts };
}

function order() {
  return { id: 20, type: '养护', valid: 1, dealed: 0, closed: 0, pay_with_deposit: false, total_amount: 0.02, paying_amount: 0.02,
    careCardSale: { careOrderId: 20, retailOrderId: 20, cardAmount: 0.01, careAmount: 0.01, completed: false },
    retails: [{ id: 10, product_id: 101, retail_type: '养护卡', deal_price: 0.01, product: { name: '测试次卡' } }],
    cares: [{ id: 30, equipment: '双板', need_edge: 1, need_repair: 1, repair_charge: 0.01 }] };
}

test('草稿保存期间删除第一件装备，返回的装备ID回填到原来的装备', async t => {
  setup(t);
  const util = require('../utils/util.js');
  const oldRequest = util.performWebRequest;
  t.after(() => { util.performWebRequest = oldRequest; });
  global.getApp = () => ({ globalData: { sessionKey: 'test', requestPrefix: 'https://api.invalid/api/' }, loginPromiseNew: Promise.resolve() });
  let reply;
  util.performWebRequest = () => new Promise(resolve => { reply = resolve; });
  const page = loadPage('pages/admin/reception/recept_new.js', {});
  page.setData({ customer: { memberId: 10 }, order: { id: 9, shop: '万龙服务中心', cares: [
    { id: 0, timeStamp: 101, equipment: '双板', careImages: [] }, { id: 0, timeStamp: 102, equipment: '单板', careImages: [] },
  ] } });
  const saving = page._doSaveCareRecept();
  page.data.order.cares.splice(0, 1);
  reply({ id: 9, shop: '万龙服务中心', cares: [
    { id: 301, order_id: 9, equipment: '双板' }, { id: 302, order_id: 9, equipment: '单板' },
  ] });
  await saving;
  assert.equal(page.data.order.cares[0].timeStamp, 102);
  assert.equal(page.data.order.cares[0].id, 302);
});

test('删除选券装备时，即使还有未选择类型的新装备也发送删除信息', async t => {
  setup(t);
  const util = require('../utils/util.js');
  const oldRequest = util.performWebRequest;
  t.after(() => { util.performWebRequest = oldRequest; });
  global.getApp = () => ({ globalData: { sessionKey: 'test', requestPrefix: 'https://api.invalid/api/' }, loginPromiseNew: Promise.resolve() });
  let payload;
  util.performWebRequest = async (_, body) => { payload = body; return { id: 9, shop: '万龙服务中心', cares: [] }; };
  const page = loadPage('pages/admin/reception/recept_new.js', {});
  page.setData({ customer: { memberId: 10 }, order: { id: 9, shop: '万龙服务中心', cares: [{ id: 0, timeStamp: 222, equipment: null }] } });
  let released;
  page.selectComponent = () => ({ releaseRemovedCareCoupons: codes => { released = codes; } });
  page._removedCareCoupons = [{ careId: 10, ticketCode: 'NEW' }];
  await page._doSaveCareRecept();
  assert.deepEqual(payload.removedCareCoupons, [{ careId: 10, ticketCode: 'NEW' }]);
  assert.deepEqual(payload.cares, []);
  assert.equal(page.data.order.cares[0].timeStamp, 222);
  assert.deepEqual(page._removedCareCoupons, []);
  assert.deepEqual(released, ['NEW']);
});

test('补发老顾客券先保存草稿，再按对应装备ID请求补发', async t => {
  setup(t);
  const util = require('../utils/util.js');
  const oldRequest = util.performWebRequest;
  t.after(() => { util.performWebRequest = oldRequest; });
  global.getApp = () => ({ globalData: { sessionKey: 'test', requestPrefix: 'https://api.invalid/api/' }, loginPromiseNew: Promise.resolve() });
  const page = loadPage('pages/admin/reception/recept_new.js', {});
  page.setData({ order: { id: 9, cares: [{ id: 0, timeStamp: 101 }, { id: 0, timeStamp: 102 }] } });
  let saved = false;
  page.saveCareReceptOrder = async () => { page.data.order.cares[1].id = 302; saved = true; return page.data.order; };
  util.performWebRequest = async (url, body) => {
    assert.equal(saved, true);
    assert.match(url, /Care\/SupplementOldCustomerCoupon\?orderId=9&careId=302&sessionKey=test/);
    assert.deepEqual(body, {});
    return { code: 'SUPPLEMENT', template_id: 16 };
  };
  assert.equal((await page._supplementOldCustomerCoupon({ timeStamp: 102 })).code, 'SUPPLEMENT');
});

test('购卡及养护共用原订单ID进入结算，未支付前保留原单与选卡支持回退重算', async t => {
  const { navigations } = setup(t);
  const page = loadPage('pages/admin/reception/recept_new.js', {});
  const trial = { amount: 0.02, cardAmount: 0.01, careAmount: 0.01, careOrderId: 20,
    items: [{ productId: 101, name: '测试次卡', price: 0.01, total: 3, careIds: [30] }],
    projects: [{ careId: 30, need_edge: 1, repair_charge: 0.01, amount: 0.01 }] };
  page.setData({ bizType: 'maintain', order: order(), careCardSelections: [{ productId: 101, quantity: 1 }], careCardPreview: trial });
  page.saveCareReceptOrder = async () => page.data.order;
  const actions = [];
  page._cardApi = async action => { actions.push(action); return action === 'SaveDraft' ? trial : { orderId: 20, careOrderId: 20 }; };
  await page._checkoutCareCards();
  assert.deepEqual(actions, ['SaveDraft', 'Submit']);
  assert.deepEqual(navigations, ['/pages/payment/settle/index?orderId=20&careOrderId=20']);
  assert.equal(page.data.order.id, 20);
  assert.equal(page.data.order.cares.length, 1);
  assert.equal(page.data.careCardSelections.length, 1);
  assert.equal(page.data.careCardSubmitted, false);
  assert.equal(page._pendingCareSettleOrderId, 20);
});

test('同一养护订单的结算卡片同时展示卡款、养护费用和本单装备', async t => {
  setup(t);
  const component = loadComponent('components/order-summary-card/index.js', {
    getOrderByStaffPromise: async id => { assert.equal(id, 20); return order(); }
  }, { orderId: 20 });
  component.loadOrder(); await settle();
  assert.equal(component.data.isCare, true);
  assert.equal(component.data.cardNames, '测试次卡');
  assert.equal(component.data.cardAmountStr, '¥0.01');
  assert.equal(component.data.careAmountStr, '¥0.01');
  assert.equal(component.data.payingAmountStr, '¥0.02');
  assert.equal(component.data.cares[0].id, 30);
});

test('同一订单收取两分钱，使用付款流程而非零元核销', async t => {
  setup(t);
  const component = loadComponent('components/order-payment/index.js', {
    getOrderByStaffPromise: async () => order()
  }, { orderId: 20 });
  component.loadOrder(); await settle();
  assert.equal(component.data.isCare, true);
  assert.equal(component.data.careWriteoff, false);
  assert.equal(component.data.payingAmountStr, '¥0.02');
  assert.deepEqual(component.events, []);
});

test('养护详情展示本单卡销售与合计，有使用记录时禁止退款', t => {
  const { navigations, toasts } = setup(t);
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {});
  const detail = order(); detail.paidAmount = 0.02;
  detail.careCardSale.refundMessage = '订单中的卡仍有使用记录，请先取消并返还次数';
  page.renderOrder(detail);
  assert.equal(page.data.payment.showGoPay, true);
  assert.equal(page.data.payment.goPayLabel, '继续发卡核销');
  detail.dealed = 1;
  page.renderOrder(detail);
  assert.equal(page.data.payment.showGoPay, false);
  assert.equal(page.data.careCardRows[0].name, '测试次卡');
  assert.equal(page.data.cardAmountStr, '¥0.01');
  assert.equal(page.data.careAmountStr, '¥0.01');
  assert.equal(page.data.orderTotalStr, '¥0.02');
  assert.equal(page.data.payment.canRefund, false);
  page.onOpenRefundPopup();
  assert.deepEqual(toasts, ['订单中的卡仍有使用记录，请先取消并返还次数']);
  page.onGoPay();
  assert.equal(navigations[0], '/pages/payment/settle/index?orderId=20&careOrderId=20');
});

test('可退的含卡订单按所有收款整单提交，处理中不显示退款成功', async t => {
  const { toasts } = setup(t);
  const calls = [];
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {
    refundPromise: async (...args) => { calls.push(args); return { careCardSale: { refundStatus: 'processing' } }; }
  });
  t.after(() => clearTimeout(page._refundSyncTimer));
  const detail = order(); detail.dealed = 1; detail.paidAmount = 3400;
  detail.careCardSale.canRefund = true;
  detail.availablePayments = [
    { id: 41, status: '支付成功', pay_method: '微信支付', amount: 2000, create_date: '2026-11-27' },
    { id: 42, status: '支付成功', pay_method: '支付宝', amount: 1400, create_date: '2026-11-27' }
  ];
  page.renderOrder(detail);
  assert.equal(page.data.payment.canRefund, true);
  page.onOpenRefundPopup();
  assert.equal(page.data.refundPopup.show, true);
  assert.equal(page.data.refundPopup.amount, '3400');
  page.setData({ 'refundPopup.memo': '顾客申请退款' });
  page.loadOrder = () => {};
  page.onConfirmRefund(); await settle();
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], 20);
  assert.deepEqual(calls[0][1].map(r => [r.payment_id, r.amount]), [[41, 2000], [42, 1400]]);
  assert.deepEqual(toasts, ['退款处理中']);
});

test('购卡组合单从结算页回退未支付：onShow 标记可重开，移除卡或再结算仍带 allowReopen 并沿用原单', async t => {
  const { navigations } = setup(t);
  const page = loadPage('pages/admin/reception/recept_new.js', {
    getOrderByStaffPromise: async () => ({ id: 20, dealed: 0, closed: 0, paidAmount: 0, code: 'TEST_YH_261204_00001' })
  });
  const trial = { amount: 0.02, cardAmount: 0.01, careAmount: 0.01, careOrderId: 20,
    items: [{ productId: 101, name: '测试次卡', price: 0.01, total: 3, careIds: [30] }],
    projects: [{ careId: 30, need_edge: 1, repair_charge: 0.01, amount: 0.01 }] };
  page.setData({ bizType: 'maintain', order: order(), careCardSelections: [{ productId: 101, quantity: 1 }], careCardPreview: trial });
  page.saveCareReceptOrder = async () => page.data.order;
  const payloads = [];
  page._cardApi = async (action, body) => {
    payloads.push({ action, body });
    return action === 'SaveDraft' ? trial : { orderId: 20, careOrderId: 20 };
  };

  await page._checkoutCareCards();
  page.onShow();
  await settle();
  assert.equal(page._allowCareOrderReopen, true);
  assert.equal(page.data.order.code, 'TEST_YH_261204_00001');

  await page._checkoutCareCards();
  assert.equal(payloads.filter(p => p.action === 'SaveDraft').pop().body.allowReopen, true);
  assert.deepEqual(navigations, [
    '/pages/payment/settle/index?orderId=20&careOrderId=20',
    '/pages/payment/settle/index?orderId=20&careOrderId=20'
  ]);

  page.onShow();
  await settle();
  await page.onRemoveCareCards();
  const removeCall = payloads.pop();
  assert.equal(removeCall.action, 'SaveDraft');
  assert.deepEqual(removeCall.body, { orderId: 20, selections: [], allowReopen: true });
  assert.deepEqual(page.data.careCardSelections, []);
});

test('普通养护开单未支付进结算后回退修改再点去结算，沿用原订单ID与单号并带 allowReopen', async t => {
  const { navigations } = setup(t);
  const util = require('../utils/util.js');
  const origReq = util.performWebRequest;
  t.after(() => { util.performWebRequest = origReq; });
  global.getApp = () => ({ globalData: { sessionKey: 'test', requestPrefix: 'https://api.invalid/api/' }, loginPromiseNew: Promise.resolve() });
  global.wx.showLoading = () => {};
  global.wx.hideLoading = () => {};

  const requests = [];
  let round = 0;
  util.performWebRequest = async (url) => {
    requests.push(url);
    if (url.includes('Care/SaveCareRecept')) {
      return { id: 88, shop: '万龙服务中心', type: '养护', code: round > 0 ? 'TEST_YH_261204_00088' : null, valid: 0, recepting: 1,
        cares: [{ id: 301, order_id: 88, equipment: '双板', member_equipment_id: 77 }] };
    }
    if (url.includes('Order/PlaceCareOrder/88')) {
      round++;
      return { id: 88, code: 'TEST_YH_261204_00088', valid: 1, dealed: 0, total_amount: round === 1 ? 170 : 200,
        paying_amount: round === 1 ? 170 : 200, cares: [{ id: 301, member_equipment_id: 77 }] };
    }
    throw new Error('unexpected url: ' + url);
  };

  const page = loadPage('pages/admin/reception/recept_new.js', {
    getOrderByStaffPromise: async () => ({ id: 88, code: 'TEST_YH_261204_00088', dealed: 0, closed: 0, paidAmount: 0, cares: [{ id: 301, member_equipment_id: 77 }] })
  });
  page.setData({
    bizType: 'maintain',
    customer: { memberId: 10, name: '张三', cell: '13800138000', gender: '男' },
    order: { id: 0, shop: '万龙服务中心', type: '养护', cares: [{ id: 0, equipment: '双板', brand: 'Atomic', scale: '165', need_edge: 1, common_charge: 170, repair_charge: 0, discount: 0, ticket_discount: 0 }] }
  });

  await page._doCheckoutCare(false);
  assert.equal(page.data.order.id, 88);
  assert.equal(page.data.order.code, 'TEST_YH_261204_00088');
  assert.equal(page.data.order.cares[0].id, 301);
  assert.equal(navigations[0], '/pages/payment/settle/index?orderId=88');
  assert.ok(!requests[0].includes('allowReopen=true'));

  page.onShow();
  await settle();
  assert.equal(page._allowCareOrderReopen, true);

  await page._doCheckoutCare(false);
  assert.ok(requests.some(u => u.includes('Care/SaveCareRecept') && u.includes('allowReopen=true')));
  assert.equal(page.data.order.id, 88);
  assert.equal(page.data.order.code, 'TEST_YH_261204_00088');
  assert.deepEqual(navigations, ['/pages/payment/settle/index?orderId=88', '/pages/payment/settle/index?orderId=88']);
});

test('从结算页返回时若原订单已完成支付，自动重置开单页为新单', async t => {
  const { toasts } = setup(t);
  const page = loadPage('pages/admin/reception/recept_new.js', {
    getOrderByStaffPromise: async () => ({ id: 20, dealed: 1, closed: 0, paidAmount: 0.02 })
  });
  page.setData({ bizType: 'maintain', order: order(), careCardSelections: [{ productId: 101, quantity: 1 }] });
  page._pendingCareSettleOrderId = 20;
  page.onShow();
  await settle();
  assert.equal(page.data.order.id, 0);
  assert.equal(page.data.order.code, null);
  assert.deepEqual(page.data.order.cares, []);
  assert.deepEqual(page.data.careCardSelections, []);
  assert.equal(page._pendingCareSettleOrderId, 0);
  assert.equal(page._allowCareOrderReopen, false);
  assert.match(toasts[0], /已完成/);
});

test('零元免收款且立即生效的普通养护单仍立即脱钩', async t => {
  const { navigations } = setup(t);
  const util = require('../utils/util.js');
  const origReq = util.performWebRequest;
  t.after(() => { util.performWebRequest = origReq; });
  global.getApp = () => ({ globalData: { sessionKey: 'test', requestPrefix: 'https://api.invalid/api/' }, loginPromiseNew: Promise.resolve() });
  global.wx.showLoading = () => {};
  global.wx.hideLoading = () => {};
  util.performWebRequest = async (url) => {
    if (url.includes('Order/PlaceCareOrder/99')) {
      return { id: 99, code: 'TEST_YH_261204_00099', valid: 1, dealed: 1, total_amount: 0, paying_amount: 0, cares: [{ id: 1 }] };
    }
    return { id: 99, valid: 0, recepting: 1, cares: [{ id: 1, order_id: 99 }] };
  };
  const page = loadPage('pages/admin/reception/recept_new.js', {});
  page.setData({
    bizType: 'maintain',
    customer: { memberId: 10, name: '张三', cell: '13800138000', gender: '男' },
    order: { id: 99, shop: '万龙服务中心', type: '养护', cares: [{ id: 1, equipment: '双板', warranty: 1 }] }
  });
  await page._doCheckoutCare(false);
  assert.equal(page.data.order.id, 0);
  assert.deepEqual(page.data.order.cares, []);
  assert.equal(navigations[0], '/pages/payment/settle/index?orderId=99');
});

test('养护详情页仅对未支付未生效的单订单开放「修改订单」按钮并跳转开单页', t => {
  const { navigations } = setup(t);
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {});

  const normalUnpaid = { id: 55, type: '养护', valid: 1, dealed: 0, closed: 0, paidAmount: 0, total_amount: 170, paying_amount: 170, cares: [{ id: 1 }] };
  page.renderOrder(normalUnpaid);
  assert.equal(page.data.payment.canModifyOrder, true);
  page.onModifyOrder();
  assert.equal(navigations[0], '/pages/admin/reception/recept_new?bizType=maintain&orderId=55&editCareOrder=1');

  const cardSingleUnpaid = order();
  cardSingleUnpaid.paidAmount = 0;
  page.renderOrder(cardSingleUnpaid);
  assert.equal(page.data.payment.canModifyOrder, true);

  const reopenedDraft = { ...normalUnpaid, valid: 0, recepting: 1 };
  page.renderOrder(reopenedDraft);
  assert.equal(page.data.payment.canModifyOrder, true);

  const cases = [
    { ...normalUnpaid, paidAmount: 10 },
    { ...normalUnpaid, dealed: 1 },
    { ...normalUnpaid, closed: 1 },
    { ...normalUnpaid, payments: [{ valid: 1, status: '待支付', is_debt: 1 }] },
    { ...order(), paidAmount: 0, careCardSale: { careOrderId: 20, retailOrderId: 999 } },
    { ...normalUnpaid, cares: [{ id: 1, task_flow_code: 'WF-261204-001' }] },
    { ...normalUnpaid, cares: [{ id: 1, tasks: [{ id: 7, valid: 1 }] }] },
    { ...normalUnpaid, type: '内部养护' },
  ];
  cases.forEach((c, idx) => {
    page.renderOrder(c);
    assert.equal(page.data.payment.canModifyOrder, false, 'case #' + idx);
  });
});

test('从详情页修改普通未支付养护单：加载不重开草稿，改动再结算沿用原单号并带 allowReopen', async t => {
  const { navigations } = setup(t);
  const util = require('../utils/util.js');
  const origReq = util.performWebRequest;
  t.after(() => { util.performWebRequest = origReq; });
  global.getApp = () => ({ globalData: { sessionKey: 'test', requestPrefix: 'https://api.invalid/api/' }, loginPromiseNew: Promise.resolve() });
  global.wx.getStorageSync = () => ({});
  global.wx.setStorageSync = () => {};
  global.wx.showLoading = () => {};
  global.wx.hideLoading = () => {};

  const requests = [];
  util.performWebRequest = async (url) => {
    requests.push(url);
    if (url.includes('CareCardSale/GetDraft')) {
      return { careOrderId: 88, retailOrderId: null, state: 'draft', preview: { careOrderId: 88, items: [], projects: [], errors: [] }, selections: [] };
    }
    if (url.includes('Care/SaveCareRecept')) {
      return { id: 88, shop: '万龙服务中心', type: '养护', code: 'WF_YH_261204_00088', valid: 0, recepting: 1,
        cares: [{ id: 301, order_id: 88, equipment: '双板', member_equipment_id: 77 }] };
    }
    if (url.includes('Order/PlaceCareOrder/88')) {
      return { id: 88, code: 'WF_YH_261204_00088', valid: 1, dealed: 0, total_amount: 230, paying_amount: 230,
        cares: [{ id: 301, member_equipment_id: 77 }] };
    }
    throw new Error('unexpected url: ' + url);
  };

  const page = loadPage('pages/admin/reception/recept_new.js', {
    getRentReceptingOrderPromise: async () => ({
      id: 88, type: '养护', shop: '万龙服务中心', code: 'WF_YH_261204_00088', valid: 1, recepting: 0, dealed: 0, closed: 0,
      member_id: 10, contact_name: '张三', contact_num: '13800138000', contact_gender: '男', pay_with_deposit: true,
      cares: [{ id: 301, equipment: '双板', brand: 'Atomic', scale: '165', need_edge: 1, common_charge: 170, repair_charge: 0, discount: 0 }]
    }),
    getOrderByStaffPromise: async () => ({
      id: 88, type: '养护', code: 'WF_YH_261204_00088', valid: 1, dealed: 0, closed: 0, paidAmount: 0, pay_with_deposit: true,
      cares: [{ id: 301, equipment: '双板', member_equipment_id: 77 }]
    }),
  });

  await page.onLoad({ bizType: 'maintain', orderId: '88', editCareOrder: '1' });
  assert.equal(page.data.careOrderEditing, true);
  assert.equal(page._allowCareOrderReopen, true);
  assert.equal(page._pendingCareSettleOrderId, 88);
  assert.equal(page.data.order.pay_with_deposit, true);

  // 被动回显不触发 SaveCareRecept 重开
  page.onSyncCare({ detail: { cares: page.data.order.cares, needUpdate: false } });
  await settle();
  assert.equal(requests.some(u => u.includes('Care/SaveCareRecept')), false);

  // 真正修改后结算：带 allowReopen=true，保持同一订单 ID 与单号
  page.onSyncCare({ detail: { cares: [{ ...page.data.order.cares[0], need_wax: 1, need_unwax: 1 }], needUpdate: true } });
  await settle();
  assert.ok(requests.some(u => u.includes('Care/SaveCareRecept') && u.includes('allowReopen=true')));

  await page._doCheckoutCare(true);
  assert.equal(page.data.order.id, 88);
  assert.equal(page.data.order.code, 'WF_YH_261204_00088');
  assert.equal(navigations[0], '/pages/payment/settle/index?orderId=88');
});

test('从详情页修改购卡组合未支付单：原子预载选卡草稿后再挂载表单，修改重算沿用原单号', async t => {
  const { navigations } = setup(t);
  const util = require('../utils/util.js');
  const origReq = util.performWebRequest;
  t.after(() => { util.performWebRequest = origReq; });
  global.getApp = () => ({ globalData: { sessionKey: 'test', requestPrefix: 'https://api.invalid/api/' }, loginPromiseNew: Promise.resolve() });
  global.wx.getStorageSync = () => ({});
  global.wx.showLoading = () => {};
  global.wx.hideLoading = () => {};

  const trial = { amount: 0.02, cardAmount: 0.01, careAmount: 0.01, careOrderId: 20,
    items: [{ productId: 101, name: '测试次卡', price: 0.01, total: 3, projectCount: 2, careIds: [30] }],
    projects: [{ careId: 30, need_edge: 1, repair_charge: 0.01, common_charge: 0, discount: 0, amount: 0.01 }] };
  const actions = [];
  util.performWebRequest = async (url, body) => {
    if (url.includes('CareCardSale/GetDraft')) {
      return { careOrderId: 20, retailOrderId: 20, state: 'pending', preview: trial, selections: [{ productId: 101, quantity: 1 }] };
    }
    if (url.includes('Care/SaveCareRecept')) {
      actions.push({ url, body });
      return { id: 20, shop: '万龙服务中心', type: '养护', code: 'WF_YH_261204_00020', valid: 0, recepting: 1, cares: [{ id: 30, order_id: 20, equipment: '双板' }] };
    }
    if (url.includes('CareCardSale/SaveDraft')) {
      actions.push({ url, body });
      return trial;
    }
    if (url.includes('CareCardSale/Submit')) {
      actions.push({ url, body });
      return { orderId: 20, careOrderId: 20 };
    }
    throw new Error('unexpected url: ' + url);
  };

  const page = loadPage('pages/admin/reception/recept_new.js', {
    getRentReceptingOrderPromise: async () => ({
      ...order(), shop: '万龙服务中心', code: 'WF_YH_261204_00020', recepting: 0, member_id: 10,
      cares: [{ id: 30, equipment: '双板', need_edge: 1, use_card: true, common_charge: 0, repair_charge: 0.01 }]
    }),
    getOrderByStaffPromise: async () => ({ ...order(), shop: '万龙服务中心', code: 'WF_YH_261204_00020', paidAmount: 0 }),
  });
  const setDataSnapshots = [];
  const origSetData = page.setData.bind(page);
  page.setData = function (patch) {
    setDataSnapshots.push({ ...patch });
    return origSetData(patch);
  };

  await page.onLoad({ bizType: 'maintain', orderId: '20', editCareOrder: '1' });
  // 表单首次挂载那一刻就已带上 careCardSelections 和 careCardMode，不会误走普通计价
  const mountPatch = setDataSnapshots.find(p => p.bizType === 'maintain');
  assert.ok(mountPatch);
  assert.equal(mountPatch.careOrderEditing, true);
  assert.deepEqual(mountPatch.careCardSelections, [{ productId: 101, quantity: 1 }]);
  assert.equal(mountPatch.careCardMode, 'dual');
  assert.equal(page.data.careCardSubmitted, false);
  assert.equal(page._allowCareOrderReopen, true);

  await page._checkoutCareCards();
  assert.ok(actions.some(a => a.url.includes('Care/SaveCareRecept') && a.url.includes('allowReopen=true')));
  assert.ok(actions.some(a => a.url.includes('CareCardSale/Submit')));
  assert.equal(page.data.order.id, 20);
  assert.equal(page.data.order.code, 'WF_YH_261204_00020');
  assert.deepEqual(navigations, ['/pages/payment/settle/index?orderId=20&careOrderId=20']);
});

test('已支付或已生效的养护单进入修改页时阻断并返回', async t => {
  setup(t);
  const toasts = [];
  let backed = 0;
  global.wx.showToast = o => toasts.push(o.title);
  global.wx.navigateBack = () => { backed += 1; };
  global.wx.getStorageSync = () => ({});

  const page = loadPage('pages/admin/reception/recept_new.js', {
    getRentReceptingOrderPromise: async () => ({ id: 88, type: '养护', shop: '万龙服务中心', valid: 1, recepting: 0, cares: [{ id: 1 }] }),
    getOrderByStaffPromise: async () => ({ id: 88, type: '养护', valid: 1, dealed: 1, paidAmount: 170, cares: [{ id: 1, task_flow_code: 'WF-261204-001' }] }),
  });

  await page.onLoad({ bizType: 'maintain', orderId: '88', editCareOrder: '1' });
  assert.equal(backed, 1);
  assert.equal(page.data.careOrderEditing, false);
  assert.equal(page.data.order.id, 0);
  assert.match(toasts[0], /无法修改/);
});

test('care_recept_form 在 editingOrder 模式下默认展开首件、恢复储值、不自动篡改原单权益且被动计价传 needUpdate=false', async t => {
  const oldApp = global.getApp, oldWx = global.wx;
  global.getApp = () => ({ globalData: { sessionKey: 'test' }, loginPromiseNew: Promise.resolve() });
  global.wx = { showToast() {} };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; });

  const PHOTO = [{ id: 0, care_id: 301, image_id: 9, status: 'success', url: 'https://img.test/a.jpg', thumb: 'https://img.test/a_t.jpg' }];
  const form = loadComponent('components/reception/care_recept_form/care_recept_form.js', {
    getMemberTicketsPromise: async () => [{ code: 'OLD16', template_id: 16, name: '老顾客优惠券', member_id: 10, expire_date: '2027-01-01' }],
    getMemberCardsPromise: async () => [],
    listUsableCoachCardsPromise: async () => ({ cards: [] }),
    calcCareChargePromise: async req => ({ care: { ...req.care, common_charge: req.care.need_wax ? 230 : 170, discount: req.care.ticket_code ? 20 : 0 } }),
  });

  form.setProperty('shop', '万龙服务中心');
  form.setProperty('cares', [{
    id: 301, equipment: '双板', brand: 'Atomic', scale: '165', careImages: PHOTO,
    need_edge: 1, need_wax: 0, need_unwax: 0, common_charge: 170, repair_charge: 0, discount: 0,
  }]);
  form.setProperty('editingOrder', true);
  form.setProperty('initialUseDeposit', true);
  form.setProperty('memberId', 10);

  form._refreshCares();
  assert.equal(form.data.displayCares[0]._expanded, true);
  assert.equal(form.data.useDeposit, true);

  await form._autoSelectOldCustomerTicket();
  await form._scheduleCarePrice(0, { passive: true });
  await form.waitForPrices();

  // 被动加载：不自动塞入老顾客券，也不向后端触发 SaveCareRecept
  assert.ok(!form.data.displayCares[0].ticket_code);
  assert.ok(form.events.some(e => e.name === 'syncCare' && e.detail.needUpdate === false));
  assert.equal(form.events.some(e => e.name === 'syncCare' && e.detail.needUpdate === true), false);

  // 主动修改服务项目：触发 needUpdate=true，并按新项目重算价格
  form.onSvcToggle({ currentTarget: { dataset: { cidx: 0, flag: 'need_wax' } } });
  await settle();
  await form.waitForPrices();
  assert.equal(form.data.displayCares[0].common_charge, 230);
  assert.ok(form.events.some(e => e.name === 'syncCare' && e.detail.needUpdate === true));
});

test('order-payment 仅在目标 paymentId 确认为 valid=1 且状态为支付成功时才触发 paid；退页只作废当前 paymentId', async t => {
  const oldApp = global.getApp, oldWx = global.wx;
  let onMessage;
  let socketClosed = 0;
  const socket = {
    onOpen() {},
    onMessage(fn) { onMessage = fn; },
    onError() {},
    onClose() {},
    close() { socketClosed += 1; }
  };
  global.getApp = () => ({ globalData: { domainName: 'example.test', sessionKey: 'staff' } });
  global.wx = { connectSocket: () => socket };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; });

  const liveCalls = [], cancelCalls = [];
  const component = loadComponent('components/order-payment/index.js', {
    getPaymentLiveStatusPromise: async id => { liveCalls.push(id); return { stage: 'cancelled', status: '取消', paid: false }; },
    cancelPayingPromise: async (...args) => { cancelCalls.push(args); return {}; },
  });

  component.setData({ paymentId: 101, payMethod: 'wechat', order: { id: 35, type: '养护' } });
  component.initWebSocket();
  assert.ok(component.data.socket);

  // 1) valid=0 的作废支付记录（即便后端外层 code=0）不能弹出收款成功
  onMessage({ data: JSON.stringify({ code: 0, data: { id: 35, payments: [{ id: 101, valid: 0, status: '待支付' }] } }) });
  await settle();
  assert.equal(component.data.paymentStatus, 'pending');
  assert.equal(component.events.filter(e => e.name === 'paid').length, 0);
  assert.equal(socketClosed, 1);
  assert.equal(liveCalls.length, 1);
  assert.equal(component.data.payStage, 'cancelled');

  // 2) valid=1 但 status='取消' 也不能弹出收款成功
  component.initWebSocket();
  onMessage({ data: JSON.stringify({ code: 0, data: { id: 35, payments: [{ id: 101, valid: 1, status: '取消' }] } }) });
  await settle();
  assert.equal(component.data.paymentStatus, 'pending');
  assert.equal(component.events.filter(e => e.name === 'paid').length, 0);
  assert.equal(socketClosed, 2);
  assert.equal(liveCalls.length, 2);

  // 3) 仅当 valid=1 且 status='支付成功' 时才标记已支付
  component.initWebSocket();
  onMessage({ data: JSON.stringify({ code: 0, data: { id: 35, type: '养护', payments: [{ id: 101, valid: 1, status: '支付成功' }] } }) });
  assert.equal(component.data.paymentStatus, 'paid');
  assert.equal(component.events.filter(e => e.name === 'paid').length, 1);

  // 4) 养护单未支付退页：应只传入当前 paymentId（不能传 null 误伤其他付款单）
  const unpaidComp = loadComponent('components/order-payment/index.js', {
    cancelPayingPromise: async (...args) => { cancelCalls.push(args); return {}; },
  });
  unpaidComp.setData({ paymentId: 202, paymentStatus: 'pending', order: { id: 35, type: '养护' } });
  unpaidComp.invokeLifecycle('detached');
  await settle();
  assert.deepEqual(cancelCalls, [[35, 'staff', 202]]);
});
