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

test('餐饮收款成功不跳到租赁订单详情', t => {
  global.getApp = () => ({ globalData: {} })
  let modal
  global.wx = { showModal: x => { modal = x }, reLaunch: x => { modal.next = x.url } }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/payment/settle/index.js', {})
  page._showPaidResult({ detail: { orderId: 5, payMethod: '微信支付', order: { type: '餐饮' } } })
  assert.equal(modal.showCancel, false)
  modal.success({ confirm: true })
  assert.equal(modal.next, '/pages/admin/reception/recept_scan')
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
