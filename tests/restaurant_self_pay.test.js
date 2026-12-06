const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle, tap } = require('./reception_harness.js')
const apiPath = require.resolve('../pages/restaurant/self_pay_api.js')
function pageWithApi(file, fake) {
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: fake }
  try { return loadPage(file, {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
}
test('新版出码和扫码请求都带并行流程版本', async () => {
  const utilPath = require.resolve('../utils/util.js')
  const original = require.cache[utilPath]
  const calls = []
  global.getApp = () => ({ globalData: { requestPrefix: 'https://example.test/api/', sessionKey: 'sk' } })
  require.cache[utilPath] = { id: utilPath, filename: utilPath, loaded: true, exports: {
    performWebRequest: async (url, body) => { calls.push({ url, body }); return {} }
  } }
  delete require.cache[apiPath]
  try {
    const api = require(apiPath)
    await api.create(); await api.scan('rs_vtest')
    assert.deepEqual(calls.map(x => x.body), [{ flowVersion: 2 }, { code: 'rs_vtest', flowVersion: 2 }])
  } finally {
    delete require.cache[apiPath]
    if (original) require.cache[utilPath] = original
    else delete require.cache[utilPath]
  }
})
test('管理员菜单餐饮分组首项进入自助收款，接待页不再显示入口', () => {
  let target
  global.getApp = () => ({ globalData: {} })
  global.wx = { navigateTo(o) { target = o.url } }
  const page = loadPage('pages/admin/admin.js', {})
  page.nav({ currentTarget: { id: 'restaurant_self_pay' } })
  assert.equal(target, '/pages/restaurant/self_pay_staff/index')
  const admin = fs.readFileSync(path.join(__dirname, '../pages/admin/admin.wxml'), 'utf8')
  const section = admin.match(/<mp-cells\s+title="餐饮"\s*>([\s\S]*?)<\/mp-cells>/)[1]
  assert.equal(section.match(/<mp-cell\s+id="([^"]+)"/)[1], 'restaurant_self_pay')
  const reception = fs.readFileSync(path.join(__dirname, '../pages/admin/reception/recept_scan.wxml'), 'utf8')
  assert.doesNotMatch(reception, /onRestaurantSelfPay/)
})
test('新餐饮码复用接待码落地页并跳转顾客支付页', () => {
  let url = ''
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { redirectTo(o) { url = o.url } }
  const page = loadPage('pages/order/recept_checkin.js', {})
  page.onLoad({ q: encodeURIComponent('https://mini.snowmeet.top/mapp/recept_checkin?code=rs_test') })
  assert.equal(url, '/pages/restaurant/self_pay_customer/index?code=rs_test')
  assert.equal(page._leaving, true)
})
test('顾客不等桌号即可输入总额付款，轮询不覆盖输入', async () => {
  const submitted = []; let redirect = ''
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, redirectTo(o) { redirect = o.url } }
  const fake = { scan: async () => ({ stage: 'waiting_tables', hasPhone: false }),
    customer: async () => ({ stage: 'waiting_tables', hasPhone: false }),
    submit: async (code, amount) => { submitted.push([code, amount]); return { paymentId: 18 } } }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', fake)
  page.onLoad({ code: 'rs_test' }); await page.scan()
  assert.equal(page.data.phonePrompt, true); page.skipPhone()
  assert.equal(page.data.stage, 'ready')
  page.amountInput({ detail: { value: '25.5' } })
  await page.poll(); assert.equal(page.data.amount, '25.5')
  await page.submit()
  assert.deepEqual(submitted, [['rs_test', 25.5]]); assert.equal(redirect, '/pages/order/payment_entry?paymentId=18&autoPay=1')
  page.stop()
})
test('扫码版本不一致时，顾客看到需要更新的原因', async () => {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {} }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', {
    scan: async () => { throw '双方小程序版本不一致，请更新后重新扫码' }
  })
  page.onLoad({ code: 'rs_legacy' }); await page.scan()
  assert.equal(page.data.stage, 'error')
  assert.match(page.data.message, /版本不一致/)
})
test('店员可以多选桌号，逐桌填写金额', async () => {
  let saved
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {} }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', { tables: async (id, tables) => { saved = { id, tables }; return { tablesSelected: true, tables, stage: 'ready' } } })
  page.onLoad({ id: '9' }); page.areaTap(tap({ area: '厅' })); page.numberTap(tap({ number: 1 })); page.numberTap(tap({ number: 2 }))
  page.amountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '20.25' } })
  page.amountInput({ currentTarget: { dataset: { index: 1 } }, detail: { value: '30' } })
  await page.confirm()
  assert.deepEqual(saved, { id: 9, tables: [{ tableNo: '厅1', amount: 20.25 }, { tableNo: '厅2', amount: 30 }] })
})
test('店员只在桌号已关联且支付成功后自动进入订单详情', () => {
  const redirects = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, redirectTo(o) { redirects.push(o.url) } }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', {})
  page.onLoad({ id: '9' })
  page.apply({ stage: 'payment', orderId: 66, paymentSucceeded: true, orderReady: true, tablesSelected: false, tablesApplied: false })
  assert.deepEqual(redirects, [])
  page.apply({ stage: 'paid', orderId: 66, paymentSucceeded: true, orderReady: true, tablesSelected: true, tablesApplied: false, allocationError: '各桌金额不一致', tables: [{ tableNo: '厅1', amount: 30 }] })
  assert.deepEqual(redirects, []); assert.equal(page.data.allocationError, '各桌金额不一致')
  page.apply({ stage: 'paid', orderId: 66, paymentSucceeded: true, orderReady: true, tablesSelected: true, tablesApplied: true, tables: [{ tableNo: '厅1', amount: 30 }] })
  page.apply({ stage: 'paid', orderId: 66, paymentSucceeded: true, orderReady: true, tablesSelected: true, tablesApplied: true })
  assert.deepEqual(redirects, ['/pages/restaurant/order_detail/index?id=66'])
})
test('先选桌时等待支付及订单处理完成再跳转', () => {
  const redirects = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, redirectTo(o) { redirects.push(o.url) } }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', {})
  page.onLoad({ id: '10' })
  const state = { stage: 'payment', orderId: 77, tablesSelected: true, tablesApplied: true, tables: [{ tableNo: '卡1', amount: 40 }] }
  page.apply({ ...state, paymentSucceeded: false, orderReady: false })
  page.apply({ ...state, paymentSucceeded: true, orderReady: false })
  assert.deepEqual(redirects, [])
  page.apply({ ...state, paymentSucceeded: true, orderReady: true })
  assert.deepEqual(redirects, ['/pages/restaurant/order_detail/index?id=77'])
})
