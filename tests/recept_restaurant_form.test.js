const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage } = require('./reception_harness.js')

function setup(t) {
  const toasts = []
  const nav = []
  const storage = {}
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 's' } })
  global.wx = { getStorageSync: k => storage[k] || {}, setStorageSync: (k, v) => { storage[k] = v }, removeStorageSync: k => { delete storage[k] }, showToast: o => toasts.push(o.title), showLoading() {}, hideLoading() {}, navigateTo: o => nav.push(o.url), navigateBack: () => nav.push('back') }
  t.after(() => { delete global.getApp; delete global.wx })
  return { page: loadPage('pages/admin/reception/recept_new.js', {}), toasts, nav, storage }
}

test('餐饮追加复用桌号金额表单并提交给原订单', async t => {
  const { page, nav } = setup(t)
  await page.onLoad({ appendOrderId: '55' })
  assert.equal(page.data.bizType, 'restaurant')
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '38.50' } })
  page.onRestaurantDiscountInput({ detail: { value: '8.50' } })
  page.onRestaurantEntertainChange({ detail: { value: ['entertain'] } })
  let submitted
  page._appendRestaurantOrder = async (id, body) => { submitted = { id, body }; return { id } }
  await page.onRestaurantSubmit()
  assert.equal(submitted.id, 55)
  assert.equal(submitted.body.tableNo, '厅2')
  assert.equal(submitted.body.amount, 38.5)
  assert.equal(submitted.body.discount, 8.5)
  assert.equal(submitted.body.entertain, true)
  assert.deepEqual(nav, ['back'])
})

test('编辑餐饮明细回填全部字段并保存到原明细', async t => {
  const { page, nav } = setup(t)
  page._getRestaurantLines = async () => [{ id: 8, table_no: '厅2', amount: 20, discount_amount: 3,
    entertain: true, checkout_time: '2026-11-29T12:30:00', memo: '备注' }]
  await page.onLoad({ editOrderId: '55', editLineId: '8' })
  assert.equal(page.data.restaurantSelectedArea, '厅')
  assert.equal(page.data.restaurantSelectedNumber, 2)
  assert.equal(page.data.restaurantAmount, '20')
  assert.equal(page.data.restaurantDiscount, '3')
  assert.equal(page.data.restaurantEntertain, true)
  assert.equal(page.data.restaurantCheckoutTime, '12:30')
  assert.equal(page.data.restaurantMemo, '备注')
  let submitted
  page._updateRestaurantLine = async (orderId, lineId, body) => { submitted = { orderId, lineId, body }; return { id: orderId } }
  await page.onRestaurantSubmit()
  assert.equal(submitted.orderId, 55)
  assert.equal(submitted.lineId, 8)
  assert.equal(submitted.body.tableNo, '厅2')
  assert.equal(submitted.body.checkoutTime, '2026-11-29 12:30')
  assert.deepEqual(nav, ['back'])
})

test('招待下单保留金额和减免，直接进入订单详情', async t => {
  const { page, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '38.50' } })
  page.onRestaurantDiscountInput({ detail: { value: '8.50' } })
  page.onRestaurantEntertainChange({ detail: { value: ['entertain'] } })
  assert.equal(page.data.restaurantNetAmount, '30.00')
  let submitted
  page._createRestaurantOrder = async body => { submitted = body; return { id: 123, entertain: 1 } }
  await page.onRestaurantSubmit()
  await page.onRestaurantSubmit()
  assert.equal(submitted.entertain, true)
  assert.equal(submitted.amount, 38.5)
  assert.equal(submitted.discount, 8.5)
  assert.deepEqual(nav, ['/pages/restaurant/order_detail/index?id=123', '/pages/restaurant/order_detail/index?id=123'])
})

test('后端没有确认招待标识时不进入收款页面', async t => {
  const { page, nav, toasts } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '10' } })
  page.onRestaurantEntertainChange({ detail: { value: ['entertain'] } })
  page._createRestaurantOrder = async () => ({ id: 124 })
  await page.onRestaurantSubmit()
  await page.onRestaurantSubmit()
  assert.deepEqual(nav, [])
  assert.equal(toasts.at(-1), '后端未确认招待，请核查订单')
})

test('结账时间默认为当前分钟，可修改日期和时间并随订单提交', async t => {
  const { page } = setup(t)
  const before = Date.now()
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  const initial = new Date(`${page.data.restaurantCheckoutDate}T${page.data.restaurantCheckoutTime}:00`).getTime()
  assert.ok(initial <= Date.now() && initial >= before - 60000)
  page.onRestaurantCheckoutDateChange({ detail: { value: '2026-11-27' } })
  page.onRestaurantCheckoutTimeChange({ detail: { value: '18:35' } })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '38.50' } })
  let submitted
  page._createRestaurantOrder = async body => { submitted = body; return { id: 123 } }
  await page.onRestaurantSubmit()
  assert.equal(submitted.checkoutTime, '2026-11-27 18:35')
})

test('餐饮备注可以选填，并随下单请求提交', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  assert.equal(page.data.restaurantMemo, '')
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '20' } })
  page.onRestaurantMemoInput({ detail: { value: '少辣，靠窗' } })
  let submitted
  page._createRestaurantOrder = async body => { submitted = body; return { id: 101 } }
  await page.onRestaurantSubmit()
  assert.equal(submitted.memo, '少辣，靠窗')
})

test('餐饮桌号先选择区域，再单选该区域的号码', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧', customerName: '张三', memberId: '42' })
  assert.equal(page.data.bizLabel, '餐饮')
  assert.equal(page.data.shop, '多呆一会儿吧')
  assert.equal(page.data.restaurantDiscount, '')
  assert.equal(page.data.customer.memberId, 42)
  assert.deepEqual(page.data.restaurantAreas, ['厅', '卡', '包', '吧', '散', '咖', '自定义'])
  for (const [area, count] of [['厅', 8], ['卡', 3], ['包', 2], ['吧', 2], ['散', 3], ['咖', 3]]) {
    page.onRestaurantAreaTap({ currentTarget: { dataset: { area } } })
    assert.deepEqual(page.data.restaurantTableNumbers, Array.from({length: count}, (_, i) => i + 1))
    page.onRestaurantNumberTap({ currentTarget: { dataset: { number: count } } })
    assert.equal(page.data.restaurantSelectedNumber, count)
  }
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  assert.equal(page.data.restaurantSelectedNumber, null)
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 9 } } })
  assert.equal(page.data.restaurantSelectedNumber, null)
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '自定义' } } })
  page.onRestaurantCustomTableInput({ detail: { value: '露台2' } })
  assert.equal(page.data.restaurantCustomTable, '露台2')
})

test('下单校验桌号及金额，成功后进入通用收款页', async t => {
  const { page, toasts, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantSubmit()
  assert.equal(toasts.pop(), '请选择或输入桌号')
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  await page.onRestaurantSubmit()
  assert.equal(toasts.pop(), '请选择或输入桌号')
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '自定义' } } })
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
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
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
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '卡' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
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


test('减免未填写或清空时按零计算并提交', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '卡' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '10.00' } })
  assert.equal(page.data.restaurantDiscount, '')
  assert.equal(page.data.restaurantNetAmount, '10.00')
  page.onRestaurantDiscountInput({ detail: { value: '2' } })
  page.onRestaurantDiscountInput({ detail: { value: '' } })
  assert.equal(page.data.restaurantNetAmount, '10.00')
  let submitted
  page._createRestaurantOrder = async body => { submitted = body; return { id: 11 } }
  await page.onRestaurantSubmit()
  assert.equal(submitted.discount, 0)
})

test('允许全额减免并显示零元', async t => {
  const { page, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '卡' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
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
