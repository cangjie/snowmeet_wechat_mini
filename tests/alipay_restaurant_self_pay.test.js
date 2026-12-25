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

test('支付宝首页：stripHtml 清洗商品规则 HTML 标签与实体，首页产品生成纯文本 rulesText', () => {
  const alipayUtil = require(path.join(ALIPAY_ROOT, 'utils/util.js'))
  const raw = '<p><br /><br /><strong style="line-height:30px;height:30px;color:#333333;">退款说明</strong><br />未使用、未激活可随时申请退订&nbsp;&amp;&nbsp;全额退款</p>'
  const cleaned = alipayUtil.stripHtml(raw)
  assert.equal(cleaned, '退款说明\n未使用、未激活可随时申请退订 & 全额退款')
  assert.ok(!/[<>]/.test(cleaned))

  let captured
  const dataPath = path.join(ALIPAY_ROOT, 'utils/data.js')
  const oldData = require.cache[dataPath]
  require.cache[dataPath] = { id: dataPath, filename: dataPath, loaded: true, exports: {} }
  const fullPath = path.join(ALIPAY_ROOT, 'pages/index/index.js')
  const src = fs.readFileSync(fullPath, 'utf8')
  const sandbox = {
    Page: def => { captured = def },
    getApp: () => ({}),
    my: {},
    require: id => require(id.startsWith('.') ? path.resolve(path.dirname(fullPath), id) : id),
    module: { exports: {} },
    exports: {},
    console, Date, Math, Array, Object
  }
  try {
    vm.runInNewContext(src, sandbox, { filename: fullPath })
  } finally {
    if (oldData) require.cache[dataPath] = oldData; else delete require.cache[dataPath]
  }
  const enriched = captured._enrichProducts(
    [{ product_id: 1, name: '【万龙】全雪区日场4小时雪票', sale_price: 100, resort: '万龙', rules: raw, dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 100 }] }],
    '2026-12-12',
    new Date('2026-12-11T10:00:00+08:00')
  )
  assert.equal(enriched[0].rulesText, '退款说明\n未使用、未激活可随时申请退订 & 全额退款')
})

test('支付宝首页：剔除南山等雪场，万龙按微信上架规则过滤并排除次卡', async () => {
  let captured
  const dataPath = path.join(ALIPAY_ROOT, 'utils/data.js')
  const oldData = require.cache[dataPath]
  require.cache[dataPath] = {
    id: dataPath,
    filename: dataPath,
    loaded: true,
    exports: { getResortsPromise: async () => ['万龙', '南山', '富龙', '云顶', '太舞'] }
  }
  const fullPath = path.join(ALIPAY_ROOT, 'pages/index/index.js')
  const src = fs.readFileSync(fullPath, 'utf8')
  const sandbox = {
    Page: def => { captured = def },
    getApp: () => ({}),
    my: {},
    require: id => require(id.startsWith('.') ? path.resolve(path.dirname(fullPath), id) : id),
    module: { exports: {} },
    exports: {},
    console, Date, Math, Array, Object, Number, String, RegExp
  }
  try {
    vm.runInNewContext(src, sandbox, { filename: fullPath })
  } finally {
    if (oldData) require.cache[dataPath] = oldData; else delete require.cache[dataPath]
  }

  const page = Object.assign({}, captured)
  page.data = JSON.parse(JSON.stringify(captured.data))
  page.setData = function (patch) { Object.assign(this.data, patch) }
  page._loadProducts = () => {}
  await page._loadResorts()
  assert.deepEqual(page.data.resorts, ['万龙'])
  assert.equal(page.data.activeResort, '万龙')
  assert.equal(page.data.showResortTabs, false)

  const dp = [{ reserve_date: '2026-12-12', deal_price: 500 }]
  const rawList = [
    { product_id: 732, name: '【万龙预售2026-27】夜场3次卡(不含雪具)限平日使用', resort: '万龙', dailyPrice: dp },
    { product_id: 733, name: '【万龙预售2026-27】夜场3次卡(不含雪具)全雪季通用', resort: '万龙', dailyPrice: dp },
    { product_id: 655, name: '【万龙】全雪区日场4小时雪票(含雪具)-11.6', resort: '万龙', dailyPrice: dp },
    { product_id: 638, name: '【万龙】全雪区日场4小时雪票(含全套装备)-11.6', resort: '万龙', dailyPrice: dp },
    { product_id: 650, name: '【万龙】全雪区日场1.5天雪票(含雪具)-11.5', resort: '万龙', dailyPrice: [] },
    { product_id: 656, name: '【万龙】全雪区下午场+夜场滑雪票', resort: '万龙', dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 629 }] },
    { product_id: 737, name: '【万龙】夜场-自带板雪票', resort: '万龙', dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 263 }] },
    { product_id: 642, name: '【万龙】全雪区日场2天雪票', resort: '万龙', dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 1189 }] },
    { product_id: 637, name: '【万龙】全雪区日场1.5天雪票', resort: '万龙', dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 1019 }] },
    { product_id: 639, name: '【万龙】全雪区日场1天雪票', resort: '万龙', dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 609 }] },
    { product_id: 643, name: '【万龙】全雪区日场6小时雪票', resort: '万龙', dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 569 }] },
    { product_id: 641, name: '【万龙】全雪区日场4小时雪票', resort: '万龙', dailyPrice: [{ reserve_date: '2026-12-12', deal_price: 469 }] }
  ]
  const out = page._enrichProducts(rawList, '2026-12-12', new Date('2026-12-11T21:30:00+08:00'))
  assert.deepEqual(Array.from(out.map(x => x.product_id)), [641, 643, 639, 637, 642, 737, 656])
  // 当天 21:30：日场照样能订，夜场和午连夜已截止
  const late = page._enrichProducts(rawList, '2026-12-12', new Date(2026, 11, 12, 21, 30))
  const open = Array.from(late.filter(x => x._dateAvailable !== false).map(x => x.product_id))
  assert.deepEqual(open, [641, 643, 639, 637, 642])
})