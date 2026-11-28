const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage } = require('./reception_harness.js')

function setup(t) {
  const toasts = []
  const nav = []
  const storage = {}
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 's' } })
  global.wx = { getStorageSync: k => storage[k] || {}, setStorageSync: (k, v) => { storage[k] = v }, showToast: o => toasts.push(o.title), showLoading() {}, hideLoading() {}, navigateTo: o => nav.push(o.url) }
  t.after(() => { delete global.getApp; delete global.wx })
  return { page: loadPage('pages/admin/reception/recept_new.js', {}), toasts, nav, storage }
}

test('餐饮开单沿用顾客与门店，并提供卡、厅和自定义桌号', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧', customerName: '张三', memberId: '42' })
  assert.equal(page.data.bizLabel, '餐饮')
  assert.equal(page.data.shop, '多呆一会儿吧')
  assert.equal(page.data.restaurantDiscount, '0')
  assert.equal(page.data.customer.memberId, 42)
  assert.deepEqual(page.data.restaurantTables, [...Array.from({length: 10}, (_, i) => `卡${i+1}`), ...Array.from({length: 10}, (_, i) => `厅${i+1}`), '自定义'])
  page.onRestaurantTableTap({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.restaurantTableIndex, 0)
  page.onRestaurantTableTap({ currentTarget: { dataset: { index: 14 } } })
  assert.equal(page.data.restaurantTableIndex, 14)
  page.onRestaurantTableTap({ currentTarget: { dataset: { index: 20 } } })
  page.onRestaurantCustomTableInput({ detail: { value: '露台2' } })
  assert.equal(page.data.restaurantCustomTable, '露台2')
})

test('下单校验桌号及金额，成功后进入通用收款页', async t => {
  const { page, toasts, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantSubmit()
  assert.equal(toasts.pop(), '请选择或输入桌号')
  page.onRestaurantTableTap({ currentTarget: { dataset: { index: 20 } } })
  page.onRestaurantCustomTableInput({ detail: { value: '  ' } })
  page.onRestaurantSubmit()
  assert.equal(toasts.pop(), '请选择或输入桌号')
  page.onRestaurantCustomTableInput({ detail: { value: '露台2' } })
  for (const amount of ['', '0', '1.234', '-1']) {
    page.onRestaurantAmountInput({ detail: { value: amount } })
    page.onRestaurantSubmit()
    assert.equal(toasts.pop(), '请输入正确金额')
  }
  page.onRestaurantAmountInput({ detail: { value: '38.50' } })
  for (const discount of ['-1', '1.234', '39']) {
    page.onRestaurantDiscountInput({ detail: { value: discount } })
    await page.onRestaurantSubmit()
    assert.equal(toasts.pop(), '请输入正确的减免金额')
  }
  page.onRestaurantDiscountInput({ detail: { value: '8.50' } })
  assert.equal(page.data.restaurantNetAmount, '30.00')
  let submitted
  page._createRestaurantOrder = async body => { submitted = body; return { id: 123 } }
  await page.onRestaurantSubmit()
  assert.equal(submitted.tableNo, '露台2')
  assert.equal(submitted.amount, 38.5)
  assert.equal(submitted.discount, 8.5)
  assert.ok(submitted.requestId)
  assert.deepEqual(nav, ['/pages/payment/settle/index?orderId=123'])
})

test('重复点击下单不会创建两次', async t => {
  const { page, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧', isTest: '1', receptCheckinId: '7' })
  page.onRestaurantTableTap({ currentTarget: { dataset: { index: 10 } } })
  page.onRestaurantAmountInput({ detail: { value: '15.00' } })
  const requests = []
  let resolveRequest
  page._createRestaurantOrder = body => { requests.push(body); return new Promise(resolve => { resolveRequest = resolve }) }
  const pending = page.onRestaurantSubmit()
  await page.onRestaurantSubmit()
  assert.equal(requests.length, 1)
  assert.equal(requests[0].tableNo, '厅1')
  assert.equal(requests[0].isTest, true)
  assert.equal(requests[0].receptCheckinId, 7)
  resolveRequest({ id: 321 })
  await pending
  await page.onRestaurantSubmit()
  assert.equal(requests.length, 1)
  assert.deepEqual(nav, ['/pages/payment/settle/index?orderId=321', '/pages/payment/settle/index?orderId=321'])
})


test('请求失败后重试沿用原请求号', async t => {
  const { page, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantTableTap({ currentTarget: { dataset: { index: 0 } } })
  page.onRestaurantAmountInput({ detail: { value: '15' } })
  const requests = []
  page._createRestaurantOrder = async body => {
    requests.push(body)
    if (requests.length === 1) throw new Error('network')
    return { id: 99 }
  }
  await page.onRestaurantSubmit()
  await page.onRestaurantSubmit()
  assert.equal(requests[0].requestId, requests[1].requestId)
  assert.deepEqual(nav, ['/pages/payment/settle/index?orderId=99'])
})


test('减免默认零，允许全额减免并显示零元', async t => {
  const { page, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantTableTap({ currentTarget: { dataset: { index: 0 } } })
  page.onRestaurantAmountInput({ detail: { value: '10.00' } })
  assert.equal(page.data.restaurantNetAmount, '10.00')
  page.onRestaurantDiscountInput({ detail: { value: '10' } })
  assert.equal(page.data.restaurantNetAmount, '0.00')
  let submitted
  page._createRestaurantOrder = async body => { submitted = body; return { id: 11 } }
  await page.onRestaurantSubmit()
  assert.equal(submitted.discount, 10)
  assert.deepEqual(nav, ['/pages/payment/settle/index?orderId=11'])
})

test('小数金额按分计算，避免精度误差', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantAmountInput({ detail: { value: '0.30' } })
  page.onRestaurantDiscountInput({ detail: { value: '0.10' } })
  assert.equal(page.data.restaurantNetAmount, '0.20')
})
