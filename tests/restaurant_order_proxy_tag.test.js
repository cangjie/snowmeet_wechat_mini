const test = require('node:test')
const assert = require('node:assert/strict')
const { display } = require('../utils/restaurant_order.js')

test('餐饮列表：有成功的代付才显示「代」', () => {
  const flag = (...payments) => display({ id: 1, availablePayments: payments }).hasProxyPay
  const pay = (is_proxy_pay, status = '支付成功') => ({ id: 1, status, amount: 5, is_proxy_pay })
  assert.deepEqual([flag(pay(true)), flag(pay(false), pay(true)), flag(pay(false)), flag(pay(true, '待支付')), flag()], [true, true, false, false, false])
})

test('餐饮详情：写出付款人，代付注明，同一人付多笔只写一次', () => {
  const payer = (...list) => display({ id: 1, availablePayments: list.map(([payer_text, is_proxy_pay, status = '支付成功']) => ({ id: 1, amount: 5, status, payer_text, is_proxy_pay })) }).payerText
  assert.equal(payer(['苍杰(私) 186****7897', true]), '苍杰(私) 186****7897（代付）')
  assert.equal(payer(['189****1412', false], ['189****1412', false], ['张三', true]), '189****1412、张三（代付）')
  assert.equal(payer([undefined, false], ['李四', false, '待支付']), '')
})

test('支付明细：店员代付和他人代付颜色分开', () => {
  const rows = display({ id: 1, availablePayments: [[true, 1], [true, null], [false, 0]].map(([is_proxy_pay, is_staff_paid], id) => ({ id, status: '支付成功', amount: 1, is_proxy_pay, is_staff_paid })) }).paymentRecords
  assert.deepEqual(rows.map(r => [r._isStaffPaid, r._isProxy]), [[true, true], [false, true], [false, false]])
  const file = ext => require('node:fs').readFileSync(require('node:path').join(__dirname, '../components/payment-records/index.' + ext), 'utf8')
  assert.match(file('wxml'), /item\._isStaffPaid \? 'pay-table-row--staff' : item\._isProxy \? 'pay-table-row--proxy'/)
  assert.match(file('wxss'), /pay-table-row--staff \.pay-col-amount \{ color: #7c3aed; \}/)
})
