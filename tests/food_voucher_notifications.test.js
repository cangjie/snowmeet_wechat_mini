const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle } = require('./reception_harness.js')

const SUBSCRIBE_TMPL = 'TsWgivHWG5TT8OVI5hN7n56yCWJ5K8THFBtmmACfek4'

function setupPaymentEntry(order, options = {}) {
  const calls = { requestSubscribe: [], openSetting: [], toasts: [] }
  global.getApp = () => ({
    loginPromiseNew: Promise.resolve({ authenticated: true }),
    globalData: { sessionKey: 'sk', member: { id: 100, wechatMiniOpenId: 'oid-1' } }
  })
  global.wx = {
    showToast(o) { calls.toasts.push(o.title) },
    showLoading() {},
    hideLoading() {},
    requestPayment(opts) {
      opts.success && opts.success({ errMsg: 'requestPayment:ok' })
    },
    requestSubscribeMessage(opts) {
      calls.requestSubscribe.push(opts.tmplIds.slice())
      if (options.subscribeResult === 'accept') {
        opts.success && opts.success({ [SUBSCRIBE_TMPL]: 'accept' })
      } else if (options.subscribeResult === 'fail') {
        opts.fail && opts.fail({ errMsg: 'fail' })
      } else {
        opts.success && opts.success({ [SUBSCRIBE_TMPL]: 'reject' })
      }
    },
    getSetting(opts) {
      opts.success && opts.success({
        subscriptionsSetting: options.subscriptionsSetting || { mainSwitch: true, itemSettings: {} }
      })
    },
    openSetting(opts) {
      calls.openSetting.push(true)
      opts.success && opts.success({
        subscriptionsSetting: options.afterOpenSetting || { mainSwitch: true, itemSettings: { [SUBSCRIBE_TMPL]: 'accept' } }
      })
    }
  }
  const fakeData = {
    getOrderFromPaymentByCustomer() { return Promise.resolve(order) },
    checkPayerIdentityPromise() { return Promise.resolve({ status: 'direct' }) }
  }
  const utilPath = require.resolve('../utils/util.js')
  const origUtil = require.cache[utilPath]
  require.cache[utilPath] = {
    id: utilPath,
    filename: utilPath,
    loaded: true,
    exports: Object.assign({}, require('../utils/util.js'), {
      performWebRequest() { return Promise.resolve({ prepay_id: 'pp-1', nonce: 'n', sign: 's', timestamp: '1' }) }
    })
  }
  let page
  try {
    page = loadPage('pages/order/payment_entry.js', fakeData)
  } finally {
    if (origUtil) require.cache[utilPath] = origUtil
    else delete require.cache[utilPath]
  }
  page.onLoad({ paymentId: '5001' })
  return { page, calls }
}

function cleanupGlobals() {
  delete global.getApp
  delete global.wx
}

test('payment_entry: 养护/租赁支付完成后弹出订阅提醒，点开启提醒同步调用 wx.requestSubscribeMessage', async t => {
  t.after(cleanupGlobals)
  for (const type of ['养护', '租赁']) {
    const order = {
      id: 1,
      type,
      shop: '万龙服务中心',
      code: 'ORD-1',
      biz_date: '2026-12-10T10:00:00',
      paidAmount: 200,
      paying_amount: 200,
      payments: [{ id: 5001, pay_method: '微信支付', status: '待支付', valid: 1, amount: 200 }],
      rentals: [],
      cares: []
    }
    const { page, calls } = setupPaymentEntry(order, { subscribeResult: 'accept' })
    page.onShow()
    await settle()
    page.pay()
    await settle()
    assert.equal(page.data.subscribeModal.show, true, type)
    page.onAcceptSubscribe()
    assert.deepEqual(calls.requestSubscribe, [[SUBSCRIBE_TMPL]])
    assert.equal(page.data.subscribeModal.show, false)
    assert.ok(calls.toasts.includes('已开启提醒'))
  }
})

test('payment_entry: 餐饮支付完成后不弹出餐券订阅提醒；永久拒绝可跳转设置开启', async t => {
  t.after(cleanupGlobals)
  const diningOrder = {
    id: 2,
    type: '餐饮',
    shop: '多呆一会儿吧',
    code: 'CY-1',
    biz_date: '2026-12-10T10:00:00',
    paidAmount: 100,
    paying_amount: 100,
    payments: [{ id: 5001, pay_method: '微信支付', status: '待支付', valid: 1, amount: 100 }]
  }
  {
    const { page } = setupPaymentEntry(diningOrder)
    page.onShow()
    await settle()
    page.pay()
    await settle()
    assert.equal(page.data.subscribeModal.show, false)
  }

  const careOrder = {
    id: 3,
    type: '养护',
    shop: '万龙服务中心',
    code: 'YH-1',
    biz_date: '2026-12-10T10:00:00',
    paidAmount: 168,
    paying_amount: 168,
    payments: [{ id: 5001, pay_method: '微信支付', status: '待支付', valid: 1, amount: 168 }],
    cares: []
  }
  const { page, calls } = setupPaymentEntry(careOrder, {
    subscribeResult: 'reject',
    subscriptionsSetting: { mainSwitch: true, itemSettings: { [SUBSCRIBE_TMPL]: 'reject' } }
  })
  page.onShow()
  await settle()
  page.pay()
  await settle()
  assert.equal(page.data.subscribeModal.show, true)
  page.onAcceptSubscribe()
  assert.equal(page.data.subscribeModal.blocked, true)
  assert.equal(page.data.subscribeModal.show, true)
  page.onOpenSubscribeSetting()
  assert.deepEqual(calls.openSetting, [true])
  assert.equal(page.data.subscribeModal.show, false)
  assert.equal(page.data.subscribeModal.blocked, false)
})

test('care_pick_verify: 已发放直接显示餐券卡片，pending 时轮询拿到餐券后显示并支持跳详情', async t => {
  const navUrls = []
  let pollCount = 0
  global.getApp = () => ({ loginPromiseNew: Promise.resolve({ authenticated: true }), globalData: { sessionKey: 'sk' } })
  global.wx = {
    showToast() {},
    showLoading() {},
    hideLoading() {},
    navigateTo(o) { navUrls.push(o.url) }
  }
  const fakeData = {
    verifyCarePickPromise() {
      return Promise.resolve({ stage: 'matched', foodVoucherCheckPending: true, careFinished: false })
    },
    getCarePickFoodVoucherPromise() {
      pollCount++
      if (pollCount < 2) {
        return Promise.resolve({ stage: 'matched', foodVoucherCheckPending: true, careFinished: false })
      }
      return Promise.resolve({
        stage: 'matched',
        foodVoucherCheckPending: false,
        careFinished: true,
        foodVoucher: { granted: true, code: '998877665', name: '多呆一会儿吧餐券', expireDate: '2027-01-10T00:00:00' }
      })
    }
  }
  const page = loadPage('pages/order/care_pick_verify.js', fakeData)
  page.autoRetrySeconds = 0
  page.voucherPollIntervalMs = 15
  page.voucherPollMaxAttempts = 5
  t.after(() => { page.onUnload(); cleanupGlobals() })

  page.onLoad({ code: 'cp_test_1_2' })
  await settle()
  assert.equal(page.data.state, 'matched')
  assert.equal(page.data.voucherChecking, true)
  assert.equal(page.data.foodVoucher, null)

  await new Promise(r => setTimeout(r, 80))
  assert.equal(page.data.voucherChecking, false)
  assert.deepEqual(page.data.foodVoucher, {
    code: '998877665',
    name: '多呆一会儿吧餐券',
    expireDateStr: '2027-01-10'
  })
  page.onOpenVoucher()
  assert.deepEqual(navUrls, ['/pages/mine/ticket/ticket_detail?code=998877665'])
})

test('care_order_detail: 正常发板赠送多张优惠券后弹出强提醒浮层，确认关闭，支持顶部横幅重开，取消不弹', async t => {
  t.after(cleanupGlobals)
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', requestPrefix: 'https://api.example/api/' } })
  global.wx = { showToast() {}, showModal() {} }
  const fakeData = {
    veriCareFinishCodePromise() {
      return Promise.resolve({
        id: 11,
        foodVoucher: { granted: true, code: '123456789', name: '多呆一会儿吧餐券' },
        grantedCoupons: [
          { templateId: 24, code: '123456789', name: '多呆一会儿吧餐券', bizType: '餐饮', hint: '可在多呆一会儿吧消费核销' },
          { templateId: 16, code: 'OLD888999', name: '老顾客优惠券', bizType: '养护', hint: '下次养护抵扣或转赠好友' }
        ]
      })
    },
    getOrderByStaffPromise() {
      return Promise.resolve({
        id: 50,
        type: '养护',
        shop: '万龙服务中心',
        cares: [],
        availablePayments: [],
        availableRefunds: [],
        foodVoucher: { granted: true, code: '123456789', name: '多呆一会儿吧餐券' },
        grantedCoupons: [
          { templateId: 24, code: '123456789', name: '多呆一会儿吧餐券', bizType: '餐饮', hint: '可在多呆一会儿吧消费核销' },
          { templateId: 16, code: 'OLD888999', name: '老顾客优惠券', bizType: '养护', hint: '下次养护抵扣或转赠好友' }
        ]
      })
    }
  }
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', fakeData)
  page.setData({
    orderId: 50,
    order: { id: 50, foodVoucher: { granted: false } },
    grantedCoupons: [],
    cares: [{ id: 11, _tasks: [{ id: 101, task_name: '发板', status: '未开始' }] }],
    veriCode: '654321'
  })
  page.onVeriCodeConfirm({ currentTarget: { dataset: { cidx: 0 } } })
  await settle()
  assert.equal(page.data.couponRemindModal.show, true)
  assert.equal(page.data.couponRemindModal.coupons.length, 2)
  assert.equal(page.data.couponRemindModal.coupons[0].code, '123456789')
  assert.equal(page.data.couponRemindModal.coupons[0].isFoodVoucher, true)
  assert.equal(page.data.couponRemindModal.coupons[1].code, 'OLD888999')
  assert.equal(page.data.grantedCoupons.length, 2)
  assert.match(page.data.grantedCouponsSummary, /多呆一会儿吧餐券/)

  page.onConfirmCouponRemind()
  assert.equal(page.data.couponRemindModal.show, false)

  // 点顶部横幅可再次打开查看全量赠券
  page.onOpenCouponRemind()
  assert.equal(page.data.couponRemindModal.show, true)
  assert.equal(page.data.couponRemindModal.coupons.length, 2)
  page.onConfirmCouponRemind()

  // 取消发板不弹窗
  page.setData({
    order: { id: 50, foodVoucher: { granted: false } },
    grantedCoupons: [],
    cares: [{ id: 11, _cancelMode: true, _cancelReason: '顾客取消', _tasks: [{ id: 101, task_name: '发板', status: '未开始' }] }],
    veriCode: '654321'
  })
  page._alertedCouponCodes = Object.create(null)
  page.onVeriCodeConfirm({ currentTarget: { dataset: { cidx: 0 } } })
  await settle()
  assert.equal(page.data.couponRemindModal.show, false)
})

test('rent_order_detail: 退押金即时发券与微信异步确认轮询均弹出强提醒浮层', async t => {
  let pollCalls = 0
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = {
    showToast() {},
    showLoading() {},
    hideLoading() {},
    showModal() {}
  }

  const currentOrder = {
    id: 700,
    type: '租赁',
    shop: '万龙服务中心',
    foodVoucher: { granted: false, pending: true },
    grantedCoupons: []
  }
  const fakeData = {
    refundPromise() { return Promise.resolve(currentOrder) },
    getOrderFoodVoucherStatusPromise() {
      pollCalls++
      if (pollCalls === 1) {
        return Promise.resolve({ granted: false, pending: true, coupons: [] })
      }
      return Promise.resolve({
        granted: true,
        pending: false,
        code: 'RENT77889',
        name: '多呆一会儿吧餐券',
        coupons: [{ templateId: 24, code: 'RENT77889', name: '多呆一会儿吧餐券', bizType: '餐饮' }]
      })
    }
  }
  const page = loadPage('pages/admin/rent/rent_order_detail/rent_order_detail.js', fakeData)
  page.foodVoucherPollIntervalMs = 15
  page.foodVoucherPollMaxAttempts = 5
  t.after(() => { page.onUnload(); cleanupGlobals() })

  page.getData = function (afterData) {
    page.setData({ order: currentOrder })
    if (typeof afterData === 'function') afterData()
  }
  page.setData({ order: { id: 700, type: '租赁', foodVoucher: { granted: false, pending: false }, grantedCoupons: [] } })
  page._submitRefunds([{ payment_id: 1, amount: 200, reason: '租赁退押金' }])
  await settle()
  // 微信退款 pending=true 尚未弹窗，正在轮询
  assert.equal(page.data.couponRemindModal.show, false)

  await new Promise(r => setTimeout(r, 80))
  assert.equal(page.data.couponRemindModal.show, true)
  assert.equal(page.data.couponRemindModal.coupons.length, 1)
  assert.equal(page.data.couponRemindModal.coupons[0].code, 'RENT77889')
  assert.equal(page.data.order.foodVoucher.code, 'RENT77889')
  assert.equal(page.data.order._grantedCoupons.length, 1)
  page.onConfirmCouponRemind()
  assert.equal(page.data.couponRemindModal.show, false)

  // 点顶部横幅可重开
  page.onOpenCouponRemind()
  assert.equal(page.data.couponRemindModal.show, true)
})

test('已有餐券：只选当前可用券，排除本次新发券与无效状态', () => {
  const helper = require('../utils/food_voucher_subscribe.js')
  const base = { template_id: 24, valid: 1, used: 0, is_active: 1, shared: 0,
    start_date: '2026-12-01', expire_date: '2027-03-31', name: '多呆一会儿吧餐券' }
  const items = [
    { ...base, code: 'OLD', order_id: 3 },
    { ...base, code: 'SAME-OLD', order_id: 50 },
    { ...base, code: 'NEW', order_id: 50 },
    { ...base, code: 'USED', used: 1 },
    { ...base, code: 'INVALID', valid: 0 },
    { ...base, code: 'EXPIRED', expire_date: '2026-12-11' },
    { ...base, code: 'FUTURE', start_date: '2026-12-13' },
    { ...base, code: 'TODAY', start_date: '2026-12-12', expire_date: '2026-12-12', order_id: 2 },
    { ...base, code: 'UNACTIVE', is_active: 0 },
    { ...base, code: 'SHARED', shared: 1 },
    { ...base, code: 'OTHER', template_id: 16 }
  ]
  const out = helper.selectExistingFoodVouchers(items, 50, [{ code: 'SAME-OLD' }], new Date(2026, 11, 12))
  assert.deepEqual(out.map(x => x.code), ['OLD', 'SAME-OLD', 'TODAY'])
  assert.ok(out.every(x => x.isExistingFoodVoucher))
})

test('养护取板：旧餐券与本次新赠的其他券合并提醒，不误称新发餐券', async t => {
  t.after(cleanupGlobals)
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk' } })
  global.wx = { showToast() {}, showModal() {} }
  let queries = 0
  const gift = { templateId: 16, code: 'GIFT16', name: '老顾客券', bizType: '养护' }
  const order = { id: 50, member_id: 3, type: '养护', cares: [], availablePayments: [], availableRefunds: [], grantedCoupons: [gift] }
  const fakeData = {
    veriCareFinishCodePromise() { return Promise.resolve({ id: 11, grantedCoupons: [gift] }) },
    getOrderByStaffPromise() { return Promise.resolve(order) },
    getMemberTicketsPromise(memberId, bizType, canUse) {
      queries++
      assert.equal(memberId, 3); assert.equal(canUse, true)
      return Promise.resolve([{ template_id: 24, code: 'OLDER', member_id: 3, order_id: 44, name: '多呆餐券', valid: 1, used: 0, is_active: 1, shared: 0 }])
    }
  }
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', fakeData)
  page.setData({ orderId: 50, order: { id: 50, member_id: 3 }, grantedCoupons: [], cares: [{ id: 11 }], veriCode: '123456' })
  page.onVeriCodeConfirm({ currentTarget: { dataset: { cidx: 0 } } })
  await settle(); await settle()
  assert.equal(queries, 1)
  assert.equal(page.data.couponRemindModal.show, true)
  assert.equal(page.data.couponRemindModal.coupons.length, 2)
  assert.equal(page.data.couponRemindModal.coupons.find(x => x.code === 'OLDER').isExistingFoodVoucher, true)
  assert.equal(page.data.couponRemindModal.coupons.find(x => x.code === 'GIFT16').isExistingFoodVoucher, undefined)
})

test('租赁退押金：顾客已有可用餐券时也提醒店员', async t => {
  t.after(cleanupGlobals)
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = { showToast() {}, showLoading() {}, hideLoading() {}, showModal() {} }
  const order = { id: 700, member_id: 3, type: '租赁', foodVoucher: { granted: false, pending: false }, grantedCoupons: [] }
  const fakeData = {
    refundPromise() { return Promise.resolve(order) },
    getMemberTicketsPromise(memberId, bizType, canUse) {
      assert.equal(memberId, 3); assert.equal(canUse, true)
      return Promise.resolve([{ template_id: 24, code: 'OLDRENT', order_id: 90, name: '多呆餐券', valid: 1, used: 0, is_active: 1, shared: 0 }])
    }
  }
  const page = loadPage('pages/admin/rent/rent_order_detail/rent_order_detail.js', fakeData)
  t.after(() => page.onUnload())
  page.getData = callback => { page.setData({ order }); callback() }
  page.setData({ order })
  page._submitRefunds([{ payment_id: 1, amount: 200, reason: '租赁退押金' }])
  await settle(); await settle()
  assert.equal(page.data.couponRemindModal.show, true)
  assert.equal(page.data.couponRemindModal.coupons[0].code, 'OLDRENT')
  assert.equal(page.data.couponRemindModal.coupons[0].isExistingFoodVoucher, true)
})

test('租赁物全部归还且无需退押金：已有可用餐券仍提醒，部分归还不提前提醒', async t => {
  t.after(cleanupGlobals)
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk' } })
  global.wx = { showToast() {}, showModal(o) { o.complete({ confirm: true }) } }
  let queries = 0
  const fakeData = {
    setRentItemStatsPromise() { return Promise.resolve({ id: 4 }) },
    getMemberTicketsPromise() {
      queries++
      return Promise.resolve([{ template_id: 24, code: 'EXISTING', order_id: 10, name: '多呆餐券', valid: 1, used: 0, is_active: 1, shared: 0 }])
    }
  }
  const page = loadPage('pages/admin/rent/rent_order_detail/rent_order_detail.js', fakeData)
  t.after(() => page.onUnload())
  page.setData({ order: { id: 700, member_id: 3, _allRentalsReturned: false, grantedCoupons: [] } })
  page._getItemRef = () => ({ rental: { rentItems: [{ id: 8, status: '已发放' }] }, item: {} })
  page.refreshStatus = (rental, done) => { page.data.order._allRentalsReturned = false; if (done) done() }
  page.onItemReturn({ currentTarget: { dataset: { id: 8, ridx: 0, iidx: 0 } } })
  await settle(); await settle()
  assert.equal(queries, 0)
  page.refreshStatus = (rental, done) => { page.data.order._allRentalsReturned = true; if (done) done() }
  page.onItemReturn({ currentTarget: { dataset: { id: 8, ridx: 0, iidx: 0 } } })
  await settle(); await settle()
  assert.equal(queries, 1)
  assert.equal(page.data.couponRemindModal.show, true)
  assert.equal(page.data.couponRemindModal.coupons[0].code, 'EXISTING')
  assert.match(page.data.couponRemindModal.sceneTitle, /归还/)
})

test('订单和套餐的全部归还入口均在归还完成后提醒已有餐券', async t => {
  t.after(cleanupGlobals)
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', requestPrefix: 'https://example.test/api/' } })
  global.wx = {
    showToast() {},
    showModal(o) { o.complete({ confirm: true }) },
    request(o) { o.success({ statusCode: 200, data: { code: 0, data: { id: 4 } } }) }
  }
  let queries = 0
  const fakeData = { getMemberTicketsPromise() {
    queries++
    return Promise.resolve([{ template_id: 24, code: 'BULKOLD', order_id: 10, valid: 1, used: 0, is_active: 1, shared: 0 }])
  } }
  for (const mode of ['order', 'rental']) {
    const page = loadPage('pages/admin/rent/rent_order_detail/rent_order_detail.js', fakeData)
    const order = { id: 700, member_id: 3, _allRentalsReturned: false, grantedCoupons: [],
      rentals: [{ id: 4, valid: 1, rentItems: [{ id: 8, status: '已发放' }] }] }
    page.setData({ order })
    page.getData = cb => { order._allRentalsReturned = true; cb() }
    page.refreshStatus = (rental, cb) => { order._allRentalsReturned = true; cb() }
    if (mode === 'order') page.onReturnAllOrder()
    else page.onReturnAllRental({ currentTarget: { dataset: { ridx: 0 } } })
    await settle(); await settle()
    assert.equal(page.data.couponRemindModal.show, true, mode)
    assert.equal(page.data.couponRemindModal.coupons[0].code, 'BULKOLD', mode)
    page.onUnload()
  }
  assert.equal(queries, 2)
})

test('养护取板的店长确认、照片和扫码入口均检查已有餐券', async t => {
  t.after(cleanupGlobals)
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk' } })
  global.wx = { showToast() {}, showLoading() {}, hideLoading() {}, showModal(o) { o.success({ confirm: true }) } }
  let queries = 0
  const order = { id: 50, member_id: 3, type: '养护', cares: [], availablePayments: [], availableRefunds: [], grantedCoupons: [] }
  const fakeData = {
    updateCareTaskStatusPromise() { return Promise.resolve({ id: 11, grantedCoupons: [] }) },
    uploadFilePromise() { return Promise.resolve({ id: 10 }) },
    setCarePickImagePromise() { return Promise.resolve() },
    getOrderByStaffPromise() { return Promise.resolve(order) },
    getMemberTicketsPromise() {
      queries++
      return Promise.resolve([{ template_id: 24, code: 'OLD', order_id: 9, valid: 1, used: 0, is_active: 1, shared: 0 }])
    }
  }
  for (const mode of ['master', 'photo', 'scan']) {
    const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', fakeData)
    page.setData({ orderId: 50, order, grantedCoupons: [], cares: [{ id: 11, _tasks: [{ id: 101, task_name: '发板' }] }] })
    const event = { currentTarget: { dataset: { cidx: 0 } }, detail: { file: { tempFilePath: 'tmp.jpg', type: 'image' } } }
    if (mode === 'master') page.onMasterFinish(event)
    else if (mode === 'photo') page.onPickPhotoRead(event)
    else { page._scan = { careId: 11 }; page._onScanResult({ stage: 'matched' }) }
    await settle(); await settle()
    assert.equal(page.data.couponRemindModal.show, true, mode)
    assert.equal(page.data.couponRemindModal.coupons[0].code, 'OLD', mode)
  }
  assert.equal(queries, 3)
})

test('会员餐券查询失败时仍展示本次新券并提示店员人工核对', async t => {
  t.after(cleanupGlobals)
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk' } })
  const toasts = []
  global.wx = { showToast(o) { toasts.push(o.title) }, showLoading() {}, hideLoading() {} }
  const newCoupon = { templateId: 16, code: 'NEW16', name: '老顾客券', bizType: '养护' }
  const order = { id: 50, member_id: 3, type: '养护', cares: [], availablePayments: [], availableRefunds: [], grantedCoupons: [newCoupon] }
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {
    veriCareFinishCodePromise() { return Promise.resolve({ grantedCoupons: [newCoupon] }) },
    getOrderByStaffPromise() { return Promise.resolve(order) },
    getMemberTicketsPromise() { return Promise.reject(new Error('offline')) }
  })
  page.setData({ orderId: 50, order, grantedCoupons: [], cares: [{ id: 11 }], veriCode: '123456' })
  page.onVeriCodeConfirm({ currentTarget: { dataset: { cidx: 0 } } })
  await settle(); await settle()
  assert.equal(page.data.couponRemindModal.show, true)
  assert.equal(page.data.couponRemindModal.coupons[0].code, 'NEW16')
  assert.ok(toasts.includes('餐券查询失败，请手动核对'))
})

test('payment_entry.wxml、care_pick_verify.wxml 与店员详情页 WXML 包含提醒弹窗', () => {
  const paymentWxml = fs.readFileSync(path.join(__dirname, '../pages/order/payment_entry.wxml'), 'utf8')
  assert.match(paymentWxml, /subscribeModal\.show/)
  assert.match(paymentWxml, /onAcceptSubscribe/)
  const pickWxml = fs.readFileSync(path.join(__dirname, '../pages/order/care_pick_verify.wxml'), 'utf8')
  assert.match(pickWxml, /恭喜获得餐券/)
  assert.match(pickWxml, /立即查看餐券/)
  const careDetailWxml = fs.readFileSync(path.join(__dirname, '../pages/admin/care/care_order_detail/care_order_detail.wxml'), 'utf8')
  assert.match(careDetailWxml, /<coupon-remind-modal/)
  const rentDetailWxml = fs.readFileSync(path.join(__dirname, '../pages/admin/rent/rent_order_detail/rent_order_detail.wxml'), 'utf8')
  assert.match(rentDetailWxml, /<coupon-remind-modal/)
})

test('care_order_list 与 new_rent_list 支持「赠」标签与按赠券筛选', () => {
  const careWxml = fs.readFileSync(path.join(__dirname, '../pages/admin/care/care_order_list.wxml'), 'utf8')
  const rentWxml = fs.readFileSync(path.join(__dirname, '../pages/admin/rent/new_rent_list.wxml'), 'utf8')
  assert.match(careWxml, /id="hasGrantedCoupon"/)
  assert.match(careWxml, /wx:if="\{\{item\.hasGrantedCoupon\}\}" class="tag tag--gift">赠</)
  assert.match(rentWxml, /id="hasGrantedCoupon"/)
  assert.match(rentWxml, /wx:if="\{\{item\.hasGrantedCoupon\}\}" class="tag tag--gift">赠</)

  const dataSrc = fs.readFileSync(path.join(__dirname, '../utils/data.js'), 'utf8')
  assert.match(dataSrc, /if \(hasGrantedCoupon != null\) \{ qUrl \+= '&hasGrantedCoupon=' \+ hasGrantedCoupon \}/)

  for (const [pageFile, optIdx] of [
    ['pages/admin/care/care_order_list.js', 6],
    ['pages/admin/rent/new_rent_list.js', 9]
  ]) {
    const pagedCalls = []
    global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
    global.wx = { showToast() {}, setNavigationBarTitle() {} }
    try {
      const page = loadPage(pageFile, {
        getRentOrdersByStaffPagedPromise: (...args) => {
          pagedCalls.push(args)
          return Promise.resolve({ items: [], total: 0 })
        }
      })
      assert.equal(page.data.queryOptions[optIdx].key, 'hasGrantedCoupon')
      page.setQueryOptions({ currentTarget: { id: 'hasGrantedCoupon' }, detail: { value: 'true' } })
      page.getData(1, 50)
      assert.equal(pagedCalls[0][32], true)

      page.setQueryOptions({ currentTarget: { id: 'hasGrantedCoupon' }, detail: { value: 'false' } })
      page.getData(1, 50)
      assert.equal(pagedCalls[1][32], false)

      page.setQueryOptions({ currentTarget: { id: 'hasGrantedCoupon' }, detail: { value: 'null' } })
      page.getData(1, 50)
      assert.equal(pagedCalls[2][32], null)
    } finally {
      cleanupGlobals()
    }
  }
})
