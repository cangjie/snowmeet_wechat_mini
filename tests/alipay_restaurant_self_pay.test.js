const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

const ALIPAY_ROOT = path.resolve(__dirname, '../../alipay_snowmeet')

function loadAlipayPage(relPath, fakeData) {
  let captured
  const dataPath = path.join(ALIPAY_ROOT, 'utils/data.js')
  const utilPath = path.join(ALIPAY_ROOT, 'utils/util.js')
  const oldData = require.cache[dataPath]
  const oldUtil = require.cache[utilPath]
  require.cache[dataPath] = { id: dataPath, filename: dataPath, loaded: true, exports: fakeData }
  require.cache[utilPath] = { id: utilPath, filename: utilPath, loaded: true, exports: {
    showAmount: n => '¥' + Number(n || 0).toFixed(2),
    formatDate: () => '2026-12-11',
    formatTimeStr: () => '14:10:00'
  } }
  const fullPath = path.join(ALIPAY_ROOT, relPath)
  const src = fs.readFileSync(fullPath, 'utf8')
  const mod = { exports: {} }
  const localRequire = id => require(id.startsWith('.') ? path.resolve(path.dirname(fullPath), id) : id)
  const sandbox = {
    Page: def => { captured = def },
    getApp: () => global.getApp(),
    my: new Proxy({}, { get: (_, k) => global.my[k] }),
    require: localRequire,
    module: mod,
    exports: mod.exports,
    console, setTimeout, clearTimeout, setInterval, clearInterval, Promise, Date, Math, Number, String, Boolean, Array, Object, JSON, RegExp, Error, encodeURIComponent, decodeURIComponent
  }
  try {
    vm.runInNewContext(src, sandbox, { filename: fullPath })
  } finally {
    if (oldData) require.cache[dataPath] = oldData; else delete require.cache[dataPath]
    if (oldUtil) require.cache[utilPath] = oldUtil; else delete require.cache[utilPath]
  }
  const page = Object.assign({}, captured)
  page.data = JSON.parse(JSON.stringify(captured.data || {}))
  page.setData = function (patch) { Object.assign(this.data, patch) }
  return page
}

test('支付宝餐饮自助收款：已匹配会员跳过手机号授权，输入金额后直接拉起支付宝支付并跳结果页', async () => {
  const calls = []; let redirect = ''; let paid = false
  global.getApp = () => ({ loginPromise: Promise.resolve(), globalData: { sessionKey: 'ali-sk', alipayUserId: 'ali-open-1' } })
  global.my = {
    showToast() {}, showLoading() {}, hideLoading() {},
    redirectTo(o) { redirect = o.url },
    tradePay(o) { calls.push(['tradePay', o.tradeNO]); paid = true; o.success && o.success({ resultCode: '9000' }) }
  }
  const page = loadAlipayPage('pages/restaurant_self_pay/index.js', {
    restaurantSelfPayScanPromise: async code => { calls.push(['scan', code]); return { stage: 'ready', hasMember: true } },
    restaurantSelfPayCustomerStatusPromise: async () => (paid ? { stage: 'paid', paymentId: 88, paymentSucceeded: true } : { stage: 'ready', hasMember: true }),
    restaurantSelfPaySubmitPromise: async (code, amt) => { calls.push(['submit', code, amt]); return { paymentId: 88, totalAmount: amt } },
    alipayPayByOrderPaymentPromise: async id => { calls.push(['alipayPay', id]); return { ali_trade_no: '20261211trade88' } }
  })
  page.onLoad({ code: 'rs_a123' }); page._waitDelay = 0
  await page.scan()
  assert.equal(page.data.stage, 'ready')
  assert.equal(page.data.phonePrompt, false)
  page.amountInput({ detail: { value: '18.5' } })
  await page.submit()
  assert.deepEqual(calls, [
    ['scan', 'rs_a123'],
    ['submit', 'rs_a123', 18.5],
    ['alipayPay', 88],
    ['tradePay', '20261211trade88']
  ])
  assert.equal(redirect, '/pages/payment_entry/index?paymentId=88')
  page.stop()
})

test('支付宝餐饮自助收款：未匹配会员弹出手机号授权，可跳过按散客支付；取消后可按原金额重试或改金额重提交', async () => {
  const calls = []; let redirect = ''; let attempt = 0; let paid = false
  global.getApp = () => ({ loginPromise: Promise.resolve(), globalData: { sessionKey: 'ali-sk' } })
  global.my = {
    showToast() {}, showLoading() {}, hideLoading() {},
    redirectTo(o) { redirect = o.url },
    tradePay(o) {
      attempt++
      if (attempt === 1) o.success && o.success({ resultCode: '6001' })
      else { paid = true; o.success && o.success({ resultCode: '9000' }) }
    }
  }
  const page = loadAlipayPage('pages/restaurant_self_pay/index.js', {
    restaurantSelfPayScanPromise: async () => ({ stage: 'ready', hasMember: false }),
    restaurantSelfPayCustomerStatusPromise: async () => (paid ? { stage: 'paid', paymentId: 100, paymentSucceeded: true } : { stage: 'payment', paymentId: 99, totalAmount: 12 }),
    restaurantSelfPaySubmitPromise: async (code, amt) => { calls.push(['submit', code, amt]); return { paymentId: amt === 12 ? 99 : 100, totalAmount: amt } },
    alipayPayByOrderPaymentPromise: async id => { calls.push(['alipayPay', id]); return { ali_trade_no: 'trade' + id } }
  })
  page.onLoad({ code: 'rs_aguest' }); page._waitDelay = 0
  await page.scan()
  assert.equal(page.data.phonePrompt, true)
  page.skipPhone()
  assert.equal(page.data.phonePrompt, false)
  page.amountInput({ detail: { value: '12' } })
  await page.submit()
  assert.equal(redirect, '')
  assert.equal(page.data.hasSubmitted, true)
  // 不改金额重试：复用 paymentId=99
  await page.submit()
  assert.deepEqual(calls, [['submit', 'rs_aguest', 12], ['alipayPay', 99], ['alipayPay', 99]])
  assert.equal(redirect, '/pages/payment_entry/index?paymentId=99')

  // 改金额后重新提交：生成新 paymentId=100 并支付
  redirect = ''; paid = false; attempt = 1
  page._leaving = false
  page.amountInput({ detail: { value: '15.5' } })
  await page.submit()
  assert.deepEqual(calls, [['submit', 'rs_aguest', 12], ['alipayPay', 99], ['alipayPay', 99], ['submit', 'rs_aguest', 15.5], ['alipayPay', 100]])
  assert.equal(redirect, '/pages/payment_entry/index?paymentId=100')
  page.stop()
})

test('支付宝 payment_entry 结果页：已支付订单不再调用 CheckPayerIdentity', async () => {
  let checks = 0
  global.getApp = () => ({ loginPromise: Promise.resolve(), globalData: { sessionKey: 'ali-sk', alipayUserId: 'ali-open-1' } })
  global.my = { showToast() {}, showLoading() {}, hideLoading() {} }
  const page = loadAlipayPage('pages/payment_entry/index.js', {
    getOrderFromPaymentByCustomerPromise: undefined,
    getOrderFromPaymentByCustomer: async () => ({
      id: 1, type: '餐饮', shop: '多呆一会儿吧', code: 'CY-1', biz_date: '2026-12-11T14:00:00',
      orderStatus: '支付成功', paidAmount: 18.5, paying_amount: 0,
      payments: [{ id: 88, status: '支付成功', valid: 1, pay_method: '支付宝', amount: 18.5 }],
      restaurantLines: []
    }),
    checkPayerIdentityPromise: async () => { checks++; return { status: 'error' } }
  })
  page.onLoad({ paymentId: '88' })
  page.onShow()
  await new Promise(r => setTimeout(r, 20))
  assert.equal(page.data.order.payStatus, '支付成功')
  assert.equal(checks, 0)
})