const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage } = require('./reception_harness.js')

function setup(t, data) {
  const toasts = [], navigations = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = { showToast: x => toasts.push(x.title), navigateTo: x => navigations.push(x.url), showModal: x => x.success({ confirm: true }) }
  t.after(() => { delete global.wx; delete global.getApp })
  return { data, toasts, navigations }
}

function setRefundInput(page, value, index = 0) {
  if (page.data.refundPopup.multi) page.onRefundItemInput({ currentTarget: { dataset: { index } }, detail: { value } })
  else page.onRefundAmount({ detail: { value } })
}

function order() {
  return { id: 55, type: '餐饮', code: 'QJ_CY_261129_00001', is_test: 1, restaurantInfo: { table_no: '卡2' }, paidAmount: 100, refundAmount: 20, surplusAmount: 80,
    availablePayments: [
      { id: 1, status: '支付成功', paid_date: '2026-11-27T15:01:00', pay_method: '微信支付', unRefundedAmount: 30 },
      { id: 2, status: '支付成功', paid_date: '2026-11-28T19:32:00', pay_method: '支付宝', unRefundedAmount: 50 },
      { id: 3, status: '待支付', paid_date: '2026-11-29T21:00:00', pay_method: '微信支付', unRefundedAmount: 0 }
    ] }
}

test('餐饮详情按订单、支付、明细排列，订单信息精简并保留备注编辑', () => {
  const markup = fs.readFileSync(path.join(__dirname, '../pages/restaurant/order_detail/index.wxml'), 'utf8')
  const info = markup.indexOf('订单信息')
  const payment = markup.indexOf('支付信息')
  const lines = markup.indexOf('餐饮明细')
  assert.ok(info < payment && payment < lines)
  const orderSection = markup.slice(info, payment)
  assert.match(orderSection, /订单号/)
  assert.match(orderSection, /class="payment-date-time"[\s\S]*支付日期[\s\S]*支付时间/)
  assert.doesNotMatch(orderSection, /订单类型|支付金额|退款金额|结余金额|备注/)
  assert.match(markup, /bindtap="onStartMemoEdit"/)
  assert.match(markup, /bindtap="onToggleMemoHistory"/)
})

test('餐饮明细可进入修改页；未支付明细经确认后删除并刷新', async t => {
  const env = setup(t)
  let lines = [{ id: 1, table_no: '厅1', amount: 10, discount_amount: 0, can_delete: false },
    { id: 2, table_no: '厅2', amount: 20, discount_amount: 0, can_delete: true }]
  let deleted
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => order(),
    getRestaurantLinesPromise: async () => lines,
    deleteRestaurantLinePromise: async (...args) => { deleted = args; lines = lines.slice(0, 1) }
  })
  await page.onLoad({ id: '55' })
  page.onEditLine({ currentTarget: { dataset: { id: 2 } } })
  assert.equal(env.navigations[0], '/pages/admin/reception/recept_new?editOrderId=55&editLineId=2')
  await page.onDeleteLine({ currentTarget: { dataset: { id: 1 } } })
  assert.equal(deleted, undefined)
  await page.onDeleteLine({ currentTarget: { dataset: { id: 2 } } })
  assert.deepEqual(deleted, [55, 2, 'sk', { tableNo: '厅2', amount: 20, discount: 0, entertain: false, checkoutTime: null, memo: '' }])
  assert.equal(page.data.restaurantLines.length, 1)
})

test('按各餐饮子单应收与整单实际收款比较并提示差额', async t => {
  setup(t)
  const current = order()
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current,
    getRestaurantLinesPromise: async () => [
      { id: 1, amount: 100, discount_amount: 10, entertain: false, payment_state: '已支付', can_delete: false },
      { id: 2, amount: 30, discount_amount: 0, entertain: false, payment_state: '未支付', can_delete: true },
      { id: 3, amount: 20, discount_amount: 0, entertain: true, payment_state: '无需支付', can_delete: true }
    ]
  })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.lineSummary.dueStr, '¥120.00')
  assert.equal(page.data.lineSummary.receivedStr, '¥80.00')
  assert.match(page.data.lineSummary.notice, /还需收取.*40\.00/)
  current.paidAmount = 150; current.refundAmount = 20; current.surplusAmount = 130
  await page.loadOrder()
  assert.match(page.data.lineSummary.notice, /多收.*10\.00/)
  current.paidAmount = 140; current.refundAmount = 20; current.surplusAmount = 120
  await page.loadOrder()
  assert.equal(page.data.lineSummary.notice, '')
})

test('退款结果未确认时餐饮汇总不显示确定的差额', async t => {
  setup(t)
  const current = order()
  current.availablePayments[0].refunds = [{ state: 0, amount: 10, refund_id: 'pending' }]
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current,
    getRestaurantLinesPromise: async () => [{ id: 1, amount: 100, discount_amount: 0, entertain: false, payment_state: '已支付', can_delete: false }]
  })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.lineSummary.receivedStr, '待确认')
  assert.match(page.data.lineSummary.notice, /退款.*未确认/)
})

test('子单全部减免而整单仍有收款时提示多收', async t => {
  setup(t)
  const current = order()
  current.paidAmount = 0.03; current.refundAmount = 0.02; current.surplusAmount = 0.01
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current,
    getRestaurantLinesPromise: async () => [
      { id: 1, amount: 0.01, discount_amount: 0.01, entertain: false, payment_state: '已支付', can_delete: false },
      { id: 2, amount: 0.02, discount_amount: 0.02, entertain: false, payment_state: '已支付', can_delete: false }
    ]
  })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.lineSummary.dueStr, '¥0.00')
  assert.equal(page.data.lineSummary.receivedStr, '¥0.01')
  assert.match(page.data.lineSummary.notice, /多收.*0\.01/)
})

test('餐饮明细按已支付、未支付和无需支付分组，部分支付显示已分配金额', async t => {
  setup(t)
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => order(),
    getRestaurantLinesPromise: async () => [
      { id: 1, amount: 100, discount_amount: 0, payment_state: '已支付', allocated_paid: 100, can_delete: false },
      { id: 2, amount: 100, discount_amount: 0, payment_state: '部分支付', allocated_paid: 40, can_delete: false },
      { id: 3, amount: 20, discount_amount: 0, payment_state: '未支付', allocated_paid: 0, can_delete: true },
      { id: 4, amount: 10, discount_amount: 0, payment_state: '无需支付', allocated_paid: 0, can_delete: true }
    ]
  })
  await page.onLoad({ id: '55' })
  assert.deepEqual(page.data.lineGroups.map(group => [group.title, group.lines.map(line => line.id)]), [
    ['已支付（含部分支付）', [1, 2]], ['未支付', [3]], ['无需支付', [4]]
  ])
  assert.equal(page.data.lineGroups[0].lines[1].allocatedPaidStr, '¥40.00')
})

test('未支付明细右划显示删除，竖向滑动及已支付明细不会打开', async t => {
  setup(t)
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => order(),
    getRestaurantLinesPromise: async () => [
      { id: 1, amount: 10, discount_amount: 0, payment_state: '已支付', allocated_paid: 10, can_delete: false },
      { id: 2, amount: 20, discount_amount: 0, payment_state: '未支付', allocated_paid: 0, can_delete: true }
    ]
  })
  await page.onLoad({ id: '55' })
  const event = (id, x, y) => ({ currentTarget: { dataset: { id } }, touches: [{ clientX: x, clientY: y }] })
  page.onLineTouchStart(event(2, 20, 100))
  page.onLineTouchMove(event(2, 80, 102))
  page.onLineTouchEnd(event(2, 80, 102))
  assert.equal(page.data.swipeLineId, 2)
  assert.equal(page.data.swipeOffset, 72)
  page.onLineTouchStart(event(2, 40, 100))
  page.onLineTouchMove(event(2, 20, 102))
  page.onLineTouchEnd(event(2, 20, 102))
  assert.equal(page.data.swipeOffset, 0)
  page.onLineTouchStart(event(2, 20, 100))
  page.onLineTouchMove(event(2, 23, 160))
  page.onLineTouchEnd(event(2, 23, 160))
  assert.equal(page.data.swipeOffset, 0)
  page.onLineTouchStart(event(1, 20, 100))
  page.onLineTouchMove(event(1, 100, 102))
  page.onLineTouchEnd(event(1, 100, 102))
  assert.equal(page.data.swipeOffset, 0)
})

test('退款保留在整单记录，子单仍按付款状态分组', async t => {
  setup(t)
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => order(),
    getRestaurantLinesPromise: async () => [
      { id: 1, amount: 0.01, discount_amount: 0, payment_state: '已支付', allocated_paid: 0.01, can_delete: false },
      { id: 2, amount: 0.02, discount_amount: 0, payment_state: '未支付', allocated_paid: 0, can_delete: true }
    ]
  })
  await page.onLoad({ id: '55' })
  assert.deepEqual(page.data.lineGroups.map(group => [group.title, group.lines.length]), [['已支付', 1], ['未支付', 1]])
  assert.equal(page.data.lineGroups[0].lines[0].can_delete, false)
})

test('餐饮列表显示后端返回的全结果集汇总，缺失时不冒充零', async t => {
  setup(t)
  let result = { items: [order()], total: 2, restaurantTotalAmount: 150, restaurantDiscountAmount: 10,
    restaurantEntertainAmount: 40, restaurantEarnAmount: 70, restaurantPaidAmount: 100, restaurantRefundAmount: 30, restaurantBalanceAmount: 70 }
  const page = loadPage('pages/restaurant/order_list/index.js', { getRentOrdersByStaffPagedPromise: async () => result })
  page.onLoad()
  await page.query()
  assert.deepEqual(page.data.summary, { charge: '¥150.00', discount: '¥10.00', entertain: '¥40.00', earned: '¥100.00', refunded: '¥30.00', balance: '¥70.00' })
  result = { items: [order()], total: 2 }
  await page.query()
  assert.equal(page.data.summary.charge, '暂不可用')
})

test('退款记录显示备注，并区分有退款的订单', async t => {
  setup(t)
  const current = order()
  current.availablePayments[0].refunds = [{ id: 8, amount: 20, state: 1, reason: '菜品问题' }]
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.refundRecords[0].reason, '菜品问题')
  assert.equal(page.data.order.hasRefund, true)
  assert.equal(page.data.order.refundRecords[0].pay_method, '微信支付')
})

test('养护、租赁和餐饮使用同一个支付明细组件', () => {
  const root = path.join(__dirname, '..')
  for (const dir of ['pages/admin/care/care_order_detail/care_order_detail', 'pages/admin/rent/rent_order_detail/rent_order_detail', 'pages/restaurant/order_detail/index']) {
    const config = JSON.parse(fs.readFileSync(path.join(root, dir + '.json'), 'utf8'))
    const markup = fs.readFileSync(path.join(root, dir + '.wxml'), 'utf8')
    assert.equal(config.usingComponents['payment-records'], '/components/payment-records/index')
    assert.match(markup, /<payment-records\b/)
  }
})

test('餐饮支付信息可折叠且代付手机号完整显示', async t => {
  setup(t)
  const current = order()
  current.availablePayments[0].is_proxy_pay = true
  current.availablePayments[0].cell = '13800138000'
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.paymentExpanded, false)
  assert.equal(page.data.order.paymentRecords[0]._proxyCellMasked, '13800138000')
  page.onTogglePayment()
  assert.equal(page.data.paymentExpanded, true)
})

test('明细金额低于实际收款时提示多收，多笔退款由店员分配', async t => {
  setup(t)
  const current = order()
  current.totalCharge = 60
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.excessAmount, 20)
  assert.equal(page.data.order.excessAmountStr, '¥20.00')
  page.onOpenRefund()
  assert.equal(page.data.refundPopup.suggestedStr, '¥20.00')
  assert.deepEqual(page.data.refundPopup.items.map(x => x.input), ['', ''])
})

test('餐饮详情展示每笔支付方式、时间和金额', async t => {
  setup(t)
  const current = order(); current.availablePayments[0].amount = 30
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.paymentRecords.length, 2)
  assert.equal(page.data.order.paymentRecords[0].method, '微信支付')
  assert.equal(page.data.order.paymentRecords[0].dateStr, '2026-11-27')
  assert.equal(page.data.order.paymentRecords[0].timeStr, '15:01:00')
  assert.equal(page.data.order.paymentRecords[0].amountStr, '¥30.00')
})

test('订单详情展示餐饮明细并允许追加和继续收款', async t => {
  const env = setup(t)
  const current = order(); current.paying_amount = 15
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current,
    getRestaurantLinesPromise: async () => [
      { id: 1, table_no: '厅1', amount: 100, discount_amount: 0, entertain: false },
      { id: 2, table_no: '卡2', amount: 20, discount_amount: 5, entertain: true }
    ]
  })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.restaurantLines.length, 2)
  assert.equal(page.data.restaurantLines[1].table_no, '卡2')
  assert.equal(page.data.restaurantLines[1].amountStr, '¥20.00')
  assert.equal(page.data.restaurantLines[1].discountStr, '¥5.00')
  assert.equal(page.data.order.remainingPayStr, '¥15.00')
  page.onAppend()
  page.onGoPay()
  assert.deepEqual(env.navigations, ['/pages/admin/reception/recept_new?appendOrderId=55', '/pages/payment/settle/index?orderId=55'])
})

test('取消未完成收款只传当前付款记录并刷新订单', async t => {
  setup(t)
  const current = order(); current.payments = [{ id: 8, valid: 1, status: '待支付' }]
  let args
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current,
    cancelPayingPromise: async (...a) => { args = a; current.payments = [] }
  })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.pendingPaymentId, 8)
  await page.onCancelPendingPayment()
  assert.deepEqual(args, [55, 'sk', 8])
  assert.equal(page.data.order.pendingPaymentId, null)
})

test('备注可以修改并查看修改历史', async t => {
  setup(t)
  const current = order(); current.memo = '原备注'
  let request
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current,
    updateRestaurantMemoPromise: async (...args) => { request = args; return { memo: '新备注' } },
    getRestaurantMemoHistoryPromise: async () => [{ id: 1, previous: '原备注', current: '新备注', staffName: '小王', time: '2026-11-29T12:00:00' }]
  })
  await page.onLoad({ id: '55' })
  page.onStartMemoEdit()
  page.onMemoInput({ detail: { value: '新备注' } })
  await page.onSaveMemo()
  assert.deepEqual(request, [55, '新备注', '原备注', 'sk'])
  assert.equal(page.data.order.memo, '新备注')
  await page.onToggleMemoHistory()
  assert.equal(page.data.memoHistory[0].previous, '原备注')
  assert.equal(page.data.memoHistory[0].current, '新备注')
  assert.equal(page.data.memoHistory[0].staffName, '小王')
})

test('备注保存失败时保留输入和原备注', async t => {
  const env = setup(t)
  const current = order(); current.memo = '原备注'
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current,
    updateRestaurantMemoPromise: async () => { throw '备注已被修改，请刷新订单后重试' }
  })
  await page.onLoad({ id: '55' })
  page.onStartMemoEdit()
  page.onMemoInput({ detail: { value: '我的修改' } })
  await page.onSaveMemo()
  assert.equal(page.data.order.memo, '原备注')
  assert.equal(page.data.memoDraft, '我的修改')
  assert.equal(page.data.memoEditing, true)
  assert.ok(env.toasts.includes('备注已被修改，请刷新订单后重试'))
})

test('餐饮列表可筛选招待、非招待和全部', async t => {
  setup(t)
  const calls = []
  const page = loadPage('pages/restaurant/order_list/index.js', { getRentOrdersByStaffPagedPromise: async (...args) => { calls.push(args); return { items: [], total: 0 } } })
  page.onLoad()
  for (const [value, expected] of [['true', true], ['false', false], ['all', null]]) {
    page.onEntertainChange({ detail: { value } })
    await page.query()
    assert.equal(calls.at(-1)[9], expected)
  }
})

test('餐饮列表显示最近一次成功支付时间和收退款金额', async t => {
  let args
  const env = setup(t)
  const page = loadPage('pages/restaurant/order_list/index.js', { getRentOrdersByStaffPagedPromise: async (...a) => { args = a; return { items: [order()], total: 1 } } })
  page.onLoad({})
  await page.onShow()
  assert.equal(args[4], '餐饮')
  assert.equal(args[1], '多呆一会儿吧')
  assert.equal(page.data.orders[0].tableNoStr, '卡2')
  assert.equal(page.data.orders[0].paidDateStr, '2026-11-28')
  assert.equal(page.data.orders[0].paidTimeStr, '19:32:00')
  assert.equal(page.data.orders[0].paidAmountStr, '¥100.00')
  assert.equal(page.data.orders[0].refundAmountStr, '¥20.00')
  assert.equal(page.data.orders[0].surplusAmountStr, '¥80.00')
  page.gotoDetail({ currentTarget: { dataset: { id: 55 } } })
  assert.deepEqual(env.navigations, ['/pages/restaurant/order_detail/index?id=55'])
})

test('无成功支付时间不以开单或待支付时间代替', t => {
  setup(t)
  const page = loadPage('pages/restaurant/order_list/index.js', {})
  page.renderOrders([{ id: 1, biz_date: '2026-11-29T10:00:00', paidAmount: 0, refundAmount: 0, availablePayments: [{ status: '待支付', paid_date: '2026-11-29T10:00:00' }] }], 1, 1, 50)
  assert.equal(page.data.orders[0].paidDateStr, '--')
  assert.equal(page.data.orders[0].paidTimeStr, '--')
  assert.equal(page.data.orders[0].tableNoStr, '--')
})

test('招待订单无付款时显示结账时间，有付款时仍显示最近一次成功支付时间', t => {
  setup(t)
  const page = loadPage('pages/restaurant/order_list/index.js', {})
  const entertained = { id: 1, haveEntertain: true, dealed: 1, create_date: '2026-11-29T10:00:00',
    restaurantInfo: { table_no: '厅2', checkout_time: '2026-11-28T19:32:00' }, availablePayments: [] }
  page.renderOrders([entertained], 1, 1, 50)
  assert.equal(page.data.orders[0].paidDateStr, '2026-11-28')
  assert.equal(page.data.orders[0].paidTimeStr, '19:32:00')
  page.renderOrders([{ ...entertained, restaurantInfo: {}, availablePayments: [] }], 1, 1, 50)
  assert.equal(page.data.orders[0].paidDateStr, '2026-11-29')
  assert.equal(page.data.orders[0].paidTimeStr, '10:00:00')
  page.renderOrders([{ ...entertained, availablePayments: [{ status: '支付成功', paid_date: '2026-11-29T12:00:00' }] }], 1, 1, 50)
  assert.equal(page.data.orders[0].paidTimeStr, '12:00:00')
})

test('餐饮详情按指定支付退款并防止重复点击', async t => {
  const calls = []
  let resolveRefund
  setup(t)
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => order(),
    refundPromise: (id, rows) => { calls.push({ id, rows }); return new Promise(resolve => { resolveRefund = resolve }) }
  })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.paidDateStr, '2026-11-28')
  assert.equal(page.data.order.surplusAmountStr, '¥80.00')
  page.onOpenRefund()
  setRefundInput(page, '30', 0)
  setRefundInput(page, '15', 1)
  page.onRefundReason({ detail: { value: '顾客退款' } })
  const pending = page.onConfirmRefund()
  await page.onConfirmRefund()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0], { id: 55, rows: [
    { id: 0, payment_id: 1, amount: 30, reason: '顾客退款' },
    { id: 0, payment_id: 2, amount: 15, reason: '顾客退款' }
  ] })
  resolveRefund(order())
  await pending
})

test('超额、非法金额、缺少备注不发起退款', async t => {
  const env = setup(t)
  let calls = 0
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => order(), refundPromise: async () => { calls++ } })
  await page.onLoad({ id: '55' })
  page.onOpenRefund()
  for (const value of ['81', '-1', '1.234', 'Infinity']) {
    setRefundInput(page, value)
    page.onRefundReason({ detail: { value: '退款' } })
    await page.onConfirmRefund()
  }
  setRefundInput(page, '1')
  page.onRefundReason({ detail: { value: '' } })
  await page.onConfirmRefund()
  assert.equal(calls, 0)
  assert.ok(env.toasts.length >= 5)
})

test('退款网络异常时提示结果未确认并刷新订单', async t => {
  const env = setup(t)
  let loads = 0
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => { loads++; return order() },
    refundPromise: async () => { throw { errMsg: 'request:fail timeout' } }
  })
  await page.onLoad({ id: '55' })
  page.onOpenRefund()
  setRefundInput(page, '10')
  page.onRefundReason({ detail: { value: '退款' } })
  await page.onConfirmRefund()
  assert.ok(env.toasts.includes('退款结果未确认，请核查'))
  assert.equal(loads, 2)
  assert.equal(page.data.refundPopup.show, false)
})

test('处理中退款标明状态，不冒充退款成功', async t => {
  setup(t)
  const data = order()
  data.availablePayments[0].refunds = [{ id: 8, amount: 20, state: 0, refund_id: 'channel-8' }]
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => data })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.refundHasPending, true)
  assert.equal(page.data.order.refundRecords[0].statusText, '处理中')
  assert.equal(page.data.order.refundRecords[0].amountStr, '¥20.00')
})

test('不支持的支付方式不能按线下退款登记', async t => {
  const env = setup(t)
  const current = order()
  current.availablePayments = [{ id: 1, status: '支付成功', pay_method: '储值支付', unRefundedAmount: 80 }]
  let calls = 0
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current, refundPromise: async () => { calls++ } })
  await page.onLoad({ id: '55' })
  page.onOpenRefund()
  assert.equal(page.data.refundPopup.show, false)
  assert.equal(calls, 0)
  assert.ok(env.toasts.includes('无可退款支付记录'))
})

test('取消退款确认不会调用退款接口', async t => {
  setup(t)
  global.wx.showModal = options => options.success({ confirm: false, cancel: true })
  let calls = 0
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => order(), refundPromise: async () => { calls++ } })
  await page.onLoad({ id: '55' })
  page.onOpenRefund()
  setRefundInput(page, '10')
  page.onRefundReason({ detail: { value: '退款' } })
  await page.onConfirmRefund()
  assert.equal(calls, 0)
  assert.equal(page.data.refundPopup.refunding, false)
})

test('旧接口没有结余字段时按支付减退款计算', async t => {
  setup(t)
  const current = order()
  delete current.surplusAmount
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current })
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.surplusAmountStr, '¥80.00')
  page.onOpenRefund()
  assert.equal(page.data.refundPopup.show, true)
})

test('页面注册、工作台入口和收款后详情跳转可用', () => {
  const root = path.join(__dirname, '..')
  const app = JSON.parse(fs.readFileSync(path.join(root, 'app.json'), 'utf8'))
  const pkg = app.subPackages.find(p => p.root === 'pages/restaurant')
  assert.ok(pkg && pkg.pages.includes('order_list/index') && pkg.pages.includes('order_detail/index'))
  assert.match(fs.readFileSync(path.join(root, 'pages/admin/admin.wxml'), 'utf8'), /restaurant_order_list/)
  assert.match(fs.readFileSync(path.join(root, 'pages/admin/admin.js'), 'utf8'), /pages\/restaurant\/order_list\/index/)
  assert.match(fs.readFileSync(path.join(root, 'pages/payment/settle/index.js'), 'utf8'), /pages\/restaurant\/order_detail\/index/)
})

test('多笔支付由店员指定退款记录和金额，不自动分摊', async t => {
  setup(t)
  let submitted
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => order(),
    refundPromise: async (id, rows) => { submitted = { id, rows } }
  })
  await page.onLoad({ id: '55' })
  page.onOpenRefund()
  assert.equal(page.data.refundPopup.items.length, 2)
  assert.deepEqual(page.data.refundPopup.items.map(x => x.input), ['', ''])
  page.onRefundItemInput({ currentTarget: { dataset: { index: 1 } }, detail: { value: '12.50' } })
  page.onRefundReason({ detail: { value: '退款原因' } })
  await page.onConfirmRefund()
  assert.deepEqual(submitted, { id: 55, rows: [{ id: 0, payment_id: 2, amount: 12.5, reason: '退款原因' }] })
})

test('逐笔退款允许从多笔支付分别退款且拒绝超过单笔余额', async t => {
  const env = setup(t)
  let calls = 0, rows
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => order(), refundPromise: async (id, value) => { calls++; rows = value }
  })
  await page.onLoad({ id: '55' })
  page.onOpenRefund()
  page.onRefundReason({ detail: { value: '退款原因' } })
  page.onRefundItemInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '30.01' } })
  await page.onConfirmRefund()
  assert.equal(calls, 0)
  assert.ok(env.toasts.some(x => x.includes('可退')))
  page.onRefundItemInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '5' } })
  page.onRefundItemInput({ currentTarget: { dataset: { index: 1 } }, detail: { value: '10' } })
  await page.onConfirmRefund()
  assert.deepEqual(rows.map(x => [x.payment_id, x.amount]), [[1, 5], [2, 10]])
})

test('单笔支付保留金额输入和多收差额预填', async t => {
  setup(t)
  const current = order(); current.availablePayments = [current.availablePayments[1]]; current.totalCharge = 60
  let submitted
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current, refundPromise: async (id, rows) => { submitted = rows }
  })
  await page.onLoad({ id: '55' }); page.onOpenRefund()
  assert.equal(page.data.refundPopup.multi, false)
  assert.equal(page.data.refundPopup.amount, '20.00')
  page.onRefundReason({ detail: { value: '退款' } }); await page.onConfirmRefund()
  assert.equal(submitted[0].payment_id, 2)
  assert.equal(submitted[0].amount, 20)
})

test('同一支付方式按记录区分，退完和不支持退款的记录不可选择', async t => {
  setup(t)
  const current = order()
  current.availablePayments = [
    { id: 101, status: '支付成功', pay_method: '微信支付', paid_date: '2026-11-27T15:01:00', amount: 30, unRefundedAmount: 0 },
    { id: 102, status: '支付成功', pay_method: '微信支付', paid_date: '2026-11-27T15:02:00', amount: 50, unRefundedAmount: 20 },
    { id: 103, status: '支付成功', pay_method: '储值支付', amount: 30, unRefundedAmount: 30 }
  ]
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current })
  await page.onLoad({ id: '55' }); page.onOpenRefund()
  assert.deepEqual(page.data.refundPopup.items.map(x => [x.paymentId, x.available, x.remainCents]), [[101, false, 0], [102, true, 2000], [103, false, 3000]])
  page.onRefundItemInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '1' } })
  page.onRefundItemInput({ currentTarget: { dataset: { index: 2 } }, detail: { value: '1' } })
  assert.equal(page.data.refundPopup.items[0].input, '')
  assert.equal(page.data.refundPopup.items[2].input, '')
  assert.notEqual(page.data.refundPopup.items[0].timeStr, page.data.refundPopup.items[1].timeStr)
})

test('逐笔退款拒绝非法金额、空分配以及超过订单结余', async t => {
  const env = setup(t)
  const current = order(); current.surplusAmount = 10
  let calls = 0
  const page = loadPage('pages/restaurant/order_detail/index.js', { getOrderByStaffPromise: async () => current, refundPromise: async () => { calls++ } })
  await page.onLoad({ id: '55' }); page.onOpenRefund()
  page.onRefundReason({ detail: { value: '退款' } })
  for (const value of ['', '0', '-1', '1.234', 'Infinity', '11']) {
    setRefundInput(page, value, 0)
    await page.onConfirmRefund()
  }
  assert.equal(calls, 0)
  assert.ok(env.toasts.some(x => x.includes('超过可退余额')))
})

test('逐笔退款包含线下支付时要求先线下退款', async t => {
  setup(t)
  const current = order(); current.availablePayments[1].pay_method = '现金'
  let message, rows
  global.wx.showModal = options => { message = options.content; options.success({ confirm: true }) }
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => current, refundPromise: async (id, value) => { rows = value }
  })
  await page.onLoad({ id: '55' }); page.onOpenRefund()
  setRefundInput(page, '5', 1); page.onRefundReason({ detail: { value: '退款' } }); await page.onConfirmRefund()
  assert.match(message, /先完成线下退款/)
  assert.equal(rows[0].payment_id, 2)
})

// 详情页改优惠：后端用一个小账本模拟，存什么下次就读到什么
function discountPage(t, extra = {}) {
  const env = setup(t)
  const state = { discounts: [], saved: [], onAccount: [], fail: null, order: {} }
  const total = () => state.discounts.reduce((s, d) => s + d.amount, 0)
  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => ({ id: 55, type: '餐饮', paidAmount: 0, refundAmount: 0, closed: 0, availablePayments: [], discounts: state.discounts, ...state.order }),
    getRestaurantLinesPromise: async () => [{ id: 7, is_original: true, table_no: '厅1', amount: Math.round((113.5 - total()) * 100) / 100, discount_amount: 0, payment_state: '未支付', ...extra.line }],
    getRestaurantMeituanOrdersPromise: async () => [{ orderNo: 'M1', restaurantOrderId: 7, status: 200, receivable: 113.5, amount: 113.5,
      dishes: [{ name: '长寿面', count: 1, totalPrice: 8 }, { name: '长寿面', count: 1, totalPrice: 8 }, { name: '退菜', totalPrice: 5, isReturned: true }, ...(extra.dishes || [])] }],
    setRestaurantDiscountsPromise: async (orderId, lineId, expected, discounts) => {
      if (state.fail) throw state.fail
      state.saved.push({ orderId, lineId, expected, discounts })
      state.discounts = discounts.map((d, i) => ({ id: i + 1, valid: 1, sub_biz_type: 'mini_selfpay', biz_type: d.type, amount: d.amount, memo: d.reason }))
    },
    markRestaurantOrderOnAccountPromise: async (...args) => { state.onAccount.push(args); state.order = { pay_option: '挂账' } }
  })
  return { env, page, state }
}
const ds = dataset => ({ currentTarget: { dataset } })

test('详情页：赠菜、打折、抹零逐项保存，可单独撤销，同名菜各算各的', async t => {
  const { page, state } = discountPage(t)
  await page.onLoad({ id: '55' })
  assert.equal(page.data.discountLineId, 7)
  assert.equal(page.data.originalBill, '113.5')
  await page.toggleDishGift(ds({ orderNo: 'M1', idx: 0, name: '长寿面', price: 8 }))
  assert.deepEqual(state.saved[0], { orderId: 55, lineId: 7, expected: 113.5, discounts: [{ type: '餐饮赠菜', amount: 8, reason: '长寿面' }] })
  assert.deepEqual(page.data.giftedDishKeys, { 'M1:0': true })
  assert.equal(page.data.bill, '105.5')
  await page.toggleDishGift(ds({ orderNo: 'M1', idx: 1, name: '长寿面', price: 8 }))
  assert.deepEqual(page.data.giftedDishKeys, { 'M1:0': true, 'M1:1': true })
  await page.applyQuickRate(ds({ rate: 8 }))
  assert.equal(state.saved.at(-1).expected, 97.5)
  assert.equal(page.data.bill, '78')
  await page.applyQuickRate(ds({ rate: 9 }))
  assert.equal(page.data.discounts.filter(d => d._key === 'rate').length, 1)
  assert.equal(page.data.bill, '87.75')
  page.orderToolTap(ds({ tool: 'oddment' }))
  assert.deepEqual(page.data.oddmentHints[0], { label: '抹角分', amount: 0.75 })
  await page.applyQuickOddment(ds(page.data.oddmentHints[0]))
  assert.equal(page.data.bill, '87')
  assert.equal(page.data.originalBill, '113.5')
  await page.removeDiscount(ds({ index: page.data.discounts.findIndex(d => d._key === 'rate') }))
  assert.equal(page.data.bill, '96.75')
})

test('详情页：减免、招待、整单招待和挂账', async t => {
  const { env, page, state } = discountPage(t)
  await page.onLoad({ id: '55' })
  page.toolAmountInput({ detail: { value: '0' } })
  await page.confirmManualDiscount()
  page.toolAmountInput({ detail: { value: '200' } })
  await page.confirmManualDiscount()
  assert.equal(state.saved.length, 0)
  assert.ok(env.toasts.includes('优惠合计不能超过账单金额'))
  page.toolAmountInput({ detail: { value: '3.5' } }); page.toolReasonInput({ detail: { value: '上菜慢' } })
  await page.confirmManualDiscount()
  assert.deepEqual(state.saved[0].discounts, [{ type: '餐饮减免', amount: 3.5, reason: '上菜慢' }])
  await page.confirmFullEntertain()
  assert.equal(page.data.bill, '0')
  assert.equal(page.data.discountLineId, 7)
  page.onAccountNameInput({ detail: { value: ' 张三 ' } })
  await page.confirmMarkOnAccount()
  assert.deepEqual(state.onAccount, [[55, '张三', '', 'sk']])
  assert.equal(page.data.discountLineId, 0)
})

test('详情页：保存失败提示原因并恢复成服务器上的优惠', async t => {
  const { env, page, state } = discountPage(t)
  await page.onLoad({ id: '55' })
  state.fail = '订单金额已变化，请刷新后重试'
  await page.applyQuickRate(ds({ rate: 8 }))
  assert.ok(env.toasts.includes(state.fail))
  assert.equal(page.data.discounts.length, 0)
  assert.equal(page.data.discountBusy, false)
})

test('详情页：已收款、挂账、已招待的订单不显示优惠操作', async t => {
  for (const [order, line] of [[{ pay_option: '挂账' }], [{ closed: 1 }], [{}, { entertain: true }]]) {
    const { page, state } = discountPage(t, { line })
    state.order = order
    await page.onLoad({ id: '55' })
    assert.equal(page.data.discountLineId, 0)
  }
})

test('详情页：打折跳过不打折分类的菜', async t => {
  const { page } = discountPage(t, { dishes: [{ name: '朝日听', totalPrice: 13.5, categoryName: '酒水', noRateDiscount: true }] })
  await page.onLoad({ id: '55' })
  await page.applyQuickRate(ds({ rate: 8 }))
  assert.equal(page.data.discountTotalStr, '20')
  assert.equal(page.data.bill, '93.5')
})

test('详情页：美团账单默认展开，可收起，改优惠后保持收起', async t => {
  const { page } = discountPage(t)
  await page.onLoad({ id: '55' })
  assert.ok(!page.data.meituanCollapsed.M1)
  page.toggleMeituan(ds({ orderNo: 'M1' }))
  await page.applyQuickRate(ds({ rate: 8 }))
  assert.equal(page.data.meituanCollapsed.M1, true)
  page.toggleMeituan(ds({ orderNo: 'M1' }))
  assert.equal(page.data.meituanCollapsed.M1, false)
})

test('详情页：预付的单显示余额并能继续改优惠；美团结账后显示应退', async t => {
  const { page, state } = discountPage(t)
  state.order = { paidAmount: 500, surplusAmount: 500, totalCharge: 113.5 }
  await page.onLoad({ id: '55' })
  assert.equal(page.data.order.excessText, '预付余额 ¥386.50，加菜会从这里扣')
  assert.equal(page.data.lineSummary.notice, page.data.order.excessText)
  assert.equal(page.data.discountLineId, 7)
  const { excessText } = require('../pages/restaurant/order_detail/discounts.js')
  const show = n => '¥' + n
  assert.equal(excessText(62, [{ isUnpaid: false }], show), '应退 ¥62，请点击退款')
  assert.equal(excessText(62, [], show), '多收 ¥62，可点击退款')
  assert.equal(excessText(0, [], show), '')
})

test('详情页：订单金额和美团对不上才标差额，小程序优惠不算', async t => {
  for (const [amount, discounts, hasDiff, diff] of [[113.5, [], false, ''], [100, [], true, '-¥13.50'], [120, [], true, '+¥6.50'],
    [90.8, [{ id: 1, valid: 1, sub_biz_type: 'mini_selfpay', biz_type: '餐饮减免', amount: 22.7, memo: '8折' }], false, '']]) {
    const { page, state } = discountPage(t, { line: { amount } })
    state.discounts = discounts
    await page.onLoad({ id: '55' })
    assert.equal(page.data.meituanByLine[7][0].hasDiff, hasDiff)
    assert.equal(page.data.meituanByLine[7][0].diffStr, diff)
  }
})
