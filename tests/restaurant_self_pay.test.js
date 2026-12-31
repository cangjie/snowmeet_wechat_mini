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
    await api.create([{ tableNo: '散台', amount: null }], 'first', 88.5); await api.scan('rs_vtest')
    assert.deepEqual(calls.map(x => x.body), [{ flowVersion: 2, tables: [{ tableNo: '散台', amount: null }], allocationMode: 'first', billAmount: 88.5 },
      { code: 'rs_vtest', flowVersion: 2 }])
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
test('顾客不等桌号即可输入总额并直接拉起微信支付，支付成功后跳结果页；轮询不覆盖输入', async () => {
  const submitted = [], wechatPayCalls = [], reqPayCalls = []; let redirect = ''; let paid = false
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = {
    showToast() {}, showLoading() {}, hideLoading() {},
    redirectTo(o) { redirect = o.url },
    requestPayment(o) { reqPayCalls.push(o); paid = true; o.success && o.success({ errMsg: 'requestPayment:ok' }) }
  }
  const fake = { scan: async () => ({ stage: 'waiting_tables', hasPhone: false }),
    customer: async () => (paid ? { stage: 'paid', paymentId: 18, paymentSucceeded: true } : { stage: 'waiting_tables', hasPhone: false }),
    submit: async (code, amount) => { submitted.push([code, amount]); return { paymentId: 18, totalAmount: amount } },
    wechatPay: async id => { wechatPayCalls.push(id); return { nonce: 'n1', prepay_id: 'pp1', sign: 's1', timestamp: '123' } } }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', fake)
  page.onLoad({ code: 'rs_test' }); page._waitDelay = 0; await page.scan()
  assert.equal(page.data.phonePrompt, true); page.skipPhone()
  assert.equal(page.data.stage, 'ready')
  page.amountInput({ detail: { value: '25.5' } })
  await page.poll(); assert.equal(page.data.amount, '25.5')
  await page.submit()
  assert.deepEqual(submitted, [['rs_test', 25.5]])
  assert.deepEqual(wechatPayCalls, [18])
  assert.equal(reqPayCalls.length, 1)
  assert.deepEqual({ nonceStr: reqPayCalls[0].nonceStr, package: reqPayCalls[0].package, paySign: reqPayCalls[0].paySign, timeStamp: reqPayCalls[0].timeStamp, signType: reqPayCalls[0].signType },
    { nonceStr: 'n1', package: 'prepay_id=pp1', paySign: 's1', timeStamp: '123', signType: 'MD5' })
  assert.equal(redirect, '/pages/order/payment_entry?paymentId=18')
  page.stop()
})
test('顾客取消微信支付后留在原页并默认原金额，不改金额直接重试不重复建单，改金额后重新提交支付', async () => {
  const submitted = [], wechatPayCalls = []; let redirect = ''; let attempt = 0; let paid = false
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = {
    showToast() {}, showLoading() {}, hideLoading() {},
    redirectTo(o) { redirect = o.url },
    requestPayment(o) {
      attempt++
      if (attempt === 1) { o.fail && o.fail({ errMsg: 'requestPayment:fail cancel' }) }
      else { paid = true; o.success && o.success({ errMsg: 'requestPayment:ok' }) }
    }
  }
  const fake = { scan: async () => ({ stage: 'ready', hasPhone: true }),
    customer: async () => (paid ? { stage: 'paid', paymentId: 19, paymentSucceeded: true } : { stage: 'payment', paymentId: 18, totalAmount: 25.5, paymentSucceeded: false }),
    submit: async (code, amount) => { submitted.push([code, amount]); return { paymentId: amount === 25.5 ? 18 : 19, totalAmount: amount } },
    wechatPay: async id => { wechatPayCalls.push(id); return { nonce: 'n', prepay_id: 'pp', sign: 's', timestamp: '1' } } }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', fake)
  page.onLoad({ code: 'rs_retry' }); page._waitDelay = 0; await page.scan()
  page.amountInput({ detail: { value: '25.5' } })
  await page.submit()
  assert.equal(redirect, '')
  assert.equal(page.data.hasSubmitted, true)
  assert.equal(page.data.busy, false)
  // 不改金额直接重试：复用 paymentId=18
  await page.submit()
  assert.deepEqual(submitted, [['rs_retry', 25.5]])
  assert.deepEqual(wechatPayCalls, [18, 18])
  assert.equal(redirect, '/pages/order/payment_entry?paymentId=18')

  // 改金额后重新提交：生成新 paymentId=19 并支付
  redirect = ''; paid = false; attempt = 1
  page._leaving = false
  page.amountInput({ detail: { value: '30' } })
  await page.poll()
  assert.equal(page.data.amount, '30')
  await page.submit()
  assert.deepEqual(submitted, [['rs_retry', 25.5], ['rs_retry', 30]])
  assert.deepEqual(wechatPayCalls, [18, 18, 19])
  assert.equal(redirect, '/pages/order/payment_entry?paymentId=19')
  page.stop()
})
test('重扫码恢复：未支付订单留在原页默认显示上次金额且可修改，不自动拉起支付；已支付订单直接跳结果页', async () => {
  const wechatPayCalls = []; let redirect = ''; let status = { stage: 'payment', paymentId: 18, totalAmount: 30, paymentSucceeded: false }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, redirectTo(o) { redirect = o.url } }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', {
    scan: async () => status,
    customer: async () => status,
    wechatPay: async id => { wechatPayCalls.push(id); return {} }
  })
  page.onLoad({ code: 'rs_resume' }); await page.scan()
  assert.equal(page.data.stage, 'ready')
  assert.equal(page.data.amount, '30')
  assert.equal(page.data.hasSubmitted, true)
  assert.equal(page.data.phonePrompt, false)
  assert.deepEqual(wechatPayCalls, [])
  assert.equal(redirect, '')
  status = { stage: 'paid', paymentId: 18, totalAmount: 30, paymentSucceeded: true }
  await page.poll()
  assert.equal(redirect, '/pages/order/payment_entry?paymentId=18')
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

test('出码页：默认微信收款，切换支付宝收款后重新出码并更新提示；已扫码则进等待页', async () => {
  const createCalls = []
  const { page, redirects } = staffPage({ create: async (tables, mode, bill, channel) => {
    createCalls.push(channel)
    return { id: channel === 'alipay' ? 5 : 4, qrText: channel === 'alipay' ? 'alipays://ali' : 'https://wx' }
  } })
  page.onLoad(); page.areaTap(tap({ area: '厅' })); await page.numberTap(tap({ number: 2 }))
  page.billInput({ detail: { value: '0.01' } }); await page.billDone()
  assert.equal(page.data.payChannel, 'wechat')
  assert.match(page.data.message, /微信扫码/)
  await page.channelTap(tap({ channel: 'alipay' }))
  assert.equal(page.data.payChannel, 'alipay')
  assert.match(page.data.message, /支付宝扫码/)
  assert.deepEqual(createCalls, ['wechat', 'wechat', 'alipay'])

  const scanned = staffPage({ staff: async () => ({ id: 4, stage: 'ready', tablesSelected: true }) })
  scanned.page.onLoad(); scanned.page.areaTap(tap({ area: '厅' })); await scanned.page.numberTap(tap({ number: 2 }))
  await scanned.page.channelTap(tap({ channel: 'alipay' }))
  assert.deepEqual(scanned.redirects, ['/pages/restaurant/self_pay_tables/index?id=5'])
})
const staffPages = []
// 用例中途失败时也要停掉轮询定时器，否则测试进程退不出来
test.afterEach(() => staffPages.splice(0).forEach(page => page.pause()))
function staffPage(fake, bill = '88') {
  const calls = [], redirects = [], toasts = []
  let nextId = 4
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://example.test/api/' } })
  global.wx = { showToast(o) { toasts.push(o.title) }, redirectTo(o) { redirects.push(o.url) } }
  const page = pageWithApi('pages/restaurant/self_pay_staff/index.js', {
    create: async (tables, mode, billAmount) => { calls.push(['create', tables[0].tableNo, mode, tables, billAmount]); nextId++; return { id: nextId, qrText: 'q' + nextId, tablesSelected: true } },
    staff: async () => ({ stage: 'waiting_scan', tablesSelected: true }),
    tables: async (id, tables, mode) => { calls.push(['tables', id, tables, mode]); return { stage: 'ready', tablesSelected: true } },
    ...fake
  })
  page.onLoad()
  const typeBill = value => page.billInput({ detail: { value } })
  typeBill(bill)
  staffPages.push(page)
  const area = name => page.areaTap(tap({ area: name }))
  const number = n => page.numberTap(tap({ number: n }))
  return { page, calls, redirects, toasts, area, number, typeBill, created: () => calls.filter(c => c[0] === 'create').map(c => c[1]),
    bills: () => calls.filter(c => c[0] === 'create').map(c => c[4]) }
}
test('只点区域不出码，点了号码立即出码', async () => {
  const { page, calls, area, number } = staffPage()
  page.onShow(); area('厅'); await settle()
  assert.deepEqual(calls, []); assert.deepEqual(page.data.tables, [])
  await number(3)
  assert.deepEqual(calls, [['create', '厅3', 'first', [{ tableNo: '厅3', amount: null }], 88]])
  assert.deepEqual(page.data.tables, [{ tableNo: '厅3' }]); assert.match(page.data.qr, /q5/)
  await number(3); assert.equal(calls.length, 1)
  page.stop()
})
test('换号码重新出码，只保留一个桌号；换区域先撤掉旧码', async () => {
  const { page, area, number, created } = staffPage()
  area('厅'); await number(1); await number(2)
  assert.deepEqual(created(), ['厅1', '厅2']); assert.deepEqual(page.data.tables, [{ tableNo: '厅2' }]); assert.match(page.data.qr, /q6/)
  area('卡'); await settle()
  assert.deepEqual(page.data.tables, []); assert.equal(page.data.qr, ''); assert.equal(page._timer, null)
  assert.deepEqual(created(), ['厅1', '厅2'])
  await number(1); assert.deepEqual(created(), ['厅1', '厅2', '卡1'])
  page.stop()
})
test('散台点一下就出码；自定义桌号点确定出码', async () => {
  const { page, area, created } = staffPage()
  assert.equal(page.data.areas[page.data.areas.length - 1], '自定义')
  await area('散台')
  assert.deepEqual(created(), ['散台']); assert.deepEqual(page.data.tables, [{ tableNo: '散台' }])
  area('自定义'); await settle(); assert.deepEqual(page.data.tables, [])
  page.customInput({ detail: { value: ' 露台A ' } }); await page.addCustom(); await page.addCustom()
  assert.deepEqual(created(), ['散台', '露台A'])
  await area('散台'); assert.deepEqual(created(), ['散台', '露台A', '散台'])
  page.stop()
})
test('连续快速换桌号时只显示最后一次的二维码', async () => {
  const pending = []
  const { page, area, number } = staffPage({ create: tables => new Promise(resolve => pending.push({ tableNo: tables[0].tableNo, resolve })) })
  area('厅'); const first = number(1); await settle(); const second = number(2); await settle()
  pending[1].resolve({ id: 12, qrText: 'second' }); pending[0].resolve({ id: 11, qrText: 'first' })
  await first; await second
  assert.equal(page._id, 12); assert.match(page.data.qr, /second/); assert.deepEqual(page.data.tables, [{ tableNo: '厅2' }])
  page.stop()
})
test('换桌号时顾客刚扫了旧码，进旧码的等待页，不再出新码', async () => {
  const { redirects, toasts, area, number, created } = staffPage({ staff: async () => ({ stage: 'ready', tablesSelected: true }) })
  area('厅'); await number(1); await number(2)
  assert.deepEqual(redirects, ['/pages/restaurant/self_pay_tables/index?id=5']); assert.deepEqual(created(), ['厅1'])
  assert.match(toasts[0], /扫旧码/)
})
test('顾客扫码后进等待支付页，已付完则直接进订单详情', async () => {
  let view = { stage: 'waiting_scan', tablesSelected: true }
  const first = staffPage({ staff: async () => view })
  await first.area('散台'); await first.page.poll(first.page._version); assert.deepEqual(first.redirects, [])
  view = { stage: 'ready', tablesSelected: true }
  await first.page.poll(first.page._version)
  assert.deepEqual(first.redirects, ['/pages/restaurant/self_pay_tables/index?id=5']); assert.equal(first.page._timer, null)
  const second = staffPage({ staff: async () => ({ stage: 'paid', tablesSelected: true, tablesApplied: true, paymentSucceeded: true, orderReady: true, orderId: 91 }) })
  await second.area('散台'); await second.page.poll(second.page._version)
  assert.deepEqual(second.redirects, ['/pages/restaurant/order_detail/index?id=91'])
})
test('后端没存下出码时的桌号，扫码后补存', async () => {
  const { page, calls, redirects, area } = staffPage({ staff: async () => ({ stage: 'waiting_tables', tablesSelected: false }) })
  await area('散台'); await page.poll(page._version)
  assert.deepEqual(calls[1], ['tables', 5, [{ tableNo: '散台', amount: null }], 'first'])
  assert.deepEqual(redirects, ['/pages/restaurant/self_pay_tables/index?id=5'])
})
test('二维码过期按原桌号重新出码', async () => {
  const { page, area, created } = staffPage({ staff: async () => ({ stage: 'expired' }) })
  await area('散台'); await page.poll(page._version); await settle()
  assert.deepEqual(created(), ['散台', '散台'])
  page.stop()
})
test('带号码的在前，单独的桌按拼音在后，散台、自定义排最后', () => {
  const { page } = staffPage()
  assert.deepEqual(page.data.areas, ['厅', '卡', '包', '散', '教室', '前门桌', '后门桌', '后门冷柜', '咖啡吧台', '披萨吧台', '前门冷柜', 'VIP', '散台', '自定义'])
})
test('账单金额必填：只选桌号不出码，填完金额立即出码', async () => {
  const { page, area, typeBill, created, bills } = staffPage({}, '')
  await area('散台'); await page.onShow(); await settle()
  assert.deepEqual(created(), []); assert.equal(page.data.issued, ''); assert.equal(page.data.loading, false)
  typeBill('188.5'); assert.deepEqual(created(), [])
  await page.billDone(); await page.billDone()
  assert.deepEqual(created(), ['散台']); assert.deepEqual(bills(), [188.5]); assert.equal(page.data.issued, '188.5'); assert.match(page.data.qr, /q5/)
  page.stop()
})
test('先填金额后选桌也立即出码；0 元账单可以记', async () => {
  const { page, area, bills } = staffPage({}, '0')
  assert.equal(page.billDone(), undefined)
  await area('散台'); assert.deepEqual(bills(), [0]); assert.equal(page.data.issued, '0')
  page.stop()
})
test('改金额重新出码；清空或格式不对时撤掉旧码', async () => {
  const { page, area, typeBill, bills } = staffPage()
  await area('散台')
  typeBill('99'); await page.billDone()
  assert.deepEqual(bills(), [88, 99]); assert.match(page.data.qr, /q6/)
  for (const bad of ['', '1.234', '-1', 'abc']) {
    typeBill('99'); await page.billDone()
    typeBill(bad); await page.billDone()
    assert.equal(page.data.qr, '', bad); assert.equal(page.data.issued, '', bad); assert.equal(page._timer, null, bad)
  }
  assert.ok(bills().every(value => value === 88 || value === 99))
  page.stop()
})
test('改金额时顾客刚扫了旧码，提示金额没改成并进等待页', async () => {
  const { page, redirects, toasts, area, typeBill, created } = staffPage({ staff: async () => ({ stage: 'ready', tablesSelected: true }) })
  await area('散台'); typeBill('99'); await page.billDone()
  assert.deepEqual(redirects, ['/pages/restaurant/self_pay_tables/index?id=5']); assert.deepEqual(created(), ['散台'])
  assert.match(toasts[0], /金额没改成/)
})

function waitingPage(fake = {}) {
  const modals = [], redirects = []; let buzz = 0
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, showModal(o) { modals.push(o) }, vibrateLong() { buzz++ }, redirectTo(o) { redirects.push(o.url) } }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', fake)
  page.onLoad({ id: '9' })
  return { page, modals, redirects, buzz: () => buzz }
}
const paidView = { stage: 'paid', orderId: 66, paymentSucceeded: true, orderReady: true, tablesSelected: true, tablesApplied: true,
  tables: [{ tableNo: '厅1', amount: 100 }], billAmount: 188, totalAmount: 100 }
test('顾客金额少于账单：提醒一次并震动，支付后停在本页，手动才进订单', () => {
  const { page, modals, redirects, buzz } = waitingPage()
  page.apply({ ...paidView, stage: 'payment', paymentSucceeded: false, orderReady: false })
  assert.deepEqual(page.data.short, { bill: '188.00', amount: '100.00', diff: '88.00' })
  assert.equal(modals.length, 1); assert.match(modals[0].content, /少 ¥88\.00/); assert.equal(buzz(), 1)
  page.apply(paidView); page.apply(paidView)
  assert.equal(modals.length, 1); assert.equal(buzz(), 1); assert.deepEqual(redirects, [])
  page.orderDetail()
  assert.deepEqual(redirects, ['/pages/restaurant/order_detail/index?id=66'])
})
test('金额相等、多付、0 元单、没记账单金额都不提醒，照常进订单', () => {
  for (const patch of [{ billAmount: 100 }, { billAmount: 99.99 }, { billAmount: 100.1, totalAmount: 100.1 }, { billAmount: null },
    { free: true, paymentSucceeded: false, totalAmount: 0 }]) {
    const { page, modals, redirects } = waitingPage()
    page.apply({ ...paidView, ...patch })
    assert.equal(page.data.short, null, JSON.stringify(patch)); assert.equal(modals.length, 0, JSON.stringify(patch))
    assert.equal(redirects.length, 1, JSON.stringify(patch))
  }
})
test('别的弹窗开着时不抢，关掉后下一次轮询再提醒', () => {
  const { page, modals } = waitingPage()
  page._testPrompt = true; page.apply(paidView); assert.equal(modals.length, 0)
  page._testPrompt = false; page.apply(paidView); assert.equal(modals.length, 1)
})
test('出码页发现已付但付少了，进等待页提醒，不直接进订单详情', async () => {
  const { page, redirects, area } = staffPage({ staff: async () => ({ ...paidView, orderId: 91 }) })
  await area('散台'); await page.poll(page._version)
  assert.deepEqual(redirects, ['/pages/restaurant/self_pay_tables/index?id=5'])
})
test('金额输入中不报格式错，填完确认了才判断', async () => {
  const { page, area, typeBill, created } = staffPage({}, '')
  await area('散台')
  for (const typing of ['0', '0.', '0.0', '0.01']) { typeBill(typing); assert.equal(page.data.billError, false, typing) }
  await page.billDone()
  assert.equal(page.data.billError, false); assert.equal(page.data.issued, '0.01'); assert.deepEqual(created(), ['散台'])
  typeBill('1.234'); await page.billDone(); assert.equal(page.data.billError, true); assert.equal(page.data.qr, '')
  typeBill('1.23'); assert.equal(page.data.billError, false)
  page.stop()
})
test('出码页分享二维码：没建订单的码先延长有效期再分享，已建单的直接分享；延长失败或码已换掉不分享', async () => {
  let neverExpires = false, extend = async () => ({})
  const extended = [], shared = []
  let nextId = 0
  const { page, area, typeBill } = staffPage({
    create: async () => ({ id: ++nextId, qrText: 'q' + nextId, tablesSelected: true, neverExpires }),
    share: id => { extended.push(id); return extend() }
  })
  Object.assign(global.wx, { showLoading() {}, hideLoading() {}, showShareImageMenu(o) { shared.push(o.path) },
    downloadFile(o) { o.success({ statusCode: 200, tempFilePath: o.url.split('=').pop() }) } })
  await page.shareQr()
  assert.deepEqual([extended, shared], [[], []])
  await area('散台'); await page.shareQr()
  assert.deepEqual([extended, shared, page.data.sharing], [[1], ['q1'], false])
  extend = async () => { throw 404 }
  await page.shareQr()
  assert.deepEqual([extended, shared, page.data.sharing], [[1, 1], ['q1'], false])
  let done
  extend = () => new Promise(resolve => { done = resolve })
  const waiting = page.shareQr()
  await page.shareQr()
  neverExpires = true
  typeBill('99'); await page.billDone()
  done({}); await waiting
  assert.deepEqual([extended, shared], [[1, 1, 1], ['q1']])
  await page.shareQr()
  assert.deepEqual([extended, shared], [[1, 1, 1], ['q1', 'q2']])
  page.stop()
})
test('出码页微信收款发小程序卡片：没建订单的先延长有效期，延长失败要提醒；菜单转发不带订单', async () => {
  let extend = async () => ({}), nextId = 0
  const extended = [], modals = []
  const { page, area } = staffPage({
    create: async () => ({ id: ++nextId, code: 'rs_v' + nextId, qrText: 'q', tablesSelected: true, neverExpires: false }),
    share: id => { extended.push(id); return extend() }
  })
  global.wx.showModal = o => modals.push(o.title)
  await area('散台')
  await page.sendCard()
  const card = page.onShareAppMessage({ from: 'button' })
  assert.equal(card.path, '/pages/restaurant/self_pay_customer/index?code=rs_v1')
  assert.deepEqual([extended, modals], [[1], []])
  extend = async () => { throw 404 }
  await page.sendCard()
  assert.deepEqual(modals, ['卡片可能很快失效'])
  assert.equal(page.onShareAppMessage({ from: 'menu' }).path, '/pages/index/index')
  page.stop()
})
test('顾客扫码后看到订单明细；手填金额的码没有订单就不显示；轮询内容没变不重画', async () => {
  const bill = { tablesText: '卡3', dishes: [{ name: '长寿面', meta: '', qtyStr: '×2', amountStr: '¥16.00', isGift: false }], lines: [], totalStr: '¥16.00', discounts: [], paidStr: '', dueStr: '¥16.00' }
  let view = { stage: 'ready', hasPhone: true, bill }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {} }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', { scan: async () => view, customer: async () => view })
  page.onLoad({ code: 'rs_bill' }); await page.scan(); page.stop()
  assert.deepEqual(page.data.bill, bill)
  assert.equal(page.data.amount, '') // 金额仍由顾客自己填
  const patches = [], setData = page.setData
  page.setData = function (p) { patches.push(p); return setData.call(this, p) }
  view = { ...view, bill: JSON.parse(JSON.stringify(bill)) }
  await page.poll()
  assert.equal('bill' in patches[0], false)
  view = { stage: 'ready', hasPhone: true }
  await page.poll()
  assert.equal(page.data.bill, null)
})
test('微信和支付宝的餐饮支付页显示同样的订单明细', () => {
  const block = (file, prefix) => fs.readFileSync(path.join(__dirname, file), 'utf8').split(prefix).join('')
    .match(/<view if="\{\{bill\}\}"[\s\S]*?应付金额[\s\S]*?<\/view>/)[0]
  assert.equal(block('../pages/restaurant/self_pay_customer/index.wxml', 'wx:'),
    block('../../alipay_snowmeet/pages/restaurant_self_pay/index.axml', 'a:'))
})
