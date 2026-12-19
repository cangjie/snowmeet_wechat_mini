// 租赁退租「储值付租金」支持混合支付（2026-12-19 用户批准方案A）：
//   储值抵扣额 = min(可用储值, 租金合计)，不够的租金继续从押金里扣；服务端 Order/PayWithDeposit 带 amount 参数。
//   应退押金 = 押金 − 租金 + 已用储值支付额：勾选预览时「加回」的是储值实抵的那部分，而不是整笔租金。
// 设计：snowmeet_ai_doc/docs/superpowers/specs/2026-12-19-rental-mixed-deposit-rent-design.md
const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')
const { loadPage, settle } = require('./reception_harness.js')

const FILE = 'pages/admin/rent/rent_order_detail/rent_order_detail.js'

function setup(options = {}) {
  const calls = { pay: [], refund: [], modals: [], toasts: [] }
  global.getApp = () => ({ globalData: { sessionKey: 'sk%20x', staff: { id: 28, title_level: 300 }, uiProfile: {} }, loginPromiseNew: Promise.resolve() })
  global.wx = {
    showModal(o) {
      calls.modals.push(o)
      const res = { confirm: options.confirm !== false }
      if (o.success) o.success(res)
      if (o.complete) o.complete(res)
    },
    showToast(o) { calls.toasts.push(o.title) },
    showLoading() {}, hideLoading() {}
  }
  const fakeData = {
    payWithDepositPromise(...args) {
      calls.pay.push(args)
      return options.payFails ? Promise.reject(options.payFails) : Promise.resolve({ id: 100 })
    },
    refundPromise(orderId, refunds, key) {
      calls.refund.push([orderId, refunds, key])
      return Promise.resolve({})
    },
  }
  const page = loadPage(FILE, fakeData)
  page.getData = cb => { if (cb) cb() }
  page._checkCouponsAfterRefund = () => {}
  return { page, calls }
}
const teardown = () => { delete global.getApp; delete global.wx }

// 一张押金 5000、租金 rent、会员储值 available 的租赁订单；depositPaid = 已经用过的储值支付额
function makeOrder({ rent = 180, available = 100, guaranty = 5000, depositPaid = 0 } = {}) {
  return {
    id: 100, valid: 1, closed: 0, paidAmount: guaranty, totalGuarantyAmount: guaranty, refundAmount: 0,
    depositPaidAmount: depositPaid, retails: [],
    availablePayments: [{ id: 900, status: '支付成功', pay_method: '微信支付', amount: guaranty }],
    member: { id: 5, availableDeposit: available },
    rentals: [{ id: 5, name: '套餐', entertain: false, rentItems: [], details: [], pricePresets: [], guaranty: 0, totalSummary: rent }],
  }
}

// 勾选「储值付租金」后渲染；_allRentalsReturned 在这里强制为 true（用例只关心金额，不关心租赁物是否已归还）
function renderWith(page, order, payWithDeposit) {
  page.data.payWithDeposit = payWithDeposit
  const rendered = page.renderOrder(order)
  rendered._allRentalsReturned = true
  page.data.order = rendered
  return rendered
}

test('预览：储值不够整笔租金 → 储值抵可用储值，其余从押金扣；应退只加回储值抵的部分', () => {
  const { page } = setup()
  try {
    const o = renderWith(page, makeOrder({ rent: 180, available: 100 }), true)
    assert.equal(o._depositUse, 100)
    assert.equal(o._depositFromGuaranty, 80)
    assert.equal(o.totalRentNeedToRefundAmount, 4820)          // 5000 − 180
    assert.equal(o.totalRentUnRefund, 4920)                    // 5000 − 180 + 100，不是旧逻辑的 5000
    assert.match(o._depositHintStr, /储值抵 ¥100\.00/)
    assert.match(o._depositHintStr, /押金补扣 ¥80\.00/)
  } finally { teardown() }
})

test('预览：储值够付整笔租金 → 行为与以前一样，不出现押金补扣', () => {
  const { page } = setup()
  try {
    const o = renderWith(page, makeOrder({ rent: 180, available: 500 }), true)
    assert.equal(o._depositUse, 180)
    assert.equal(o._depositFromGuaranty, 0)
    assert.equal(o.totalRentUnRefund, 5000)
    assert.doesNotMatch(o._depositHintStr, /押金补扣/)
  } finally { teardown() }
})

test('预览：没勾选储值付租金 → 不抵扣，应退就是押金 − 租金', () => {
  const { page } = setup()
  try {
    const o = renderWith(page, makeOrder({ rent: 180, available: 100 }), false)
    assert.equal(o._depositUse, 0)
    assert.equal(o._depositFromGuaranty, 0)
    assert.equal(o.totalRentUnRefund, 4820)
    assert.equal(o._depositHintStr, '')
  } finally { teardown() }
})

test('预览：已经用过储值付租金的订单不再按勾选重复加回', () => {
  const { page } = setup()
  try {
    const o = renderWith(page, makeOrder({ rent: 180, available: 100, depositPaid: 100 }), true)
    assert.equal(o._depositUse, 0)
    assert.equal(o.totalRentNeedToRefundAmount, 4920)          // 5000 − 180 + 已付储值 100
    assert.equal(o.totalRentUnRefund, 4920)
  } finally { teardown() }
})

test('预览：储值金额只取到分，不会比真实余额多出零头（后端拒绝超过 2 位小数的金额）', () => {
  const { page } = setup()
  try {
    assert.equal(renderWith(page, makeOrder({ rent: 180, available: 99.999999 }), true)._depositUse, 99.99)
    assert.equal(renderWith(page, makeOrder({ rent: 180, available: 100.00000001 }), true)._depositUse, 100)
    assert.equal(renderWith(page, makeOrder({ rent: 180, available: 0.29 }), true)._depositUse, 0.29)
  } finally { teardown() }
})

test('确认弹窗：储值不够时写明「储值付租金 ¥X，其余 ¥Y 从押金扣」；够付时不提押金', () => {
  const mixed = setup({ confirm: false })
  try {
    renderWith(mixed.page, makeOrder({ rent: 180, available: 100 }), true)
    mixed.page.onRefund()
    assert.equal(mixed.calls.modals.length, 1)
    assert.match(mixed.calls.modals[0].content, /储值付租金 ¥100\.00/)
    assert.match(mixed.calls.modals[0].content, /其余 ¥80\.00 从押金扣/)
    assert.match(mixed.calls.modals[0].content, /并退押金 ¥4920\.00/)
  } finally { teardown() }
  const full = setup({ confirm: false })
  try {
    renderWith(full.page, makeOrder({ rent: 180, available: 500 }), true)
    full.page.onRefund()
    assert.match(full.calls.modals[0].content, /储值付租金 ¥180\.00/)
    assert.doesNotMatch(full.calls.modals[0].content, /从押金扣/)
  } finally { teardown() }
})

test('确认后：把储值抵扣额作为 amount 交给 payWithDepositPromise，退押金按「加回储值抵的部分」算', async () => {
  const { page, calls } = setup()
  try {
    renderWith(page, makeOrder({ rent: 180, available: 100 }), true)
    page.onRefund()
    await settle()
    assert.deepEqual(calls.pay, [[100, 'sk%20x', 100]])
    assert.equal(calls.refund.length, 1)
    assert.deepEqual(calls.refund[0][1], [{ payment_id: 900, amount: 4920, reason: '租赁退押金' }])
  } finally { teardown() }
})

test('确认后：储值够付整笔租金时也带上 amount（整笔租金），由服务端核对余额', async () => {
  const { page, calls } = setup()
  try {
    renderWith(page, makeOrder({ rent: 180, available: 500 }), true)
    page.onRefund()
    await settle()
    assert.deepEqual(calls.pay, [[100, 'sk%20x', 180]])
    assert.equal(calls.refund[0][1][0].amount, 5000)
  } finally { teardown() }
})

test('租金为 0 时不传 amount（服务端 0 元不写储值支付，传 0 会被当成无效金额）', async () => {
  const { page, calls } = setup()
  try {
    renderWith(page, makeOrder({ rent: 0, available: 100 }), true)
    page._runWriteoffAndRefund(false, true, 0, 0)
    await settle()
    assert.equal(calls.pay.length, 1)
    assert.equal(calls.pay[0][2], undefined)
  } finally { teardown() }
})

test('服务端拒绝（余额已变化等）：把原因完整展示给店员，不再继续退押金', async () => {
  const reason = '储值余额已变化，请刷新后重试（当前可用于抵扣的储值 ¥50.00）'
  const { page, calls } = setup({ payFails: reason })
  try {
    renderWith(page, makeOrder({ rent: 180, available: 100 }), true)
    page.onRefund()
    await settle()
    assert.equal(calls.refund.length, 0, '核销失败后不能退押金')
    const shown = calls.modals.slice(1)
    assert.equal(shown.length, 1)
    assert.equal(shown[0].content, reason)
  } finally { teardown() }
})

test('核销失败但没有文字原因（网络等）：仍然是原来的「核销失败」提示', async () => {
  const { page, calls } = setup({ payFails: { errMsg: 'request:fail' } })
  try {
    renderWith(page, makeOrder({ rent: 180, available: 100 }), true)
    page.onRefund()
    await settle()
    assert.equal(calls.refund.length, 0)
    assert.ok(calls.toasts.includes('核销失败'))
  } finally { teardown() }
})

test('data.payWithDepositPromise：带 amount 时拼 &amount=，不带时和旧版请求完全一样', async () => {
  const urls = []
  const previousApp = global.getApp
  const previousWx = global.wx
  global.getApp = () => ({ globalData: { requestPrefix: 'https://x.example/api/' } })
  global.wx = {
    request(o) { urls.push([o.method, o.url]); o.success({ statusCode: 200, data: { code: 0, message: '', data: { id: 7 } } }) },
    showToast() {}
  }
  const dataPath = require.resolve('../utils/data.js')
  const utilPath = require.resolve('../utils/util.js')
  delete require.cache[dataPath]
  delete require.cache[utilPath]
  try {
    const realData = require('../utils/data.js')
    await realData.payWithDepositPromise(7, 'SK')
    await realData.payWithDepositPromise(7, 'SK', 100)
    await realData.payWithDepositPromise(7, 'SK', 99.99)
    await realData.payWithDepositPromise(7, 'SK', 0)
    await realData.payWithDepositPromise(7, 'SK', NaN)
  } finally {
    delete require.cache[dataPath]
    delete require.cache[utilPath]
    global.getApp = previousApp
    global.wx = previousWx
  }
  assert.deepEqual(urls.map(u => u[1]), [
    'https://x.example/api/Order/PayWithDeposit/7?sessionKey=SK',
    'https://x.example/api/Order/PayWithDeposit/7?sessionKey=SK&amount=100',
    'https://x.example/api/Order/PayWithDeposit/7?sessionKey=SK&amount=99.99',
    'https://x.example/api/Order/PayWithDeposit/7?sessionKey=SK',
    'https://x.example/api/Order/PayWithDeposit/7?sessionKey=SK',
  ])
})

test('订单详情页：「储值抵…押金补扣…」提示行只在勾选且有抵扣时显示', () => {
  const fs = require('node:fs')
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/admin/rent/rent_order_detail/rent_order_detail.wxml'), 'utf8')
  assert.match(wxml, /order\._depositHintStr/)
})
