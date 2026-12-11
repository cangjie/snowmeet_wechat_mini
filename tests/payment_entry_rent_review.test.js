// 顾客看到的支付页（pages/order/payment_entry）。
// 2026-12-11 用户要求：任何顾客支付页打开后都不自动拉起微信支付（即使带 autoPay=1 或身份确认完成），
// 一律由顾客主动点击「敬请支付」（避免按钮变灰让客人误以为已支付成功）。
// 同时保留租赁单：租赁物默认展开；每件租赁物第一行是品类，第二行是编码 + 名称（同一行）。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle } = require('./reception_harness.js')

const FILE = 'pages/order/payment_entry.js'
const WXML = fs.readFileSync(path.join(__dirname, '../pages/order/payment_entry.wxml'), 'utf8')

function order(type) {
  return {
    id: 1, type, shop: '万龙服务中心', code: 'WT_ZL_261114_00001', biz_date: '2026-11-14T10:00:00',
    payments: [{ id: 43070, status: '待支付', valid: 1, pay_method: '微信支付', amount: 3000 }],
    rentals: type === '租赁' ? [{
      id: 5, name: '中级双板套餐', guaranty: 3000, pricePresets: [{ price: 260, discount: 0 }],
      rentItems: [
        { id: 1, code: 'B-001', name: '全能 170', class_name: '双板' },
        { id: 2, code: '', name: '雪杖', class_name: '雪杖' },
      ],
    }] : [],
    cares: [],
  }
}

function setup(bizType, { autoPay = true, orderLoadFailed = false } = {}) {
  global.getApp = () => ({
    loginPromiseNew: Promise.resolve(),
    globalData: { sessionKey: 'sk%20x', member: { id: 41275, wechatMiniOpenId: 'openid-x' } }
  })
  global.wx = { showToast() {}, showLoading() {}, hideLoading() {} }
  const calls = { pay: 0 }
  const fakeData = {
    getOrderFromPaymentByCustomer() {
      return orderLoadFailed ? Promise.reject(new Error('not found')) : Promise.resolve(order(bizType))
    },
    checkPayerIdentityPromise() { return Promise.resolve({ status: 'direct' }) },
  }
  const page = loadPage(FILE, fakeData)
  const origPay = page.pay
  page.pay = function () { calls.pay++; return origPay.apply(this, arguments) }
  page._doWepay = () => { calls.doWepay = (calls.doWepay || 0) + 1 }
  page.onLoad(autoPay ? { paymentId: '43070', autoPay: '1' } : { paymentId: '43070' })
  return { page, calls }
}

function cleanup() {
  delete global.getApp
  delete global.wx
}

test('所有业务类型（租赁/养护/餐饮/零售）及兜底视图：打开页面均不自动调起微信支付，按钮保持可点', async t => {
  t.after(cleanup)
  for (const type of ['租赁', '养护', '餐饮', '零售']) {
    for (const autoPay of [true, false]) {
      const { page, calls } = setup(type, { autoPay })
      page.onShow()
      await settle()
      assert.equal(page.data.identity.status, 'direct', `${type} autoPay=${autoPay}`)
      assert.equal(page.data.order.type, type)
      assert.equal(calls.pay, 0, `${type} autoPay=${autoPay} 不应自动调起支付`)
      assert.equal(page.data.paying, false, `${type} 按钮不能提前变灰`)
      assert.equal(page.data.payment.status, '待支付', '「敬请支付」按钮的显示条件仍然满足')
    }
  }
  const fallback = setup('养护', { autoPay: true, orderLoadFailed: true })
  fallback.page.onShow()
  await settle()
  assert.equal(fallback.page.data.identity.status, 'direct')
  assert.equal(fallback.calls.pay, 0, '拉单失败兜底视图也不应自动调起支付')
  assert.equal(fallback.page.data.paying, false)
})

test('所有业务类型：身份确认完成（onIdentityRefreshed）后也不自动支付，手动点 pay() 仍可正常发起', async t => {
  t.after(cleanup)
  for (const type of ['租赁', '养护', '餐饮', '零售']) {
    const { page, calls } = setup(type, { autoPay: false })
    page.onShow()
    await settle()
    calls.pay = 0
    calls.doWepay = 0
    page.onIdentityRefreshed({ detail: { result: { status: 'direct' } } })
    await settle()
    assert.equal(calls.pay, 0, `${type} onIdentityRefreshed 不应自动支付`)
    assert.equal(page.data.paying, false, `${type} 按钮保持可点`)
    assert.equal(page.data.identity.status, 'direct', type)

    page.pay()
    assert.equal(calls.pay, 1, `${type} 手动点击「敬请支付」应能正常发起`)
    assert.equal(calls.doWepay, 1, `${type} 手动点击应进入 _doWepay`)
  }
})

test('租赁物默认展开，点标题行可以收起', async t => {
  t.after(cleanup)
  const { page } = setup('租赁', { autoPay: false })
  page.onShow()
  await settle()
  assert.equal(page.data.order.rentals[0].expanded, true)
  page.toggleRental({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.order.rentals[0].expanded, false)
})

test('已支付订单打开 payment_entry 时不再调用 CheckPayerIdentity', async t => {
  t.after(cleanup)
  global.getApp = () => ({
    loginPromiseNew: Promise.resolve(),
    globalData: { sessionKey: 'sk%20x', member: { id: 41275, wechatMiniOpenId: 'openid-x' } }
  })
  global.wx = { showToast() {}, showLoading() {}, hideLoading() {} }
  let checks = 0
  const page = loadPage(FILE, {
    getOrderFromPaymentByCustomer() {
      return Promise.resolve({
        id: 1, type: '餐饮', shop: '多呆一会儿吧', code: 'CY-1', biz_date: '2026-12-11T13:00:00',
        orderStatus: '支付成功', paidAmount: 25.5, paying_amount: 0,
        payments: [{ id: 43070, status: '支付成功', valid: 1, pay_method: '微信支付', amount: 25.5 }],
        restaurantLines: [],
      })
    },
    checkPayerIdentityPromise() { checks++; return Promise.resolve({ status: 'error' }) },
  })
  page.onLoad({ paymentId: '43070' })
  page.onShow()
  await settle()
  assert.equal(page.data.order.payStatus, '支付成功')
  assert.equal(checks, 0)
})

test('每件租赁物：品类在上，编码和名称同一行', () => {
  const block = WXML.slice(WXML.indexOf('class="item-row"'), WXML.indexOf('养护内容'))
  const category = block.indexOf('item-category')
  const main = block.indexOf('item-main')
  const code = block.indexOf('item-code')
  const name = block.indexOf('item-name')
  assert.ok(category >= 0 && main > category, '品类行在编码名称行上面')
  assert.ok(code > main && name > code, '编码和名称都在同一个 item-main 行里')
  assert.equal(block.split('item-main').length - 1, 1, '一件租赁物只有一个编码名称行')
  assert.ok(!/<text class="label">(编码|名称|品类)<\/text>/.test(block), '不再是三行带标签的写法')
})
