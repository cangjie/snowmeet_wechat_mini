// 微信收款发小程序卡片（代替转发二维码），四种业务共用；付款页按业务显示内容。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, loadComponent, settle } = require('./reception_harness')
const util = require('../utils/util.js')

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

function env(t, reply) {
  const prev = [global.getApp, global.wx, util.performWebRequest]
  const requests = [], modals = []
  global.getApp = () => ({ globalData: { sessionKey: 'sk', requestPrefix: 'https://x.test/api/', domainName: 'x.test', member: {} }, loginPromiseNew: Promise.resolve() })
  global.wx = { showToast() {}, showLoading() {}, hideLoading() {}, showModal: o => modals.push(o),
    connectSocket: () => ({ onOpen() {}, onMessage() {}, onError() {}, onClose() {}, send() {}, close() {} }) }
  util.performWebRequest = async (url, body) => { requests.push(url.split('/api/')[1].split('?')[0]); return reply ? reply(url, body) : {} }
  t.after(() => { [global.getApp, global.wx, util.performWebRequest] = prev })
  return { requests, modals }
}
const fakeData = (canceled) => ({ getPaymentLiveStatusPromise: async () => ({ stage: 'waiting' }), cancelPayingPromise: async (...a) => { canceled.push(a) } })
const button = (card) => ({ from: 'button', target: { dataset: { card } } })

function cashier(t, order, canceled) {
  env(t, (url) => url.includes('CreateForOrder') ? { id: 9, code: 'rs_v1', qrText: 'q', payForPhone: null } : { id: 77, order_id: order.id })
  const c = loadComponent('components/order-payment/index.js', fakeData(canceled || []), { orderId: order.id })
  c.setData({ order })
  t.after(() => { c.stopStatusPolling(); c._stopSelfPayPolling() })
  return c
}
const cards = (c) => c.events.filter(e => e.name === 'paycard').map(e => e.detail)

for (const [type, title] of [['租赁', '租赁订单'], ['养护', '养护订单'], ['零售', '零售订单']]) {
  test(type + '：微信收款发出打开付款页的卡片', async t => {
    const c = cashier(t, { id: 5, type, paying_amount: 60, cares: [] })
    c._startMethod('wechat'); await settle()
    assert.equal(c.data.payCardReady, true)
    const page = loadPage('pages/payment/settle/index.js', {})
    page.onPayCard({ detail: cards(c)[0] })
    const shared = page.onShareAppMessage(button('pay'))
    assert.equal(shared.path, '/pages/order/payment_entry?paymentId=77')
    assert.equal(shared.title, title + '待支付 ¥60.00，点开付款')
    assert.ok(shared.imageUrl)
    assert.equal(page.onShareAppMessage({ from: 'menu' }).path, '/pages/index/index')
  })
}

test('餐饮：卡片打开餐饮支付页', async t => {
  const c = cashier(t, { id: 5, type: '餐饮', order_source: 'restaurant_reception', paying_amount: 60 })
  c._startMethod('wechat'); await settle()
  const page = loadPage('pages/payment/settle/index.js', {})
  page.onPayCard({ detail: cards(c)[0] })
  assert.equal(page.onShareAppMessage(button('pay')).path, '/pages/restaurant/self_pay_customer/index?code=rs_v1')
})

test('支付宝仍转发二维码，不给卡片', async t => {
  const c = cashier(t, { id: 5, type: '租赁', paying_amount: 60 })
  c._startMethod('alipay'); await settle()
  assert.equal(c.data.payCardReady, false)
  assert.deepEqual(cards(c), [])
})

test('发过卡片后店员离开，付款单不作废；没发过的照旧作废', async t => {
  for (const sent of [true, false]) {
    const canceled = []
    const c = cashier(t, { id: 5, type: '租赁', paying_amount: 60 }, canceled)
    c._startMethod('wechat'); await settle()
    if (sent) c.onSendPayCard()
    c.invokeLifecycle('detached')
    assert.equal(canceled.length, sent ? 0 : 1)
  }
})

test('付款页：零售显示商品明细，没付的可以再转发，付过的不带订单', t => {
  env(t)
  const page = loadPage('pages/order/payment_entry.js', {})
  page.setData({ paymentId: 77 })
  const order = (status) => ({ type: '零售', biz_date: '2026-12-27T10:00:00', payments: [{ id: 77, status, amount: 60, pay_method: '微信支付' }],
    retails: [{ id: 1, product: { name: '手套' }, deal_price: 40 }, { id: 2, retail_type: '服装', deal_price: 20 }] })
  page.renderData(order('待支付'))
  assert.deepEqual(page.data.order.retailLines.map(l => [l.name, l.amountStr]), [['手套', '¥40.00'], ['服装', '¥20.00']])
  assert.equal(page.onShareAppMessage().path, '/pages/order/payment_entry?paymentId=77')
  page.renderData(order('支付成功'))
  assert.equal(page.onShareAppMessage().path, '/pages/index/index')
})

test('普通付款页只能微信付，没有储值入口', () => {
  for (const f of ['pages/order/payment_entry.wxml', 'pages/restaurant/self_pay_customer/index.wxml']) assert.doesNotMatch(read(f), /储值/)
})

test('模板：微信给卡片，支付宝给二维码；他人储值支付的单不重复给卡片', () => {
  const wxml = read('components/order-payment/index.wxml')
  assert.match(wxml, /payCardReady && !proxyPending[^>]*open-type="share" data-card="pay"/)
  assert.match(wxml, /payMethod === 'alipay'[^>]*onShareQrCode/)
  const staff = read('pages/restaurant/self_pay_staff/index.wxml')
  assert.match(staff, /payChannel !== 'alipay'[^>]*open-type="share"/)
  assert.match(read('pages/payment/settle/index.wxml'), /bind:paycard="onPayCard"/)
})
