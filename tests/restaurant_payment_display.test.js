const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadComponent, loadPage, settle } = require('./reception_harness.js')

test('收款页订单摘要识别餐饮及桌号', async t => {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 's' } })
  t.after(() => { delete global.getApp })
  const order = { id: 5, type: '餐饮', shop: '多呆一会儿吧', total_amount: 50, discountAmount: 11.5, paying_amount: 38.5, restaurantInfo: { table_no: '卡2' }, rentals: [], cares: [], retails: [] }
  const component = loadComponent('components/order-summary-card/index.js', { getOrderByStaffPromise: async () => order }, { orderId: 5 })
  component.loadOrder(); await settle()
  assert.equal(component.data.isRestaurant, true)
  assert.equal(component.data.order.restaurantInfo.table_no, '卡2')
  assert.equal(component.data.restaurantGrossStr, '¥50.00')
  assert.equal(component.data.restaurantDiscountStr, '¥11.50')
  assert.equal(component.data.payingAmountStr, '¥38.50')
})

test('餐饮收款成功可查看餐饮订单详情', t => {
  global.getApp = () => ({ globalData: {} })
  let modal
  global.wx = { showModal: x => { modal = x }, redirectTo: x => { modal.next = x.url } }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/payment/settle/index.js', {})
  page._showPaidResult({ detail: { orderId: 5, payMethod: '微信支付', order: { type: '餐饮' } } })
  modal.success({ confirm: true })
  assert.equal(modal.next, '/pages/restaurant/order_detail/index?id=5')
})

test('餐饮收款页可以回到订单详情继续追加', t => {
  global.getApp = () => ({ globalData: {} })
  let url
  global.wx = { redirectTo: x => { url = x.url } }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/payment/settle/index.js', {})
  page.setData({ orderId: 5 })
  page.onOrderLoaded({ detail: { type: '餐饮' } })
  assert.equal(page.data.isRestaurant, true)
  page.onRestaurantAppend()
  assert.equal(url, '/pages/restaurant/order_detail/index?id=5')
})

test('旧收款二维码的延迟通知不会标记新收款成功', t => {
  global.getApp = () => ({ globalData: { domainName: 'example.test' } })
  let onMessage
  const socket = { onOpen() {}, onMessage(fn) { onMessage = fn }, onError() {}, onClose() {}, close() {} }
  global.wx = { connectSocket: () => socket }
  t.after(() => { delete global.wx; delete global.getApp })
  const component = loadComponent('components/order-payment/index.js', {}, {})
  component.setData({ paymentId: 11, order: { id: 5 } })
  component.initWebSocket()
  component.setData({ paymentId: 12 })
  onMessage({ data: JSON.stringify({ code: 0, data: { id: 5 } }) })
  assert.notEqual(component.data.paymentStatus, 'paid')
})

test('两端顾客支付页包含餐饮桌号', () => {
  for (const file of ['../pages/order/payment_entry.wxml', '../../alipay_snowmeet/pages/payment_entry/index.axml']) {
    const markup = fs.readFileSync(path.join(__dirname, file), 'utf8')
    assert.match(markup, /order\.type\s*==\s*'餐饮'/)
    assert.match(markup, /order\.restaurantInfo\.table_no/)
    assert.match(markup, /order\.restaurantGrossStr/)
    assert.match(markup, /order\.restaurantDiscountStr/)
  }
})


test('微信顾客支付页：餐饮原金额、减免、当前付款金额分别显示', t => {
  global.getApp = () => ({ globalData: {} })
  t.after(() => { delete global.getApp })
  const page = loadPage('pages/order/payment_entry.js', {})
  page.setData({ paymentId: 123 })
  const order = { id: 5, type: '餐饮', shop: '多呆一会儿吧', code: 'QJ_CY_261128_00001',
    biz_date: '2026-11-28T12:00:00', total_amount: 50, discountAmount: 11.5, paidAmount: 0,
    paying_amount: 38.5, payments: [{ id: 123, valid: 1, status: '待支付', pay_method: '微信支付', amount: 38.5 }] }
  page.renderData(order)
  assert.equal(page.data.order.restaurantGrossStr, '¥50.00')
  assert.equal(page.data.order.restaurantDiscountStr, '¥11.50')
  assert.equal(page.data.order.paying_amountStr, '¥38.50')
})

test('顾客支付页显示餐饮多桌及招待与普通减免', t => {
  global.getApp = () => ({ globalData: {} })
  t.after(() => { delete global.getApp })
  const page = loadPage('pages/order/payment_entry.js', {})
  page.setData({ paymentId: 123 })
  page.renderData({ id: 5, type: '餐饮', code: 'QJ_CY_1', biz_date: '2026-11-28T12:00:00', total_amount: 70,
    discountAmount: 26.5, restaurantManualDiscountAmount: 11.5, restaurantEntertainAmount: 15, paidAmount: 0, paying_amount: 43.5,
    restaurantLines: [{ table_no: '厅1', amount: 50, discount_amount: 11.5 }, { table_no: '卡2', amount: 20, discount_amount: 5, entertain: true }],
    payments: [{ id: 123, valid: 1, status: '待支付', pay_method: '微信支付', amount: 43.5 }] })
  assert.equal(page.data.order.restaurantDiscountStr, '¥11.50')
  assert.equal(page.data.order.restaurantEntertainStr, '¥15.00')
  assert.equal(page.data.order.restaurantLines[1].amountStr, '¥20.00')
})
