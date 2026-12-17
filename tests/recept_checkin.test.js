// 顾客扫码报到页（pages/order/recept_checkin）：验证手机号 → 等待开单 → 微信支付自动跳付款页 / 支付宝只提示
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle } = require('./reception_harness.js')

const PAGE = 'pages/order/recept_checkin.js'
const CODE = 'rc_abcdefghij_9'
const Q = encodeURIComponent('https://mini.snowmeet.top/mapp/recept_checkin?code=' + CODE)

test('等待店员开单时不显示转圈，识别身份时仍显示加载提示', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/order/recept_checkin.wxml'), 'utf8')
  const loading = wxml.match(/<block wx:if="\{\{state == 'loading'\}\}">([\s\S]*?)<\/block>/)[1]
  const waiting = wxml.match(/<block wx:elif="\{\{state == 'waiting'\}\}">([\s\S]*?)<\/block>/)[1]
  assert.match(loading, /verify-spinner/)
  assert.doesNotMatch(waiting, /verify-spinner/)
  assert.match(waiting, /请耐心等待店员开单/)
  assert.match(waiting, /本页会自动打开付款页面/)
})

function setup(fake, appOverride) {
  const calls = { scan: [], verify: [], poll: 0 }
  const redirects = []
  const toasts = []
  const app = appOverride || { loginPromiseNew: Promise.resolve({ authenticated: true }), globalData: { sessionKey: 'sk' } }
  global.getApp = () => app
  global.wx = {
    redirectTo(o) { redirects.push(o.url) },
    showToast(o) { toasts.push(o.title) },
    showLoading() {},
    hideLoading() {}
  }
  const fakeData = {
    scanReceptCheckinPromise(code, session) { calls.scan.push(code); return fake.scan(session) },
    verifyReceptCheckinPhonePromise(code, encData, iv) { calls.verify.push([code, encData, iv]); return fake.verify() },
    getReceptCheckinByCustomerPromise() { calls.poll++; return Promise.resolve(fake.poll()) }
  }
  const page = loadPage(PAGE, fakeData)
  page.onLoad({ q: Q })
  return { page, calls, redirects, toasts }
}

function cleanup(page) {
  page._stopPolling()
  delete global.getApp
  delete global.wx
}

test('初次登录失败自动重试，成功后使用新会话报到', async () => {
  const sessions = []
  let retries = 0
  const app = {
    loginPromiseNew: Promise.resolve({ authenticated: false }),
    globalData: { sessionKey: '' },
    retryLogin() {
      retries++
      this.globalData.sessionKey = 'new-session'
      this.loginPromiseNew = Promise.resolve({ authenticated: true })
      return this.loginPromiseNew
    }
  }
  const { page, calls } = setup({
    scan: session => { sessions.push(session); return Promise.resolve({ stage: 'need_phone' }) }
  }, app)
  page.onShow()
  await settle()
  assert.equal(retries, 1)
  assert.deepEqual(calls.scan, [CODE])
  assert.deepEqual(sessions, ['new-session'])
  assert.equal(page.data.state, 'need_phone')
  cleanup(page)
})

test('登录失败或会话为空不发送扫码请求，点击重新登录后恢复', async () => {
  let retries = 0
  const app = {
    loginPromiseNew: Promise.resolve({ authenticated: true }),
    globalData: { sessionKey: '' },
    retryLogin() {
      retries++
      if (retries === 1) return Promise.resolve({ authenticated: false })
      this.globalData.sessionKey = 'fresh-session'
      this.loginPromiseNew = Promise.resolve({ authenticated: true })
      return this.loginPromiseNew
    }
  }
  const { page, calls } = setup({ scan: () => Promise.resolve({ stage: 'need_phone' }) }, app)
  page.onShow()
  await settle()
  assert.deepEqual(calls.scan, [])
  assert.equal(page.data.login_error, true)
  assert.match(page.data.message, /重新登录/)
  await page.onRetryTap()
  assert.equal(retries, 2)
  assert.deepEqual(calls.scan, [CODE])
  assert.equal(page.data.state, 'need_phone')
  cleanup(page)
})

test('失效会话可重新登录，业务报错重试不重复登录', async () => {
  let retries = 0
  let scans = 0
  const app = {
    loginPromiseNew: Promise.resolve({ authenticated: true }),
    globalData: { sessionKey: 'old-session' },
    retryLogin() {
      retries++
      this.globalData.sessionKey = 'new-session'
      this.loginPromiseNew = Promise.resolve({ authenticated: true })
      return this.loginPromiseNew
    }
  }
  const { page } = setup({
    scan: () => {
      scans++
      if (scans === 1) return Promise.reject('登录信息失效，请重新扫码')
      if (scans === 2) return Promise.reject('二维码已过期')
      return Promise.resolve({ stage: 'need_phone' })
    }
  }, app)
  await page.checkin()
  assert.equal(page.data.login_error, true)
  await page.onRetryTap()
  assert.equal(retries, 1)
  assert.equal(page.data.message, '二维码已过期')
  assert.equal(page.data.login_error, false)
  await page.onRetryTap()
  assert.equal(retries, 1)
  assert.equal(page.data.state, 'need_phone')
  cleanup(page)
})

test('页面离开时未完成的登录不再触发扫码', async () => {
  let resolveLogin
  const app = {
    loginPromiseNew: new Promise(resolve => { resolveLogin = resolve }),
    globalData: { sessionKey: 'sk' }
  }
  const { page, calls } = setup({ scan: () => Promise.resolve({ stage: 'need_phone' }) }, app)
  page.onShow()
  page.onHide()
  resolveLogin({ authenticated: true })
  await settle()
  assert.deepEqual(calls.scan, [])
  cleanup(page)
})

test('已进入接待后会话丢失时不发轮询或手机号验证请求', async () => {
  const app = {
    loginPromiseNew: Promise.resolve({ authenticated: true }),
    globalData: { sessionKey: 'sk' }
  }
  const { page, calls } = setup({ scan: () => Promise.resolve({ stage: 'need_phone' }) }, app)
  await page.checkin()
  app.globalData.sessionKey = ''
  page.poll()
  page.onGetPhoneNumber({ detail: { errMsg: 'getPhoneNumber:ok', encryptedData: 'enc', iv: 'iv' } })
  assert.equal(calls.poll, 0)
  assert.deepEqual(calls.verify, [])
  assert.equal(page.data.login_error, true)
  cleanup(page)
})

test('新顾客验证手机号后等待，店员选微信支付就跳付款页（不带 autoPay）', async () => {
  const { page, calls, redirects } = setup({
    scan: () => Promise.resolve({ stage: 'need_phone' }),
    verify: () => Promise.resolve({ stage: 'waiting', maskedCell: '138****8000' }),
    poll: () => ({ code: 0, data: { stage: 'wepay', paymentId: 77 } })
  })
  assert.equal(page.data.code, CODE)
  page.onShow()
  await settle()
  assert.deepEqual(calls.scan, [CODE])
  assert.equal(page.data.state, 'need_phone')

  page.onGetPhoneNumber({ detail: { errMsg: 'getPhoneNumber:ok', encryptedData: 'enc', iv: 'iv' } })
  await settle()
  assert.deepEqual(calls.verify, [[CODE, 'enc', 'iv']])
  assert.equal(page.data.state, 'waiting')
  assert.equal(page.data.maskedCell, '138****8000')
  assert.notEqual(page._pollTimer, null)

  page.poll()
  await settle()
  assert.deepEqual(redirects, ['/pages/order/payment_entry?paymentId=77'])
  assert.equal(page._pollTimer, null)
  // 跳走之后再轮询 / 回到前台都不会重复跳转
  page.poll()
  page.onShow()
  await settle()
  assert.equal(redirects.length, 1)
  cleanup(page)
})

test('已有手机号的会员扫码直接进入等待', async () => {
  const { page } = setup({
    scan: () => Promise.resolve({ stage: 'waiting', maskedCell: '139****9000' }),
    verify: () => Promise.reject(new Error('不应验证')),
    poll: () => ({ code: 0, data: { stage: 'waiting' } })
  })
  page.onShow()
  await settle()
  assert.equal(page.data.state, 'waiting')
  assert.notEqual(page._pollTimer, null)
  cleanup(page)
})

test('拒绝授权手机号时停在验证步骤并说明原因', async () => {
  const { page, calls, toasts } = setup({
    scan: () => Promise.resolve({ stage: 'need_phone' }),
    verify: () => Promise.resolve({ stage: 'waiting' }),
    poll: () => null
  })
  page.onShow()
  await settle()
  page.onGetPhoneNumber({ detail: { errMsg: 'getPhoneNumber:fail user deny' } })
  assert.deepEqual(calls.verify, [])
  assert.deepEqual(toasts, ['验证手机号后，店员才能为您开单'])
  assert.equal(page.data.state, 'need_phone')
  cleanup(page)
})

test('店员选支付宝时只提示扫支付宝码，并继续等店员改回微信', async () => {
  let stage = 'alipay'
  const { page, redirects } = setup({
    scan: () => Promise.resolve({ stage: 'waiting' }),
    verify: () => Promise.resolve({}),
    poll: () => ({ code: 0, data: { stage, paymentId: 80 } })
  })
  page.onShow()
  await settle()
  page.poll()
  await settle()
  assert.equal(page.data.state, 'alipay')
  assert.notEqual(page._pollTimer, null)
  assert.deepEqual(redirects, [])
  stage = 'wepay'
  page.poll()
  await settle()
  assert.deepEqual(redirects, ['/pages/order/payment_entry?paymentId=80'])
  cleanup(page)
})

test('码被别人用过或已失效时显示原因，轮询报错也停下', async () => {
  const { page } = setup({
    scan: () => Promise.reject('这个二维码已被其他顾客使用，请让店员换一个码'),
    verify: () => Promise.resolve({}),
    poll: () => ({ code: 1, message: '请重新扫描店员手机上的二维码' })
  })
  page.onShow()
  await settle()
  assert.equal(page.data.state, 'error')
  assert.equal(page.data.message, '这个二维码已被其他顾客使用，请让店员换一个码')

  page._startPolling()
  page.poll()
  await settle()
  assert.equal(page.data.message, '请重新扫描店员手机上的二维码')
  assert.equal(page._pollTimer, null)
  cleanup(page)
})

test('等待超时停止轮询，刷新再查一次', async () => {
  let scans = 0
  const { page } = setup({
    scan: () => { scans++; return Promise.resolve({ stage: 'expired' }) },
    verify: () => Promise.resolve({}),
    poll: () => null
  })
  page.onShow()
  await settle()
  assert.equal(page.data.state, 'expired')
  assert.equal(page._pollTimer, null)
  page.onRetryTap()
  await settle()
  assert.equal(scans, 2)
  cleanup(page)
})

// ---- 店员开好了不需要顾客付款的单（招待等）：显示开单成功和订单内容 ----
const doneOrder = extra => Object.assign({
  id: 501, code: 'WT_YH_261213_00001', type: '养护', shop: '万龙体验中心',
  bizDate: '2026-12-13T14:05:09.123', payOption: '招待', totalAmount: 0, itemNames: [],
  cares: [{
    id: 9, equipment: '双板', brand: 'Salomon/萨洛蒙', scale: '170', need_edge: 1, edge_degree: '89', need_wax: 1,
    free_wax: 0, need_unwax: 1, with_bag: true, with_pole: true, member_pick_date: '2026-12-13T00:00:00',
    task_flow_code: '261213-00001-01', entertain: true, warranty: false
  }]
}, extra || {})

test('招待单开好：等待页变成开单成功，列出装备、项目和附件', async t => {
  const { page, redirects } = setup({
    scan: () => Promise.resolve({ stage: 'waiting' }),
    poll: () => ({ code: 0, data: { stage: 'waiting', order: doneOrder() } })
  })
  t.after(() => cleanup(page))
  page.onShow()
  await settle()
  assert.equal(page.data.state, 'waiting')
  page.poll()
  await settle()
  assert.equal(page.data.state, 'done')
  const order = page.data.order
  assert.equal(order.code, 'WT_YH_261213_00001')
  assert.equal(order.shop, '万龙体验中心')
  assert.equal(order.time, '2026-12-13 14:05')
  assert.equal(order.payText, '招待订单，无需付款')
  assert.equal(order.items.length, 1)
  const item = order.items[0]
  assert.equal(item.title, '双板 · Salomon · 170cm')
  assert.equal(item.tag, '招待')
  assert.equal(item.services, '修刃89°、热蜡、刮蜡')
  assert.equal(item.extras, '含包、含杖')
  assert.match(item.pickDate, /12月13日/)
  assert.equal(item.taskCode, '261213-00001-01')
  assert.deepEqual(redirects, [])
})

test('开单成功后店员又发起收款：照样跳付款页', async t => {
  let paymentId = null
  const { page, redirects } = setup({
    scan: () => Promise.resolve({ stage: 'waiting', order: doneOrder() }),
    poll: () => ({ code: 0, data: paymentId ? { stage: 'wepay', paymentId } : { stage: 'waiting', order: doneOrder() } })
  })
  t.after(() => cleanup(page))
  page.onShow()
  await settle()
  assert.equal(page.data.state, 'done')
  assert.notEqual(page._pollTimer, null)
  paymentId = 88
  page.poll()
  await settle()
  assert.deepEqual(redirects, ['/pages/order/payment_entry?paymentId=88'])
})

test('重新打开时单已经开好：直接显示结果，不再等着问昵称头像', async t => {
  const { page } = setup({ scan: () => Promise.resolve({ stage: 'waiting', order: doneOrder() }) })
  t.after(() => cleanup(page))
  page.onShow()
  await settle()
  assert.equal(page.data.state, 'done')
  assert.equal(page._profileTimer || null, null)
})

test('超过 60 分钟才刷新，单已开好的也显示结果', async t => {
  const { page } = setup({ scan: () => Promise.resolve({ stage: 'expired', order: doneOrder() }) })
  t.after(() => cleanup(page))
  page.onShow()
  await settle()
  assert.equal(page.data.state, 'done')
  // 和原来的过期一样停止轮询，页面开着不会一直查
  assert.equal(page._pollTimer, null)
})

test('线下收款的单显示订单金额；租赁单只列名称', async t => {
  const { page } = setup({
    scan: () => Promise.resolve({
      stage: 'waiting',
      order: doneOrder({ type: '租赁', payOption: '普通', totalAmount: 300, cares: [], itemNames: ['双板套餐', '雪杖'] })
    })
  })
  t.after(() => cleanup(page))
  page.onShow()
  await settle()
  assert.equal(page.data.order.payText, '订单金额 ¥300.00')
  assert.deepEqual(page.data.order.items.map(i => i.title), ['双板套餐', '雪杖'])
})

test('页面模板有开单成功的版块，等待文字不再只说会打开付款页面', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/order/recept_checkin.wxml'), 'utf8')
  const done = wxml.match(/<block wx:elif="\{\{state == 'done'\}\}">([\s\S]*?)<\/block>/)
  assert.ok(done, '缺少开单成功版块')
  for (const re of [/开单成功/, /order\.payText/, /order\.code/, /wx:for="\{\{order\.items\}\}"/, /item\.services/, /item\.pickDate/, /item\.taskCode/]) {
    assert.match(done[1], re)
  }
  const waiting = wxml.match(/<block wx:elif="\{\{state == 'waiting'\}\}">([\s\S]*?)<\/block>/)[1]
  assert.match(waiting, /显示订单/)
})

test('装备没填品牌长度时标题不重复写类型', async t => {
  const { page } = setup({
    scan: () => Promise.resolve({
      stage: 'waiting',
      order: doneOrder({ cares: [{ id: 1, equipment: '单板', need_wax: 1 }, { id: 2, equipment: '头盔', brand: 'POC' }] })
    })
  })
  t.after(() => cleanup(page))
  page.onShow()
  await settle()
  assert.deepEqual(page.data.order.items.map(i => i.title), ['单板', '头盔 · POC'])
})
