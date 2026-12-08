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
test('测试订单勾选确认后立即保存，旧轮询不会覆盖结果', async () => {
  let resolveSave; let modal; const calls = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { member: { cell: '13800000000' } } })
  global.wx = { showToast() {}, showModal(o) { modal = o } }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', { setTestOrder: (id, value) => {
    calls.push([id, value]); return new Promise(resolve => { resolveSave = resolve })
  } })
  page.onLoad({ id: '9' }); page.apply({ isTest: false, testLocked: false })
  page.onTestChange({ detail: { value: ['test'] } }); assert.equal(page.data.isTest, false)
  modal.success({ confirm: true }); assert.equal(page.data.testBusy, true)
  page.apply({ isTest: false }, 0); assert.equal(page.data.isTest, true)
  resolveSave({ isTest: true, testLocked: false }); await settle()
  assert.deepEqual(calls, [[9, true]]); assert.equal(page.data.isTest, true); assert.equal(page.data.testBusy, false)
  page.apply({ isTest: false }, 0); assert.equal(page.data.isTest, true)
})
test('取消勾选确认或保存失败不会把订单标成测试', async () => {
  let modal; let calls = 0
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { member: { cell: '13800000000' } } })
  global.wx = { showToast() {}, showModal(o) { modal = o } }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', { setTestOrder: async () => { calls++; throw new Error('network') } })
  page.onLoad({ id: '9' }); page.apply({ isTest: false })
  page.onTestChange({ detail: { value: ['test'] } }); modal.success({ confirm: false })
  assert.equal(calls, 0); assert.equal(page.data.isTest, false)
  page.onTestChange({ detail: { value: ['test'] } }); modal.success({ confirm: true }); await settle()
  assert.equal(calls, 1); assert.equal(page.data.isTest, false); assert.equal(page.data.testBusy, false)
})
test('默认勾选的测试订单可以取消并保存', async () => {
  const calls = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {} }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', { setTestOrder: async (id, value) => {
    calls.push([id, value]); return { isTest: value, testLocked: false }
  } })
  page.onLoad({ id: '9' }); page.apply({ isTest: true, testLocked: false })
  await page.onTestChange({ detail: { value: [] } })
  assert.deepEqual(calls, [[9, false]]); assert.equal(page.data.isTest, false)
})
test('先选多桌时第一桌等待总额，其余桌为零，并保存默认分配方式', async () => {
  let saved
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {} }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', { tables: async (id, tables, mode) => {
    saved = { id, tables, mode }; return { tablesSelected: true, tables, allocationMode: mode, stage: 'ready', totalAmount: null }
  } })
  page.onLoad({ id: '9' }); page.areaTap(tap({ area: '厅' })); page.numberTap(tap({ number: 1 })); page.numberTap(tap({ number: 2 }))
  assert.deepEqual(page.data.tables.map(t => t.amount), ['', '0'])
  await page.confirm()
  assert.deepEqual(saved, { id: 9, tables: [{ tableNo: '厅1', amount: null }, { tableNo: '厅2', amount: 0 }], mode: 'first' })
  page.apply({ tablesSelected: true, allocationMode: 'first', stage: 'payment', totalAmount: 45.5, tables: [{ tableNo: '厅1', amount: 45.5 }, { tableNo: '厅2', amount: 0 }] })
  assert.deepEqual(page.data.tables.map(t => t.amount), ['45.5', '0'])
})
test('顾客已填金额时首桌默认全额，手工分配不被轮询覆盖且合计须一致', async () => {
  let saved; let toast = ''
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast(o) { toast = o.title } }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', { tables: async (id, tables, mode) => {
    saved = { tables, mode }; return { tablesSelected: true, tables, allocationMode: mode, totalAmount: 100 }
  } })
  page.onLoad({ id: '9' }); page.apply({ totalAmount: 100 }); page.areaTap(tap({ area: '厅' }))
  page.numberTap(tap({ number: 1 })); page.numberTap(tap({ number: 2 }))
  assert.deepEqual(page.data.tables.map(t => t.amount), ['100', '0'])
  page.amountInput({ currentTarget: { dataset: { index: 1 } }, detail: { value: '30' } })
  page.apply({ totalAmount: 100, tablesSelected: false })
  assert.deepEqual(page.data.tables.map(t => t.amount), ['100', '30'])
  await page.confirm(); assert.match(toast, /合计/); assert.equal(saved, undefined)
  page.amountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '70' } })
  await page.confirm()
  assert.equal(saved.mode, 'manual'); assert.deepEqual(saved.tables.map(t => t.amount), [70, 30])
})
test('编辑默认桌号时顾客填入金额，首桌随之更新；删除首桌后顺延', () => {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {} }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', {})
  page.onLoad({ id: '9' }); page.areaTap(tap({ area: '厅' })); page.numberTap(tap({ number: 1 })); page.numberTap(tap({ number: 2 }))
  page.apply({ totalAmount: 20.25, tablesSelected: false })
  assert.deepEqual(page.data.tables.map(t => t.amount), ['20.25', '0'])
  page.remove(tap({ index: 0 }))
  assert.deepEqual(page.data.tables, [{ tableNo: '厅2', amount: '20.25' }])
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
test('店员选桌后点本单 0 元：确认后保存桌号、生成 0 元单并进入订单详情', async () => {
  const calls = [], redirects = []; let confirm = false
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, showModal(o) { o.success({ confirm }) }, redirectTo(o) { redirects.push(o.url) } }
  const view = { tablesSelected: true, allocationMode: 'first', tables: [{ tableNo: '厅1', amount: null }, { tableNo: '厅2', amount: 0 }] }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', {
    tables: async (id, tables, mode) => { calls.push(['tables', tables, mode]); return { ...view, stage: 'ready', totalAmount: null } },
    free: async id => { calls.push(['free', id]); return { ...view, stage: 'free', free: true, totalAmount: 0, orderId: 88, orderReady: true, tablesApplied: true } }
  })
  page.onLoad({ id: '9' }); page.areaTap(tap({ area: '厅' })); page.numberTap(tap({ number: 1 })); page.numberTap(tap({ number: 2 }))
  await page.freeOrder()
  assert.deepEqual(calls, []); assert.equal(page.data.busy, false)
  confirm = true
  await page.freeOrder()
  assert.deepEqual(calls, [['tables', [{ tableNo: '厅1', amount: null }, { tableNo: '厅2', amount: 0 }], 'first'], ['free', 9]])
  assert.deepEqual(redirects, ['/pages/restaurant/order_detail/index?id=88'])
})
test('已确认桌号后点本单 0 元不重复保存；顾客已提交金额时不能改 0 元', async () => {
  const calls = []; let modal
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, showModal(o) { modal = o }, redirectTo() {} }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', {
    tables: async () => { calls.push('tables'); return {} }, free: async () => { calls.push('free'); return {} }
  })
  page.onLoad({ id: '9' })
  page.apply({ stage: 'ready', tablesSelected: true, allocationMode: 'first', totalAmount: null, tables: [{ tableNo: '厅1', amount: null }] })
  const first = page.freeOrder(); modal.success({ confirm: true }); await first
  assert.deepEqual(calls, ['free'])
  const second = page.freeOrder()
  page.apply({ stage: 'payment', tablesSelected: true, totalAmount: 30, tables: [{ tableNo: '厅1', amount: 30 }] })
  modal.success({ confirm: true }); await second
  modal = undefined; await page.freeOrder()
  assert.deepEqual(calls, ['free']); assert.equal(modal, undefined)
})
test('店员确认 0 元后，顾客页显示无需支付并停止轮询', async () => {
  let redirect = ''
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, redirectTo(o) { redirect = o.url } }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', {
    scan: async () => ({ stage: 'waiting_tables', hasPhone: false }),
    customer: async () => ({ stage: 'free', free: true, totalAmount: 0, paymentId: null, hasPhone: false })
  })
  page.onLoad({ code: 'rs_vfree' }); await page.scan()
  assert.equal(page.data.phonePrompt, true)
  await page.poll()
  assert.equal(page.data.stage, 'free'); assert.equal(page.data.phonePrompt, false)
  assert.equal(page._timer, null); assert.equal(redirect, '')
})
