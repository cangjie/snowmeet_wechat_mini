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
  const before = x.events.length
  await x.c._pollSelfPay(3, 99); assert.equal(x.events.length, before)
  await Promise.all([x.c._pollSelfPay(3, 0), x.c._pollSelfPay(3, 0)])
  const done = x.events.filter(e => e.name === 'paid')
  assert.equal(done.length, 1); assert.equal(done[0].detail.order.paying_amount, 40)
})

test('顾客填少了马上红色提示并弹窗震动一次，改够了就消失；付完停在本页', async t => {
  global.getApp = () => ({ globalData: {} })
  const modals = [], redirects = []; let shakes = 0
  global.wx = { showModal: x => modals.push(x), vibrateLong: () => { shakes++ }, redirectTo: x => redirects.push(x.url) }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/payment/settle/index.js', {})
  page.setData({ orderId: 7 })
  const say = totalAmount => page.onSelfPay({ detail: { view: { billAmount: 100, totalAmount } } })
  say(null); assert.equal(page.data.short, null)
  say(60); say(60)
  assert.deepEqual(page.data.short, { bill: '100.00', amount: '60.00', diff: '40.00' })
  assert.equal(modals.length, 1); assert.equal(shakes, 1); assert.match(modals[0].content, /只填了 ¥60\.00，少 ¥40\.00/)
  say(120); assert.equal(page.data.short, null)
  say(60); assert.equal(modals.length, 2)
  page._showPaidResult({ detail: { orderId: 7, order: { type: '餐饮', paying_amount: 40 } } })
  assert.equal(page.data.shortPaid, true); assert.equal(page.data.short.diff, '40.00')
  assert.equal(modals.length, 2); assert.equal(redirects.length, 0)
  page.onShortOrderDetail(); assert.match(redirects[0], /order_detail\/index\?id=7/)
})

test('付够或多付仍提示收款成功', t => {
  global.getApp = () => ({ globalData: {} })
  let modal; global.wx = { showModal: x => { modal = x } }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/payment/settle/index.js', {})
  page._showPaidResult({ detail: { orderId: 7, order: { type: '餐饮', paying_amount: null } } })
  assert.equal(modal.title, '收款成功'); assert.equal(page.data.short, null)
})
