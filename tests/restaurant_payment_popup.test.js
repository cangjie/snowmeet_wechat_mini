// 餐饮订单列表：点金额弹出支付明细，付款和退款按时间从早到晚混排
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, tap } = require('./reception_harness.js')
const { display } = require('../utils/restaurant_order.js')

global.getApp = () => ({ globalData: {} })

const order = () => ({
  id: 9, code: 'QJ_CY_1', type: '餐饮', paidAmount: 300, refundAmount: 50, surplusAmount: 250, restaurantLines: [{ id: 1, table_no: '厅2' }],
  availablePayments: [
    { id: 8, status: '支付成功', pay_method: '支付宝', amount: 100, paid_date: '2026-12-24T21:00:00' },
    { id: 7, status: '支付成功', pay_method: '微信支付', amount: 200, paid_date: '2026-12-24T19:00:00',
      refunds: [{ id: 8, state: 1, amount: 50, create_date: '2026-12-24T20:00:00', reason: '多收' }] },
    { id: 6, status: '待支付', pay_method: '微信支付', amount: 1 }]
})

test('付款和退款按时间混排，编号不重复，没有时间的放最后', () => {
  const rows = display(order()).paymentTimeline
  assert.deepEqual(rows.map(r => [r.id, r.paid_dateTimeStr, r.pay_method, !!r._isRefund, r.amountStr]), [
    ['p7', '19:00:00', '微信支付', false, '¥200.00'], ['r8', '20:00:00', '微信支付', true, '¥50.00'], ['p8', '21:00:00', '支付宝', false, '¥100.00']])
  const o = order(); delete o.availablePayments[1].paid_date
  assert.deepEqual(display(o).paymentTimeline.map(r => r.id), ['r8', 'p8', 'p7'])
  assert.deepEqual(display({ id: 1 }).paymentTimeline, [])
})

test('点金额打开弹窗，关闭后收起', () => {
  const page = loadPage('pages/restaurant/order_list/index.js', {})
  page.renderOrders([order()], 1, 1, 50)
  page.openPayments(tap({ id: 9 }))
  const p = page.data.paymentPopup
  assert.deepEqual([p.show, p.code, p.table, p.paid, p.refunded, p.surplus, p.rows.length], [true, 'QJ_CY_1', '厅2', '¥300.00', '¥50.00', '¥250.00', 3])
  page.closePayments(); assert.equal(page.data.paymentPopup.show, false)
  page.openPayments(tap({ id: 404 })); assert.equal(page.data.paymentPopup.show, false)
})

test('三行金额都能点，且不会同时跳到订单详情', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/restaurant/order_list/index.wxml'), 'utf8')
  assert.equal(wxml.split('catchtap="openPayments"').length - 1, 3)
})
