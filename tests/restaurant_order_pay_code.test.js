// 餐饮订单详情页「去支付」：出的码和自助收款是同一种，顾客进同一个「餐饮支付」页自己填金额
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadComponent, loadPage, settle } = require('./reception_harness.js')

function setup(t, order, reply) {
  global.getApp = () => ({ globalData: { requestPrefix: 'https://mini.snowmeet.top/api/', sessionKey: 'k', domainName: 'x' } })
  const toasts = []
  global.wx = { showToast: x => toasts.push(x.title), connectSocket: () => ({ onOpen() {}, onMessage() {}, onError() {}, onClose() {}, close() {} }) }
  const util = require('../utils/util.js'), original = util.performWebRequest
  const calls = [], events = []
  util.performWebRequest = async (url, body) => { calls.push({ url, body }); return reply(url, body) }
  const c = loadComponent('components/order-payment/index.js', { getOrderByStaffPromise: async () => ({ ...order, paying_amount: 40 }) }, { orderId: order.id })
  c.setData({ order, payMethod: '' })
  c.triggerEvent = (name, detail) => events.push({ name, detail })
  t.after(() => { c._stopSelfPayPolling(); util.performWebRequest = original; delete global.wx; delete global.getApp })
  return { c, calls, events, toasts, tap: method => c.onMethodTap({ currentTarget: { dataset: { method } } }) }
}
const restaurant = { id: 7, type: '餐饮', order_source: 'restaurant_reception', paying_amount: 100 }

test('普通单和挂账单，微信和支付宝都出自助收款的码', async t => {
  for (const order of [restaurant, { ...restaurant, pay_option: '挂账' }]) for (const method of ['wechat', 'alipay']) {
    const x = setup(t, order, url => url.includes('CreateForOrder') ? { id: 3, qrText: 'QR-' + method } : {})
    x.tap(method); await settle()
    assert.deepEqual(x.calls[0].body, { orderId: 7, payChannel: method })
    assert.ok(x.c.data.qrCodeUrl.endsWith('qrCodeText=QR-' + method))
    assert.equal(x.c.data.paymentId, null)
    assert.ok(!x.calls.some(c => /GetWepayPayment|GetAlipayMiniPayment/.test(c.url)))
    x.c._stopSelfPayPolling()
  }
})

test('其他业务仍用原来的付款码', async t => {
  const x = setup(t, { id: 8, type: '租赁', paying_amount: 10 }, () => ({ id: 5, order_id: 8 }))
  x.c.startStatusPolling = () => {}
  x.tap('wechat'); await settle()
  assert.match(x.calls[0].url, /GetWepayPayment\/8/)
  assert.ok(!x.calls.some(c => c.url.includes('CreateForOrder')))
})

test('状态跟着顾客走，付完只通知一次；码失效时重新读取订单', async t => {
  let view = { stage: 'waiting_scan' }
  const x = setup(t, restaurant, () => view)
  x.c.setData({ payMethod: 'wechat' })
  await x.c._pollSelfPay(3, 0); assert.equal(x.c.data.payStage, 'waiting')
  view = { stage: 'ready' }; await x.c._pollSelfPay(3, 0); assert.equal(x.c.data.payStage, 'scanned')
  view = { stage: 'payment', paymentId: 9 }; await x.c._pollSelfPay(3, 0); assert.equal(x.c.data.payStage, 'paying')
  view = { stage: 'expired' }; let loaded = 0; x.c.loadOrder = () => { loaded++ }
  await x.c._pollSelfPay(3, 0); assert.equal(loaded, 1); assert.equal(x.c.data.payMethod, '')
  view = { stage: 'paid', paymentId: 9, paymentSucceeded: true, orderReady: true }
  await x.c._pollSelfPay(3, 99); assert.equal(x.events.length, 0)
  await Promise.all([x.c._pollSelfPay(3, 0), x.c._pollSelfPay(3, 0)])
  assert.equal(x.events.length, 1); assert.equal(x.events[0].detail.order.paying_amount, 40)
})

test('顾客付少了，店员端提示还差多少', t => {
  global.getApp = () => ({ globalData: {} })
  let modal; global.wx = { showModal: x => { modal = x } }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/payment/settle/index.js', {})
  page._showPaidResult({ detail: { orderId: 7, order: { type: '餐饮', paying_amount: 40 } } })
  assert.equal(modal.title, '还没收齐'); assert.match(modal.content, /还差 ¥40\.00/)
  page._showPaidResult({ detail: { orderId: 7, order: { type: '餐饮', paying_amount: null } } })
  assert.equal(modal.title, '收款成功')
})
