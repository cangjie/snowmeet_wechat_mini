// 店员从餐饮订单详情页出的付款码：顾客可以自己填付款金额（微信、支付宝两端）
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle } = require('./reception_harness.js')
const rules = require('../utils/restaurant_pay_amount.js')

const makeOrder = (o = {}, p = {}) => ({ id: 5, type: '餐饮', order_source: 'restaurant_reception', code: 'X', biz_date: '2026-12-22T18:00:00',
  total_amount: 540, paidAmount: 0, paying_amount: 540, payments: [{ id: 9, valid: 1, status: '待支付', pay_method: '微信支付', amount: 540, ...p }], ...o })

function wechatPage(t, order, reply) {
  const urls = [], paid = [], toasts = [], state = { order }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: '/', sessionKey: 'k' } })
  global.wx = { showToast: x => toasts.push(x.title), requestPayment: x => paid.push(x) }
  t.after(() => { delete global.wx; delete global.getApp })
  const util = require('../utils/util.js'), original = util.performWebRequest
  util.performWebRequest = async url => { urls.push(url); return reply(url) }
  t.after(() => { util.performWebRequest = original })
  const page = loadPage('pages/order/payment_entry.js', { getOrderFromPaymentByCustomer: async () => state.order })
  page.setData({ paymentId: 9, identity: { status: 'direct' } })
  page.renderData(order)
  return { page, urls, paid, toasts, state }
}
const amountOf = url => (url.match(/&amount=([\d.]+)/) || [])[1]
const echo = url => ({ prepay_id: 'p', amount: Number(amountOf(url) || 540) })

test('餐饮待支付显示输入框，默认带待收金额；不改就不传金额', async t => {
  const { page, urls, paid } = wechatPage(t, makeOrder(), echo)
  assert.equal(page.data.amountEditable, true); assert.equal(page.data.payAmount, '540')
  page.pay(); await settle()
  assert.equal(amountOf(urls[0]), undefined); assert.equal(paid.length, 1)
})

test('多付、少付、挂账单都按填的金额下单', async t => {
  for (const [value, o] of [['600', {}], ['200.5', {}], ['600', { pay_option: '挂账' }]]) {
    const { page, urls, paid } = wechatPage(t, makeOrder(o), echo)
    page.amountInput({ detail: { value } }); page.pay(); await settle()
    assert.equal(amountOf(urls[0]), value); assert.equal(paid.length, 1)
  }
})

test('金额不对不下单；后端没按填的金额下单时不调起支付', async t => {
  const { page, urls, paid } = wechatPage(t, makeOrder(), () => ({ prepay_id: 'p', amount: 540 }))
  for (const value of ['', '0', '1.234', 'abc']) { page.amountInput({ detail: { value } }); page.pay(); await settle() }
  assert.equal(urls.length, 0)
  page.amountInput({ detail: { value: '600' } }); page.pay(); await settle()
  assert.equal(urls.length, 1); assert.equal(paid.length, 0); assert.equal(page.data.paying, false)
})

test('待收金额中途变了：下单被拒后重新拉订单，没改过的金额跟着更新，改过的保留', async t => {
  const { page, urls, state } = wechatPage(t, makeOrder(), url => { if (!amountOf(url)) throw new Error('不一致'); return echo(url) })
  state.order = makeOrder({ paying_amount: 600 })
  page.pay(); await settle()
  assert.equal(page.data.payAmount, '600'); assert.equal(page.data.order.dueStr, '¥600.00')
  page.pay(); await settle()
  assert.equal(amountOf(urls[1]), '600')
  page.amountInput({ detail: { value: '300' } }); page.renderData(makeOrder({ paying_amount: 700 }))
  assert.equal(page.data.payAmount, '300')
})

test('其他业务、已支付、旧餐饮单、另一种付款方式都不显示输入框', () => {
  const show = (o, p, method = '微信支付') => { const x = makeOrder(o, p); return rules.editable(x, x.payments[0], method) }
  assert.equal(show(), true)
  for (const args of [[{ type: '租赁' }], [{ order_source: null }], [{ paying_amount: 0 }], [{}, { status: '支付成功' }], [{}, {}, '支付宝']]) assert.equal(show(...args), false)
})

test('支付宝端：身份确认后不自动扣款，按填的金额下单', async t => {
  const root = path.join(__dirname, '../../alipay_snowmeet')
  const sent = [], trades = []
  global.getApp = () => ({ loginPromise: Promise.resolve(), globalData: { sessionKey: 'k' } })
  global.my = { showToast() {}, showLoading() {}, hideLoading() {}, alert() {}, tradePay: x => trades.push(x.tradeNO) }
  let page; global.Page = x => { page = x }
  t.after(() => { delete global.my; delete global.Page; delete global.getApp })
  const data = require(path.join(root, 'utils/data.js'))
  const order = makeOrder({}, { pay_method: '支付宝' })
  data.getOrderFromPaymentByCustomer = async () => order
  data.alipayPayByOrderPaymentPromise = async (id, key, amount) => { sent.push(amount); return { ali_trade_no: 'T', amount: amount == null ? 540 : amount } }
  delete require.cache[require.resolve(path.join(root, 'pages/payment_entry/index.js'))]
  require(path.join(root, 'pages/payment_entry/index.js'))
  page.setData = function (p) { Object.assign(this.data, p) }
  page.setData({ paymentId: 9 })
  page.onIdentityRefreshed({ detail: { result: { status: 'direct' } } }); await settle()
  assert.equal(page.data.payAmount, '540'); assert.equal(sent.length, 0)
  page.amountInput({ detail: { value: '600' } }); page.pay(); await settle()
  assert.deepEqual(sent, [600]); assert.deepEqual(trades, ['T'])
})

test('两端规则一致，付款页都有输入框', () => {
  const read = p => fs.readFileSync(path.join(__dirname, p), 'utf8')
  assert.equal(read('../utils/restaurant_pay_amount.js'), read('../../alipay_snowmeet/utils/restaurant_pay_amount.js'))
  assert.match(read('../pages/order/payment_entry.wxml'), /bindinput="amountInput"/)
  assert.match(read('../../alipay_snowmeet/pages/payment_entry/index.axml'), /onInput="amountInput"/)
})

test('顾客付少了，店员端提示还差多少，不说收款成功', t => {
  global.getApp = () => ({ globalData: {} })
  let modal; global.wx = { showModal: x => { modal = x } }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/payment/settle/index.js', {})
  page._showPaidResult({ detail: { orderId: 5, payMethod: '微信支付', order: { type: '餐饮', paying_amount: 340 } } })
  assert.equal(modal.title, '还没收齐'); assert.match(modal.content, /还差 ¥340\.00/)
  page._showPaidResult({ detail: { orderId: 5, payMethod: '微信支付', order: { type: '餐饮', paying_amount: null } } })
  assert.equal(modal.title, '收款成功')
})
