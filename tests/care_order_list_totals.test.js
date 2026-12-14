const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle } = require('./reception_harness.js')

const careItem = (id, charge, discount) => ({ id, equipment: '双板', displayCharge: charge, displayDiscount: discount, tasks: [] })
const orderItem = (id, cares, earn, cardAmount, orderStatus = '支付成功') => ({
  id, biz_date: '2026-11-28', orderStatus,
  careProperties: { orderStatus: '正常订单' },
  availablePayments: [], cares, totalEarnAmount: earn,
  careCardAmount: cardAmount
})

test('多页查询时，第 1 页和第 2 页汇总都显示整个结果集（所有页面）的应收 / 卡类零售 / 减免 / 共计收款', async () => {
  global.getApp = () => ({ globalData: { sessionKey: 'test' } })
  global.wx = {}
  const responses = {
    1: {
      items: [orderItem(1, [careItem(11, 10151, 1060)], 10921, 1800)],
      total: 60,
      careChargeBeforeRefundAmount: 11041,
      careCardBeforeRefundAmount: 3600,
      careDiscountBeforeRefundAmount: 1080,
      totalRefundAmount: 150,
      totalEarnAmount: 13591, totalDepositEarnAmount: 2591, totalActualEarnAmount: 11000
    },
    2: {
      items: [orderItem(2, [careItem(21, 890, 20)], 2670, 1800)],
      total: 60,
      careChargeBeforeRefundAmount: 11041,
      careCardBeforeRefundAmount: 3600,
      careDiscountBeforeRefundAmount: 1080,
      totalRefundAmount: 150,
      totalEarnAmount: 13591, totalDepositEarnAmount: 2591, totalActualEarnAmount: 11000
    }
  }
  try {
    const page = loadPage('pages/admin/care/care_order_list.js', {
      IMAGE_HOST: '',
      getRentOrdersByStaffPagedPromise: (...args) => Promise.resolve(responses[args[25]])
    })

    page.getData(1, 50)
    await settle()
    assert.equal(page.data.totalPages, 2)
    assert.equal(page.data.allChargeStr, '¥11041.00')
    assert.equal(page.data.allCardStr, '¥3600.00')
    assert.equal(page.data.allDiscountStr, '¥1080.00')
    assert.equal(page.data.allRefundStr, '¥150.00')
    assert.equal(page.data.allEarnStr, '¥13591.00')
    assert.equal(page.data.allDepositEarnStr, '¥2591.00')
    assert.equal(page.data.allActualEarnStr, '¥11000.00')
    assert.equal(page.data.pageChargeStr, '¥10151.00')
    assert.equal(page.data.totalEarnStr, '¥10921.00')

    page.getData(2, 50)
    await settle()
    assert.equal(page.data.allChargeStr, '¥11041.00')
    assert.equal(page.data.allCardStr, '¥3600.00')
    assert.equal(page.data.allDiscountStr, '¥1080.00')
    assert.equal(page.data.allRefundStr, '¥150.00')
    assert.equal(page.data.allEarnStr, '¥13591.00')
    assert.equal(page.data.allDepositEarnStr, '¥2591.00')
    assert.equal(page.data.allActualEarnStr, '¥11000.00')
    assert.equal(page.data.pageChargeStr, '¥890.00')
    assert.equal(page.data.totalEarnStr, '¥2670.00')
  } finally {
    delete global.getApp
    delete global.wx
  }
})

test('品牌模式显示全部筛选订单的储值和实际收款', async () => {
  global.getApp = () => ({ globalData: { sessionKey: 'test' } })
  global.wx = {}
  try {
    const page = loadPage('pages/admin/care/care_order_list.js', {
      IMAGE_HOST: '',
      getRentOrdersByStaffPagedPromise: () => Promise.resolve({ items: [], total: 80,
        totalEarnAmount: 300, totalDepositEarnAmount: 120, totalActualEarnAmount: 180 })
    })
    page.setData({ brandId: 42 })
    page.getData(1, 50)
    await settle()
    assert.equal(page.data.allDepositEarnStr, '¥120.00')
    assert.equal(page.data.allActualEarnStr, '¥180.00')
  } finally {
    delete global.getApp
    delete global.wx
  }
})

test('多页老后端未返回退款前汇总字段时显示「暂不可用」；单页与空结果兜底', async () => {
  global.getApp = () => ({ globalData: { sessionKey: 'test' } })
  global.wx = {}
  try {
    const page = loadPage('pages/admin/care/care_order_list.js', {
      IMAGE_HOST: '',
      getRentOrdersByStaffPagedPromise: () => Promise.resolve({
        items: [{ id: 1, biz_date: '2026-11-03', totalEarnAmount: 50, careProperties: {}, availablePayments: [], cares: [] }],
        total: 101, totalEarnAmount: 230.5,
        // 旧口径字段存在，但跳过了全额退款，不能与新版退款栏混用。
        totalChargeAmount: 500, totalCardAmount: 600, totalDiscountAmount: 100
      })
    })
    page.getData(2, 50)
    await settle()
    assert.equal(page.data.totalEarnStr, '¥50.00')
    assert.equal(page.data.allEarnStr, '¥230.50')
    assert.equal(page.data.totalPages, 3)
    assert.equal(page.data.allChargeStr, '暂不可用')
    assert.equal(page.data.allCardStr, '暂不可用')
    assert.equal(page.data.allDiscountStr, '暂不可用')
    assert.equal(page.data.allRefundStr, '暂不可用')
    assert.equal(page.data.allDepositEarnStr, '暂不可用')
    assert.equal(page.data.allActualEarnStr, '暂不可用')

    // 单页未传服务器 totals 时退回本页（单页即全部结果），保留全额退款单的卡款
    page.renderOrders([
      orderItem(1, [careItem(11, 230, 30)], 200, null),
      orderItem(2, [careItem(21, 0, 0)], 1800, 1800),
      Object.assign(orderItem(3, [careItem(31, 0, 0)], 0, 1200, '全额退款'), { refundAmount: 1200 })
    ], 3, 1, 50, 2000)
    assert.equal(page.data.allChargeStr, '¥230.00')
    assert.equal(page.data.allCardStr, '¥3000.00')
    assert.equal(page.data.allDiscountStr, '¥30.00')
    assert.equal(page.data.allEarnStr, '¥2000.00')

    page.renderOrders([], 0, 1, 50, 0)
    assert.equal(page.data.allEarnStr, '¥0.00')
    assert.equal(page.data.allChargeStr, '¥0.00')
    assert.equal(page.data.allCardStr, '¥0.00')
    assert.equal(page.data.allDiscountStr, '¥0.00')
    assert.equal(page.data.allRefundStr, '¥0.00')

    page.renderOrders([], 0, 1, 50)
    assert.equal(page.data.allEarnStr, '暂不可用')
  } finally {
    delete global.getApp
    delete global.wx
  }
})

test('单页旧后端按订单退款金额汇总，包含全退且不再次扣减收款；退款字段缺失时不猜数', () => {
  global.getApp = () => ({ globalData: { sessionKey: 'test' } })
  global.wx = {}
  try {
    const page = loadPage('pages/admin/care/care_order_list.js', { IMAGE_HOST: '' })
    const partial = Object.assign(orderItem(1, [careItem(11, 200, 0)], 170, 0, '部分退款'), { refundAmount: 30 })
    const full = Object.assign(orderItem(2, [careItem(21, 150, 0)], 0, 0, '全额退款'), { refundAmount: 150 })
    page.renderOrders([partial, full], 2, 1, 50, 170)
    assert.equal(page.data.allRefundStr, '¥180.00')
    assert.equal(page.data.allEarnStr, '¥170.00')
    assert.equal(page.data.allChargeStr, '¥350.00')
    delete full.refundAmount
    page.renderOrders([partial, full], 2, 1, 50, 170)
    assert.equal(page.data.allRefundStr, '暂不可用')
  } finally {
    delete global.getApp
    delete global.wx
  }
})

test('截图场景：全额退款的原价和减免列出，退款只扣一次', () => {
  global.getApp = () => ({ globalData: { sessionKey: 'test' } })
  global.wx = {}
  try {
    const page = loadPage('pages/admin/care/care_order_list.js', { IMAGE_HOST: '' })
    const rest = Object.assign(orderItem(1, [careItem(11, 6220, 1320)], 9100, 4200), { refundAmount: 0 })
    const refunded = Object.assign(orderItem(2, [careItem(21, 170, 20)], 0, 0, '全额退款'), { refundAmount: 150 })
    page.renderOrders([rest, refunded], 2, 1, 50, 9100)
    assert.equal(page.data.allChargeStr, '¥6390.00')
    assert.equal(page.data.allCardStr, '¥4200.00')
    assert.equal(page.data.allDiscountStr, '¥1340.00')
    assert.equal(page.data.allRefundStr, '¥150.00')
    assert.equal(page.data.allEarnStr, '¥9100.00')
  } finally {
    delete global.getApp
    delete global.wx
  }
})
