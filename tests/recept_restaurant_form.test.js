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
  assert.deepEqual(page.data.restaurantAreas, ['厅', '卡', '包', '散', '教室', '前门桌', '后门桌', '后门冷柜', '咖啡吧台', '披萨吧台', '前门冷柜', 'VIP', '自定义'])
  for (const [area, count] of [['厅', 8], ['卡', 3], ['包', 2], ['散', 4], ['教室', 2], ['后门桌', 2]]) {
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
  for (const amount of ['', '1.234', '-1']) {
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


test('非招待的 0 元单下单即生效，直接进订单详情；旧后端仍未生效时照旧去结算页', async t => {
  for (const [order, expected] of [
    [{ id: 700, dealed: 1, paying_amount: 0 }, '/pages/restaurant/order_detail/index?id=700'],
    [{ id: 701, dealed: 0, paying_amount: 0 }, '/pages/payment/settle/index?orderId=701']
  ]) {
    const { page, nav } = setup(t)
    await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
    page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
    page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
    page.onRestaurantAmountInput({ detail: { value: '0' } })
    let submitted
    page._createRestaurantOrder = async body => { submitted = body; return order }
    await page.onRestaurantSubmit()
    await page.onRestaurantSubmit()
    assert.equal(submitted.amount, 0)
    assert.ok(!submitted.entertain)
    assert.deepEqual(nav, [expected, expected])
  }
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

test('一次开多桌，分别记录金额及招待并统一提交', async t => {
  const { page, nav } = setup(t)
  await page.onLoad({ bizType: 'restaurant', shop: '多呆一会儿吧' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '100' } })
  page.onRestaurantDiscountInput({ detail: { value: '10' } })
  page.onRestaurantAddTable()
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '卡' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '50' } })
  page.onRestaurantEntertainChange({ detail: { value: ['entertain'] } })
  let request
  page._createRestaurantOrder = async body => { request = body; return { id: 42, entertain: 1, paying_amount: 90, restaurantLines: [{ request_id: body.requestId }, ...body.additionalLines.map(x => ({ request_id: x.requestId }))] } }
  await page.onRestaurantSubmit()
  assert.equal(request.tableNo, '厅1')
  assert.equal(request.discount, 10)
  assert.equal(request.additionalLines.length, 1)
  assert.equal(request.additionalLines[0].tableNo, '卡2')
  assert.equal(request.additionalLines[0].amount, 50)
  assert.equal(request.additionalLines[0].entertain, true)
  assert.ok(request.additionalLines[0].requestId)
  assert.deepEqual(nav, ['/pages/payment/settle/index?orderId=42'])
})

test('已添加桌位可修改或删除，合计随之变化', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '100' } })
  page.onRestaurantAddTable()
  assert.equal(page.data.restaurantTotalAmount, '100.00')
  page.onSavedRestaurantAmountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '80' } })
  assert.equal(page.data.restaurantTables[0].number, 1)
  assert.equal(page.data.restaurantTotalAmount, '80.00')
  page.onRestaurantRemoveDisplayTable({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.restaurantTotalAmount, '0.00')
})

test('多桌请求失败后重试沿用全部明细请求号', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '10' } })
  page.onRestaurantAddTable()
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '20' } })
  const requests = []
  page._createRestaurantOrder = async body => { requests.push(body); if (requests.length === 1) throw new Error('network'); return { id: 10, paying_amount: 30, restaurantLines: [{ request_id: body.requestId }, ...body.additionalLines.map(x => ({ request_id: x.requestId }))] } }
  await page.onRestaurantSubmit(); await page.onRestaurantSubmit()
  assert.equal(requests[0].requestId, requests[1].requestId)
  assert.equal(requests[0].additionalLines[0].requestId, requests[1].additionalLines[0].requestId)
})

test('旧后端未确认全部桌位时阻止进入支付', async t => {
  const { page, nav, toasts } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '10' } })
  page.onRestaurantAddTable()
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '卡' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '20' } })
  page._createRestaurantOrder = async () => ({ id: 99, paying_amount: 10 })
  await page.onRestaurantSubmit()
  assert.deepEqual(nav, [])
  assert.match(toasts.at(-1), /未确认|核查/)
})

test('已添加桌位默认折叠，可展开查看，再次点击收起', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '15' } })
  page.onRestaurantAddTable()
  assert.equal(page.data.restaurantTables[0].expanded, false)
  page.onRestaurantToggleTable({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.restaurantTables[0].expanded, true)
  page.onRestaurantToggleTable({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.restaurantTables[0].expanded, false)
})

test('有空白桌位时即使其他桌完整也不能下单', async t => {
  const { page, toasts } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '15' } })
  page.onRestaurantAddTable()
  let calls = 0; page._createRestaurantOrder = async () => { calls++; return { id: 1 } }
  await page.onRestaurantSubmit()
  assert.equal(calls, 0)
  assert.equal(toasts.at(-1), '请选择或输入桌号')
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '卡' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantEntertainChange({ detail: { value: ['entertain'] } })
  await page.onRestaurantSubmit()
  assert.equal(calls, 0)
  assert.equal(toasts.at(-1), '请输入正确金额')
})

test('填写零元可以开单，自定义桌号不可为空', async t => {
  const { page, toasts } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '自定义' } } })
  page.onRestaurantAmountInput({ detail: { value: '0' } })
  let request
  page._createRestaurantOrder = async body => { request = body; return { id: 11 } }
  await page.onRestaurantSubmit()
  assert.equal(request, undefined)
  assert.equal(toasts.at(-1), '请选择或输入桌号')
  page.onRestaurantCustomTableInput({ detail: { value: '随便' } })
  await page.onRestaurantSubmit()
  assert.equal(request.amount, 0)
  assert.equal(request.tableNo, '随便')
})

test('开单栏在金额后显示当前桌数', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/admin/reception/recept_new.wxml'), 'utf8')
  assert.match(wxml, /restaurant-total[\s\S]{0,180}restaurantDisplayTables\.length[\s\S]{0,30}桌/)
})

test('下单默认禁用，所有桌位有效时启用，修改后立即重新校验', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '20' } })
  assert.equal(page.data.restaurantCanSubmit, true)
  page.onRestaurantAddTable()
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '卡' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '0' } })
  assert.equal(page.data.restaurantCanSubmit, true)
  page.onSavedRestaurantAmountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '' } })
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onSavedRestaurantAmountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '30' } })
  assert.equal(page.data.restaurantCanSubmit, true)
  assert.equal(page.data.restaurantTotalAmount, '30.00')
})

test('已添加桌位展开直接编辑并随下单提交，无需保存', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '10' } })
  page.onRestaurantAddTable()
  page.onRestaurantToggleTable({ currentTarget: { dataset: { index: 0 } } })
  page.onSavedRestaurantAreaTap({ currentTarget: { dataset: { index: 0, area: '卡' } } })
  page.onSavedRestaurantNumberTap({ currentTarget: { dataset: { index: 0, number: 3 } } })
  page.onSavedRestaurantAmountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '25' } })
  page.onSavedRestaurantMemoInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '加菜' } })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 2 } } })
  page.onRestaurantAmountInput({ detail: { value: '8' } })
  let request
  page._createRestaurantOrder = async body => { request = body; return { id: 42, paying_amount: 33, restaurantLines: [{ request_id: body.requestId }, ...body.additionalLines.map(x => ({ request_id: x.requestId }))] } }
  await page.onRestaurantSubmit()
  assert.equal(request.tableNo, '卡3')
  assert.equal(request.amount, 25)
  assert.equal(request.memo, '加菜')
  assert.equal(request.additionalLines[0].tableNo, '厅2')
})

test('实际滑动组件右划展开左侧删除，竖滑不展开', t => {
  const swipePath = require.resolve('../miniprogram_npm/@vant/weapp/swipe-cell/index.js')
  const oldBehavior = global.Behavior, oldComponent = global.Component, oldWx = global.wx
  let definition, instance
  global.Behavior = value => value
  global.Component = value => { definition = value }
  global.wx = { getSystemInfoSync: () => ({ platform: 'devtools', SDKVersion: '3.5.8' }) }
  t.after(() => { if (instance) definition.detached.call(instance); global.Behavior = oldBehavior; global.Component = oldComponent; global.wx = oldWx; delete require.cache[swipePath] })
  delete require.cache[swipePath]
  require(swipePath)
  const events = []
  instance = { data: { leftWidth: 72, rightWidth: 0, disabled: false, catchMove: false },
    setData(patch) { Object.assign(this.data, patch) }, triggerEvent(name, detail) { events.push({ name, detail }) } }
  for (const behavior of definition.behaviors) if (behavior && behavior.methods) Object.assign(instance, behavior.methods)
  Object.assign(instance, definition.methods)
  definition.attached.call(instance)
  const event = (x, y) => ({ touches: [{ clientX: x, clientY: y }] })
  instance.startDrag(event(20, 20)); instance.onDrag(event(22, 65)); instance.endDrag()
  assert.equal(instance.offset, 0)
  instance.startDrag(event(20, 20)); instance.onDrag(event(80, 22))
  assert.equal(instance.data.catchMove, true)
  instance.endDrag()
  assert.equal(instance.offset, 72)
  assert.match(instance.data.wrapperStyle, /translate3d\(72px/)
  instance.onClick({ currentTarget: { dataset: { key: 'left' } } })
  assert.deepEqual(events.at(-1), { name: 'click', detail: 'left' })
})

test('未填完整的桌位可稍后补全，填写招待也必须填写金额', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAddTable()
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '5' } })
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onSavedRestaurantAreaTap({ currentTarget: { dataset: { index: 0, area: '自定义' } } })
  page.onSavedRestaurantCustomTableInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '露台' } })
  page.onSavedRestaurantEntertainChange({ currentTarget: { dataset: { index: 0 } }, detail: { value: ['entertain'] } })
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onSavedRestaurantAmountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '0' } })
  assert.equal(page.data.restaurantCanSubmit, true)
  page.onSavedRestaurantDiscountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '1' } })
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onSavedRestaurantDiscountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '' } })
  assert.equal(page.data.restaurantCanSubmit, true)
})

test('已添加桌位的结账时间、减免和招待选择自动进入提交数据', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAddTable()
  const target = { currentTarget: { dataset: { index: 0, area: '包' } } }
  page.onSavedRestaurantAreaTap(target)
  page.onSavedRestaurantNumberTap({ currentTarget: { dataset: { index: 0, number: 1 } } })
  page.onSavedRestaurantAmountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '20' } })
  page.onSavedRestaurantDiscountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '2' } })
  page.onSavedRestaurantCheckoutDateChange({ currentTarget: { dataset: { index: 0 } }, detail: { value: '2026-11-29' } })
  page.onSavedRestaurantCheckoutTimeChange({ currentTarget: { dataset: { index: 0 } }, detail: { value: '18:30' } })
  page.onSavedRestaurantEntertainChange({ currentTarget: { dataset: { index: 0 } }, detail: { value: ['entertain'] } })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '10' } })
  let request
  page._createRestaurantOrder = async body => { request = body; return { id: 55, entertain: 1, paying_amount: 10, restaurantLines: [{ request_id: body.requestId }, ...body.additionalLines.map(x => ({ request_id: x.requestId }))] } }
  await page.onRestaurantSubmit()
  assert.equal(request.tableNo, '包1')
  assert.equal(request.discount, 2)
  assert.equal(request.entertain, true)
  assert.equal(request.checkoutTime, '2026-11-29 18:30')
  assert.equal(request.additionalLines[0].tableNo, '厅1')
})

test('开单按钮绑定禁用状态，桌位展开后直接显示表单', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/admin/reception/recept_new.wxml'), 'utf8')
  assert.match(wxml, /class="restaurant-submit"[^>]*disabled="\{\{!restaurantCanSubmit \|\| restaurantSubmitting\}\}"/)
  for (const handler of ['onRestaurantTableAreaTap', 'onRestaurantTableNumberTap', 'onRestaurantTableAmountInput', 'onRestaurantTableDiscountInput', 'onRestaurantTableMemoInput']) assert.match(wxml, new RegExp(handler))
  assert.doesNotMatch(wxml, /onRestaurantEditTable|>修改<|>保存</)
})

test('删除未填桌位后按剩余桌位重新启用下单', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAddTable()
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '2' } })
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onRestaurantRemoveDisplayTable({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.restaurantCanSubmit, true)
  assert.equal(page.data.restaurantTotalAmount, '2.00')
})

test('已添加桌位失效时无法通过直接调用绕过校验', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAddTable()
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '2' } })
  let calls = 0
  page._createRestaurantOrder = async () => { calls++; return { id: 1 } }
  await page.onRestaurantSubmit()
  assert.equal(calls, 0)
})

test('删除当前新增桌后保留之前桌位及其输入', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  page.onRestaurantAreaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.onRestaurantNumberTap({ currentTarget: { dataset: { number: 1 } } })
  page.onRestaurantAmountInput({ detail: { value: '20' } })
  page.onRestaurantAddTable()
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onRestaurantRemoveDisplayTable({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(page.data.restaurantDisplayTables.length, 1)
  assert.equal(page.data.restaurantSelectedArea, '厅')
  assert.equal(page.data.restaurantSelectedNumber, 1)
  assert.equal(page.data.restaurantAmount, '20')
  assert.equal(page.data.restaurantCanSubmit, true)
  assert.equal(page.data.restaurantTotalAmount, '20.00')
})

test('所有桌位统一折叠和删除，新桌默认为空并可折叠', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  assert.equal(page.data.restaurantDisplayTables.length, 1)
  assert.equal(page.data.restaurantDisplayTables[0].expanded, true)
  page.onRestaurantToggleTable({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.restaurantDisplayTables[0].expanded, false)
  page.onRestaurantAddTable()
  assert.equal(page.data.restaurantDisplayTables.length, 2)
  assert.equal(page.data.restaurantDisplayTables[1].expanded, true)
  assert.equal(page.data.restaurantDisplayTables[1].amountInput, '')
  page.onRestaurantToggleTable({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(page.data.restaurantDisplayTables[1].expanded, false)
  page.onRestaurantRemoveDisplayTable({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(page.data.restaurantDisplayTables.length, 1)
  page.onRestaurantRemoveDisplayTable({ currentTarget: { dataset: { index: 0 } } })
  assert.equal(page.data.restaurantDisplayTables.length, 0)
  assert.equal(page.data.restaurantCanSubmit, false)
  page.onRestaurantAddTable()
  assert.equal(page.data.restaurantDisplayTables.length, 1)
  assert.equal(page.data.restaurantDisplayTables[0].amountInput, '')
})

test('餐饮桌位复用养护滑动组件，右滑显示左侧删除操作', () => {
  const fs = require('node:fs')
  const path = require('node:path')
  const root = path.join(__dirname, '..')
  const config = JSON.parse(fs.readFileSync(path.join(root, 'pages/admin/reception/recept_new.json'), 'utf8'))
  const wxml = fs.readFileSync(path.join(root, 'pages/admin/reception/recept_new.wxml'), 'utf8')
  assert.equal(config.usingComponents['van-swipe-cell'], '@vant/weapp/swipe-cell/index')
  assert.match(wxml, /<van-swipe-cell[^>]*left-width="\{\{\s*72\s*\}\}"/)
  assert.match(wxml, /slot="left"[^>]*catchtap="onRestaurantRemoveDisplayTable"/)
  assert.doesNotMatch(wxml, /onSavedTableTouchMove/)
})

test('统一桌位表单把当前桌和已添加桌的操作路由到对应桌', async t => {
  const { page } = setup(t)
  await page.onLoad({ bizType: 'restaurant' })
  const tap = (index, extra) => ({ currentTarget: { dataset: { index, ...extra } } })
  const input = (index, value) => ({ currentTarget: { dataset: { index } }, detail: { value } })
  page.onRestaurantTableAreaTap(tap(0, { area: '厅' }))
  page.onRestaurantTableNumberTap(tap(0, { number: 1 }))
  page.onRestaurantTableAmountInput(input(0, '8'))
  assert.equal(page.data.restaurantCanSubmit, true)
  page.onRestaurantAddTable()
  page.onRestaurantTableAreaTap(tap(1, { area: '卡' }))
  page.onRestaurantTableNumberTap(tap(1, { number: 2 }))
  page.onRestaurantTableAmountInput(input(1, '12'))
  page.onRestaurantTableAmountInput(input(0, '15'))
  page.onRestaurantTableMemoInput(input(0, '首桌备注'))
  assert.equal(page.data.restaurantCanSubmit, true)
  assert.equal(page.data.restaurantTotalAmount, '27.00')
  let sent
  page._createRestaurantOrder = async body => { sent = body; return { id: 12, paying_amount: 27, restaurantLines: [{ request_id: body.requestId }, ...body.additionalLines.map(x => ({ request_id: x.requestId }))] } }
  await page.onRestaurantSubmit()
  assert.equal(sent.tableNo, '厅1')
  assert.equal(sent.amount, 15)
  assert.equal(sent.memo, '首桌备注')
  assert.equal(sent.additionalLines[0].tableNo, '卡2')
  assert.equal(sent.additionalLines[0].amount, 12)
})
