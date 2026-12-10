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

test('care_order_detail: 正常发板发放餐券后弹窗提醒店员，取消发板或重复刷新不重复弹', async t => {
  t.after(cleanupGlobals)
  const modals = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', requestPrefix: 'https://api.example/api/' } })
  global.wx = {
    showToast() {},
    showModal(o) { modals.push(o) }
  }
  const fakeData = {
    veriCareFinishCodePromise() {
      return Promise.resolve({
        id: 11,
        foodVoucher: { granted: true, code: '123456789', name: '多呆一会儿吧餐券' }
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
        foodVoucher: { granted: true, code: '123456789', name: '多呆一会儿吧餐券' }
      })
    }
  }
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', fakeData)
  page.setData({
    orderId: 50,
    order: { id: 50, foodVoucher: { granted: false } },
    cares: [{ id: 11, _tasks: [{ id: 101, task_name: '发板', status: '未开始' }] }],
    veriCode: '654321'
  })
  page.onVeriCodeConfirm({ currentTarget: { dataset: { cidx: 0 } } })
  await settle()
  assert.equal(modals.length, 1)
  assert.equal(modals[0].title, '已发放餐券，请告知顾客')
  assert.match(modals[0].content, /123456789/)

  // 取消发板不弹窗
  const beforeCancelCount = modals.length
  page.setData({
    order: { id: 50, foodVoucher: { granted: false } },
    cares: [{ id: 11, _cancelMode: true, _cancelReason: '顾客取消', _tasks: [{ id: 101, task_name: '发板', status: '未开始' }] }],
    veriCode: '654321'
  })
  page._alertedFoodVoucherCode = null
  page.onVeriCodeConfirm({ currentTarget: { dataset: { cidx: 0 } } })
  await settle()
  assert.equal(modals.length, beforeCancelCount)
})

test('rent_order_detail: 退押金即时发券与微信异步确认轮询均弹窗提醒店员', async t => {
  const modals = []
  let pollCalls = 0
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = {
    showToast() {},
    showLoading() {},
    hideLoading() {},
    showModal(o) { modals.push(o) }
  }

  let currentOrder = {
    id: 700,
    type: '租赁',
    shop: '万龙服务中心',
    foodVoucher: { granted: false, pending: true }
  }
  const fakeData = {
    refundPromise() { return Promise.resolve(currentOrder) },
    getOrderFoodVoucherStatusPromise() {
      pollCalls++
      if (pollCalls === 1) {
        return Promise.resolve({ granted: false, pending: true })
      }
      return Promise.resolve({ granted: true, pending: false, code: 'RENT77889', name: '多呆一会儿吧餐券' })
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
  page.setData({ order: { id: 700, type: '租赁', foodVoucher: { granted: false, pending: false } } })
  page._submitRefunds([{ payment_id: 1, amount: 200, reason: '租赁退押金' }])
  await settle()
  // 微信退款 pending=true 尚未弹窗，正在轮询
  assert.equal(modals.length, 0)

  await new Promise(r => setTimeout(r, 80))
  assert.equal(modals.length, 1)
  assert.equal(modals[0].title, '已发放餐券，请告知顾客')
  assert.match(modals[0].content, /RENT77889/)
  assert.equal(page.data.order.foodVoucher.code, 'RENT77889')
})

test('payment_entry.wxml 和页面文案包含订阅与餐券提示节点', () => {
  const paymentWxml = fs.readFileSync(path.join(__dirname, '../pages/order/payment_entry.wxml'), 'utf8')
  assert.match(paymentWxml, /subscribeModal\.show/)
  assert.match(paymentWxml, /onAcceptSubscribe/)
  const pickWxml = fs.readFileSync(path.join(__dirname, '../pages/order/care_pick_verify.wxml'), 'utf8')
  assert.match(pickWxml, /恭喜获得餐券/)
  assert.match(pickWxml, /立即查看餐券/)
})
