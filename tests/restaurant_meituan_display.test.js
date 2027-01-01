const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle } = require('./reception_harness.js')
const restaurantOrder = require('../utils/restaurant_order.js')
const selfPayApiPath = require.resolve('../pages/restaurant/self_pay_api.js')

function selfPayPageWithApi(fake) {
  const old = require.cache[selfPayApiPath]
  require.cache[selfPayApiPath] = { id: selfPayApiPath, filename: selfPayApiPath, loaded: true, exports: fake }
  try { return loadPage('pages/restaurant/self_pay_staff/index.js', {}) }
  finally { if (old) require.cache[selfPayApiPath] = old; else delete require.cache[selfPayApiPath] }
}

test('餐厅订单列表格式化美团汇总、赠菜、核销券与收款人', () => {
  const row = restaurantOrder.display({
    id: 74146,
    type: '餐饮',
    code: 'QJ_CY_261208_00003',
    paidAmount: 500,
    refundAmount: 0,
    surplusAmount: 500,
    hasRestaurantVoucher: true,
    staff: { name: '张三' },
    availablePayments: [
      { id: 1, status: '支付成功', staff: { name: '李四' } },
      { id: 2, status: '支付成功', staff: { name: '王五' } },
      { id: 3, status: '待支付', staff: { name: '赵六' } }
    ],
    restaurantLines: [{ id: 30, table_no: '厅2' }],
    meituanSummary: {
      linkedCount: 1,
      orderNos: ['170549072612080002'],
      firstStatusName: '已结账',
      totalPayed: 334,
      totalReceivable: 334,
      totalAmountDiff: 166,
      hasAmountDiff: true,
      hasGift: true
    }
  })
  assert.equal(row.meituanLinked, true)
  assert.equal(row.meituanHasGift, true)
  assert.equal(row.hasVoucher, true)
  assert.equal(row.payeeNameStr, '李四、王五')
  assert.equal(row.meituanOrderNoStr, '170549072612080002')
  assert.equal(row.meituanStatusStr, '已结账')
  assert.equal(row.meituanPayedStr, '¥334.00')
  assert.equal(row.meituanAmountStr, '¥334.00')
  const unpaid = payed => restaurantOrder.display({ id: 1, meituanSummary: { linkedCount: 1, firstStatusName: '待结账', totalReceivable: 377, totalPayed: payed } }).meituanAmountStr
  assert.deepEqual([unpaid(0), unpaid(100)], ['¥377.00', '¥277.00'])
  assert.equal(row.meituanHasDiff, true)
  assert.equal(row.meituanDiffStr, '+¥166.00')

  const fallbackRow = restaurantOrder.display({
    id: 74147,
    type: '餐饮',
    staff: { name: '店员甲' },
    discounts: [{ valid: 1, biz_type: '餐饮券' }]
  })
  assert.equal(fallbackRow.hasVoucher, true)
  assert.equal(fallbackRow.meituanHasGift, false)
  assert.equal(fallbackRow.payeeNameStr, '店员甲')

  const listWxml = fs.readFileSync(path.join(__dirname, '../pages/restaurant/order_list/index.wxml'), 'utf8')
  assert.doesNotMatch(listWxml, />美<\/text>/)
  assert.match(listWxml, /class="gift-tag">赠<\/text>/)
  assert.match(listWxml, /class="voucher-tag">券<\/text>/)
  assert.match(listWxml, /收款人/)
})

test('餐厅订单详情将美团账单与菜品明细对应到餐饮子单', async t => {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = { showToast() {}, navigateTo() {} }
  t.after(() => { delete global.wx; delete global.getApp })

  const page = loadPage('pages/restaurant/order_detail/index.js', {
    getOrderByStaffPromise: async () => ({
      id: 74190,
      type: '餐饮',
      code: 'QJ_CY_261209_00006',
      paidAmount: 250,
      refundAmount: 0,
      surplusAmount: 250
    }),
    getRestaurantLinesPromise: async () => [
      { id: 38, is_original: true, table_no: '厅3', amount: 250, discount_amount: 0, payment_state: '已支付', can_delete: false }
    ],
    getRestaurantMeituanOrdersPromise: async () => [
      {
        linkId: 10,
        meituanId: 9,
        orderId: 74190,
        restaurantOrderId: 38,
        matchTier: 'L1',
        matchReason: '桌号+bill_amount一致',
        amountDiff: 0,
        orderNo: '170549072612090004',
        status: 300,
        statusName: '已结账',
        tableNo: '厅3',
        peopleCount: 4,
        amount: 264,
        discount: 14,
        receivable: 250,
        payed: 250,
        payTypeNames: '自定义记账-易龙雪聚小程序-微信（自）',
        orderTime: '2026-12-09 20:10',
        checkoutTime: '2026-12-09 22:10',
        normalDishCount: 2,
        returnedDishCount: 1,
        discounts: [{ name: '赠菜', amount: 14 }],
        dishes: [
          { name: '锅包肉', specs: '', attrsText: '少糖', unit: '份', count: 1, unitPrice: 65, totalPrice: 65, isGift: false, isReturned: false, comment: '', reason: '' },
          { name: '炭烤油边', specs: '', attrsText: '', unit: '串', count: 1, unitPrice: 4, totalPrice: 0, isGift: true, isReturned: false, comment: '', reason: '' },
          { name: '油炸花生米', specs: '', attrsText: '', unit: '份', count: 1, unitPrice: 18, totalPrice: 18, isGift: false, isReturned: true, comment: '', reason: '多点' }
        ]
      }
    ]
  })

  await page.onLoad({ id: '74190' })
  assert.equal(page.data.meituanUnassigned.length, 0)
  const list38 = page.data.meituanByLine[38]
  assert.equal(list38.length, 1)
  assert.equal(list38[0].orderNo, '170549072612090004')
  assert.equal(list38[0].payedStr, '¥250.00')
  assert.equal(list38[0].dishes.length, 3)
  assert.equal(list38[0].dishes[0].qtyStr, '×1份')
  assert.equal(list38[0].dishes[1].isGift, true)
  assert.equal(list38[0].dishes[2].noteStr, '退菜：多点')
  assert.equal(list38[0].discountsStr, '赠菜 -¥14.00')

  const detailWxml = fs.readFileSync(path.join(__dirname, '../pages/restaurant/order_detail/index.wxml'), 'utf8')
  assert.ok(detailWxml.indexOf('meituanByLine[line.id]') > detailWxml.indexOf('餐饮明细'))
})

test('店员收款页选桌号异步展示未结账美团订单并支持填入应收和刷新', async t => {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://example.test/api/', sessionKey: 'sk' } })
  global.wx = { showToast() {}, redirectTo() {} }
  t.after(() => { delete global.wx; delete global.getApp })

  const unpaidCalls = []
  let createdArgs = null
  const page = selfPayPageWithApi({
    create: async (tables, mode, billAmount) => {
      createdArgs = { tables, mode, billAmount }
      return { id: 91, qrText: 'https://example.test/qr' }
    },
    staff: async () => ({ stage: 'waiting_scan' }),
    meituanUnpaid: async (tableNo, refresh) => {
      unpaidCalls.push({ tableNo, refresh })
      return {
        collectorOnline: true,
        lastRoundAt: '2026-12-09 22:30:00',
        orders: [
          {
            orderNo: '170549072612090088',
            status: 200,
            statusName: '未结账',
            tableNo: '厅2',
            peopleCount: 3,
            amount: 199,
            discount: 10,
            receivable: 189,
            payed: 0,
            orderTime: '2026-12-09 21:15',
            normalDishCount: 1,
            returnedDishCount: 0,
            dishes: [{ name: '豆腐牛腩', specs: '', attrsText: '', unit: '份', count: 1, unitPrice: 78, totalPrice: 78, isGift: false, isReturned: false }]
          }
        ]
      }
    }
  })

  page.onLoad()
  page.areaTap({ currentTarget: { dataset: { area: '厅' } } })
  page.numberTap({ currentTarget: { dataset: { number: 2 } } })
  await settle()

  assert.deepEqual(unpaidCalls, [{ tableNo: '厅2', refresh: false }])
  assert.equal(page.data.meituanOrders.length, 1)
  assert.equal(page.data.meituanOrders[0].receivableInputStr, '189')
  assert.equal(page.data.meituanMeta.lastRoundAt, '2026-12-09 22:30:00')

  await page.fillMeituanBill({ detail: { amount: '189' } })
  assert.equal(page.data.bill, '189')
  assert.equal(page.data.issued, '189')
  assert.deepEqual(createdArgs, { tables: [{ tableNo: '厅2', amount: null }], mode: 'first', billAmount: 189 })

  await page.refreshMeituan()
  assert.deepEqual(unpaidCalls, [{ tableNo: '厅2', refresh: false }, { tableNo: '厅2', refresh: true }])
  page.stop()
})

test('餐厅订单列表美团条可点击展开明细并复用缓存', async t => {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = { showToast() {}, navigateTo() {} }
  t.after(() => { delete global.wx; delete global.getApp })

  let calls = 0
  const page = loadPage('pages/restaurant/order_list/index.js', {
    getRentOrdersByStaffPagedPromise: async () => ({ items: [], total: 0 }),
    getRestaurantMeituanOrdersPromise: async (orderId) => {
      calls++
      return [
        {
          linkId: 10,
          meituanId: 9,
          orderId,
          restaurantOrderId: 38,
          matchTier: 'L1',
          matchReason: '桌号+bill_amount一致',
          amountDiff: 0,
          orderNo: '170549072612090004',
          status: 300,
          statusName: '已结账',
          tableNo: '厅3',
          peopleCount: 4,
          amount: 264,
          discount: 14,
          receivable: 250,
          payed: 250,
          payTypeNames: '自定义记账-易龙雪聚小程序-微信（自）',
          orderTime: '2026-12-09 20:10',
          checkoutTime: '2026-12-09 22:10',
          normalDishCount: 1,
          returnedDishCount: 0,
          discounts: [{ name: '赠菜', amount: 14 }],
          dishes: [{ name: '锅包肉', unit: '份', count: 1, unitPrice: 65, totalPrice: 65, isGift: false, isReturned: false }]
        }
      ]
    }
  })

  await page.onToggleMeituan({ currentTarget: { dataset: { id: 74190 } } })
  assert.equal(calls, 1)
  assert.equal(page.data.meituanExpanded[74190], true)
  assert.equal(page.data.meituanDetails[74190].length, 1)
  assert.equal(page.data.meituanDetails[74190][0].dishes[0].name, '锅包肉')

  await page.onToggleMeituan({ currentTarget: { dataset: { id: 74190 } } })
  assert.equal(page.data.meituanExpanded[74190], false)

  await page.onToggleMeituan({ currentTarget: { dataset: { id: 74190 } } })
  assert.equal(page.data.meituanExpanded[74190], true)
  assert.equal(calls, 1)

  const listWxml = fs.readFileSync(path.join(__dirname, '../pages/restaurant/order_list/index.wxml'), 'utf8')
  assert.match(listWxml, /catchtap="onToggleMeituan"/)
  assert.match(listWxml, /catchtap="noop"/)
})

test('餐厅订单列表按是否赠送与是否核销券筛选', async t => {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = { showToast() {}, navigateTo() {} }
  t.after(() => { delete global.wx; delete global.getApp })

  const calls = []
  const page = loadPage('pages/restaurant/order_list/index.js', {
    getRentOrdersByStaffPagedPromise: async (...args) => { calls.push(args); return { items: [], total: 0 } }
  })
  page.onLoad()
  page.onGiftChange({ detail: { value: 'true' } })
  page.onVoucherChange({ detail: { value: 'false' } })
  await page.query()
  assert.equal(calls.at(-1)[30], true)
  assert.equal(calls.at(-1)[31], false)

  page.onGiftChange({ detail: { value: 'all' } })
  page.onVoucherChange({ detail: { value: 'all' } })
  await page.query()
  assert.equal(calls.at(-1)[30], null)
  assert.equal(calls.at(-1)[31], null)
})
