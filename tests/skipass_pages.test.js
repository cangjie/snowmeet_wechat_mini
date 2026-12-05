// 万龙雪票两个页面：首页按「时长 + 场次」分组显示价格，详情页选装备、点带价格的月历；所有人都能订（2026-11-06 起开放，之前只有店员能订）。
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle } = require('./reception_harness.js')

const SELECTOR = 'pages/ski_pass/ski_pass_selector.js'
const DETAIL = 'pages/ski_pass/skipass_detail_new.js'
const NOW = new Date(2026, 10, 2, 10, 0, 0) // 2026-11-02 周一 10:00

function rows(list) {
  return list.map(([date, price]) => ({ reserve_date: date + 'T00:00:00', deal_price: price, marketPrice: price }))
}

const PRICES = [['2026-11-02', 399], ['2026-11-03', 399], ['2026-11-07', 479]]

const PRODUCTS = [
  { product_id: 31, name: '【25-26雪季】1天日场含全套雪具滑雪票', dailyPrice: rows([['2026-11-02', 659], ['2026-11-07', 739]]) },
  { product_id: 32, name: '【25-26雪季】1天日场自带板滑雪票', dailyPrice: rows(PRICES) },
  { product_id: 33, name: '【25-26雪季】1天日场含雪具滑雪票', dailyPrice: rows([['2026-11-03', 579], ['2026-11-07', 659]]) },
  { product_id: 41, name: '【25-26雪季】夜场自带板滑雪票', dailyPrice: rows([['2026-11-02', 249]]) },
  { product_id: 51, name: '【25-26雪季】4小时日场自带板滑雪票', dailyPrice: [] }
]

test('确认弹层：授权手机号后填入短信手机号，拒绝和接口失败时可手动填写', () => {
  const env = setup()
  const page = load(DETAIL, env)
  page.setData({ showConfirm: true, confirmCell: '13800138000' })
  let count = 0
  global.wx.request = req => {
    count++
    assert.ok(req.url.includes('/core/MiniAppUser/UpdateWechatMemberCell?'))
    assert.ok(req.url.includes('encData=encrypted%2Bdata'))
    req.success({ statusCode: 200, data: { currentCell: '13900139000' } })
    req.complete()
  }
  page.onConfirmGetCell({ detail: { errMsg: 'getPhoneNumber:fail user deny' } })
  assert.equal(count, 0)
  assert.equal(page.data.confirmCell, '13800138000')
  page.onConfirmGetCell({ detail: { errMsg: 'getPhoneNumber:ok', encryptedData: 'encrypted+data', iv: 'iv' } })
  assert.equal(page.data.confirmCell, '13900139000')
  assert.equal(page.data.confirmPhoneLoading, false)
  global.wx.request = req => { req.fail({}); req.complete() }
  page.onConfirmGetCell({ detail: { errMsg: 'getPhoneNumber:ok', encryptedData: 'encrypted+data', iv: 'iv' } })
  assert.equal(page.data.confirmCell, '13900139000')
  assert.match(env.toasts.at(-1), /手动输入/)
  cleanup()
})

test('确认弹层：手机号自动获取按钮调用微信授权', () => {
  const wxml = require('node:fs').readFileSync(require('node:path').join(__dirname, '../pages/ski_pass/skipass_detail_new.wxml'), 'utf8')
  assert.match(wxml, /open-type="getPhoneNumber"\s+bindgetphonenumber="onConfirmGetCell"/)
})

function setup(opts) {
  const o = Object.assign({ staff: null, products: PRODUCTS, resorts: ['万龙', '南山'], balance: 5000, myInfo: { real_name: '王店员', cell: '13900139000' } }, opts)
  const requests = []
  const store = {}
  const navs = []
  const toasts = []
  const modals = []
  const app = {
    loginPromiseNew: Promise.resolve(),
    globalData: { domainName: 'api.test', requestPrefix: 'https://api.test/core/', sessionKey: 'sk%20x', staff: o.staff,
      userTabBarItem: [{ pagePath: '/pages/index/index', text: '首页' }] }
  }
  global.getApp = () => app
  global.wx = {
    request(req) {
      requests.push(req.url)
      let data = []
      let statusCode = 200
      if (req.url.indexOf('SkiPass/GetResorts') >= 0) data = o.resorts
      else if (req.url.indexOf('SkiPass/GetProductsByResort') >= 0) data = o.products
      else if (req.url.indexOf('WanlongZiwoyouHelper/GetBalance') >= 0) {
        const m = req.url.match(/[?&]source=([^&]*)/)
        const src = m ? decodeURIComponent(m[1]) : ''
        data = o.balances && Object.prototype.hasOwnProperty.call(o.balances, src) ? o.balances[src] : o.balance
      }
      else if (req.url.indexOf('SkiPass/ReserveSkiPass') >= 0) {
        if (o.reserve) { statusCode = o.reserve.statusCode; data = o.reserve.data }
        else data = { payments: [{ id: 7 }] }
      } else if (req.url.indexOf('WechatPayByOrderPayment') >= 0) data = { data: { nonce: 'n', prepay_id: 'p', sign: 's', timestamp: 't' } }
      req.success({ statusCode, data })
    },
    getStorageSync(k) { return store[k] },
    setStorageSync(k, v) { store[k] = v },
    navigateTo(x) { navs.push(x.url) },
    redirectTo(x) { navs.push(x.url) },
    showToast(x) { toasts.push(x.title) },
    showLoading() {},
    hideLoading() {},
    showModal(x) { modals.push(x); if (x.success && o.confirm !== false) x.success({ confirm: true }) },
    requestPayment() {},
    setNavigationBarTitle() {},
    getWindowInfo() { return { statusBarHeight: 20, windowWidth: 375 } },
    getMenuButtonBoundingClientRect() { return { top: 26, left: 280, height: 32 } }
  }
  const fakeData = { getMyInfo() { return Promise.resolve(o.myInfo) } }
  return { app, requests, navs, toasts, modals, store, fakeData }
}

function cleanup() {
  delete global.getApp
  delete global.wx
}

function load(file, env) {
  const page = loadPage(file, env.fakeData)
  page._now = () => NOW
  return page
}

// ---------------- 首页 ----------------

test('首页：顾客看到分组卡片和价格，没有「仅限店员订票」提示；只有一个雪场不显示标签栏', async () => {
  const env = setup()
  const page = load(SELECTOR, env)
  page.onLoad({ resort: encodeURIComponent('万龙') })
  await settle()
  assert.equal(page.data.isStaff, undefined)   // 首页不再区分店员和顾客
  assert.equal(page.data.loaded, true)
  assert.equal(page.data.showTabs, false)
  assert.deepEqual(page.data.groups.map(x => [x.title, x.minPriceStr, x.subtitle]), [
    ['1天日场', '399', '2 种装备'],
    ['夜场', '249', '自带板']
  ])
  const call = env.requests.find(u => u.indexOf('GetProductsByResort') >= 0)
  assert.ok(call.indexOf('resort=' + encodeURIComponent('万龙')) >= 0)
  assert.ok(call.indexOf('showHidden=0') >= 0)
  assert.ok(call.indexOf('sessionKey=' + encodeURIComponent('sk%20x')) >= 0)
  assert.equal(page.data.tabbarItemList.length, 1)
  cleanup()
})

test('首页：页面上没有「仅限店员订票」提示', () => {
  const wxml = require('node:fs').readFileSync(require('node:path').join(__dirname, '../pages/ski_pass/ski_pass_selector.wxml'), 'utf8')
  assert.equal(wxml.includes('仅限店员'), false)
})

test('首页：整个雪场都没有可订日期，显示价格暂未发布', async () => {
  const env = setup({ products: [PRODUCTS[4]] })
  const page = load(SELECTOR, env)
  page.onLoad({})
  await settle()
  assert.equal(page.data.loaded, true)
  assert.deepEqual(page.data.groups, [])
  assert.equal(page.data.resort, '万龙')
  cleanup()
})

test('首页：接口失败不显示空状态误导', async () => {
  const env = setup()
  global.wx.request = req => { req.success({ statusCode: 500, data: 'oops' }) }
  const page = load(SELECTOR, env)
  page.onLoad({})
  await settle()
  assert.equal(page.data.loaded, true)
  assert.equal(page.data.loadFailed, true)
  cleanup()
})

test('首页：点卡片进详情页，带分组键和雪场，保留 memberId、staffId', async () => {
  const env = setup()
  const page = load(SELECTOR, env)
  page.onLoad({ resort: encodeURIComponent('万龙'), memberId: '5', staffId: '28' })
  await settle()
  const key = page.data.groups[0].key
  page.gotoDetail({ currentTarget: { dataset: { key } } })
  assert.equal(env.navs.length, 1)
  assert.equal(env.navs[0],
    'skipass_detail_new?group=' + encodeURIComponent(key) + '&resort=' + encodeURIComponent('万龙') + '&memberId=5&staffId=28')
  cleanup()
})

test('首页：店员可见云顶和太舞，南山被剔除', async () => {
  const env = setup({ staff: { id: 28 }, resorts: ['万龙', '南山', '云顶'] })
  const page = load(SELECTOR, env)
  page.onLoad({ resort: encodeURIComponent('万龙') })
  await settle()
  assert.deepEqual(page.data.resortArr, ['万龙', '云顶', '太舞'])
  assert.equal(page.data.showTabs, true)
  cleanup()
})

test('首页：服务端向店员返回富龙时显示标签，顾客的旧链接回退到万龙', async () => {
  const staff = setup({ staff: { id: 28 }, resorts: ['万龙', '南山', '富龙'] })
  const staffPage = load(SELECTOR, staff)
  staffPage.onLoad({})
  await settle()
  assert.deepEqual(staffPage.data.resortArr, ['万龙', '富龙', '云顶', '太舞'])
  assert.match(staff.requests.find(x => x.includes('GetResorts')), /sessionKey=sk%2520x/)
  staffPage.onChange({ currentTarget: { dataset: { index: 1 } } })
  assert.equal(staffPage.data.resort, '富龙')
  assert.equal(staffPage.data.activeTab, 1)
  assert.ok(staff.requests.some(x => x.includes('resort=' + encodeURIComponent('富龙'))))
  cleanup()

  // 即使旧服务端误返回富龙，只要「我的」页没有管理员入口，也不能显示。
  const customer = setup({ resorts: ['万龙', '南山', '富龙'] })
  const customerPage = load(SELECTOR, customer)
  customerPage.onLoad({ resort: encodeURIComponent('富龙') })
  await settle()
  assert.equal(customerPage.data.resort, '万龙')
  assert.equal(customerPage.data.showTabs, false)
  cleanup()
})

test('首页：仅店员显示云顶，旧链接和错误返回均不能让会员看到', async () => {
  const staff = setup({ staff: { id: 28 }, resorts: ['万龙', '南山', '富龙'] })
  const page = load(SELECTOR, staff)
  page.onLoad({ resort: encodeURIComponent('云顶') })
  await settle()
  assert.deepEqual(page.data.resortArr, ['万龙', '富龙', '云顶', '太舞'])
  assert.equal(page.data.resort, '云顶')
  assert.ok(staff.requests.some(x => x.includes('resort=' + encodeURIComponent('云顶'))))
  cleanup()
  const member = setup({ resorts: ['万龙', '云顶'] })
  const memberPage = load(SELECTOR, member)
  memberPage.onLoad({ resort: encodeURIComponent('云顶') })
  await settle()
  assert.deepEqual(memberPage.data.resortArr, ['万龙'])
  assert.equal(memberPage.data.resort, '万龙')
  assert.ok(!member.requests.some(x => x.includes('resort=' + encodeURIComponent('云顶'))))
  cleanup()
})

test('首页：仅店员显示太舞，旧链接和错误返回均不能让会员看到', async () => {
  const staff = setup({ staff: { id: 28 }, resorts: ['万龙', '南山', '富龙'] })
  const page = load(SELECTOR, staff)
  page.onLoad({ resort: encodeURIComponent('太舞') })
  await settle()
  assert.deepEqual(page.data.resortArr, ['万龙', '富龙', '云顶', '太舞'])
  assert.equal(page.data.resort, '太舞')
  assert.ok(staff.requests.some(x => x.includes('resort=' + encodeURIComponent('太舞'))))
  cleanup()
  const member = setup({ resorts: ['万龙', '太舞'] })
  const memberPage = load(SELECTOR, member)
  memberPage.onLoad({ resort: encodeURIComponent('太舞') })
  await settle()
  assert.deepEqual(memberPage.data.resortArr, ['万龙'])
  assert.equal(memberPage.data.resort, '万龙')
  assert.ok(!member.requests.some(x => x.includes('resort=' + encodeURIComponent('太舞'))))
  cleanup()
})

test('太舞平日和周末合并日历，按日期选择对应商品', async () => {
  const products = [
    { product_id: 301, source: '大好河山', name: '【太舞】平日日场1天自带板雪票', dailyPrice: rows([['2026-11-02', 286]]) },
    { product_id: 302, source: '大好河山', name: '【太舞】周末日场1天自带板雪票', dailyPrice: rows([['2026-11-07', 378]]) }
  ]
  const env = setup({ staff: { id: 28 }, products })
  const groups = require('../utils/skipass_group.js').buildGroups(products, NOW)
  const page = await openDetail(env, { group: groups[0].key, resort: encodeURIComponent('太舞') })
  assert.deepEqual(page.data.gearOptions.map(x => x.label), ['自带板'])
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-07' } } })
  assert.equal(page.data.productId, 302)
  assert.equal(page.data.priceStr, '378')
  page.onAddToCart()
  page.onConfirmAdd()
  assert.equal(env.store.skipass_cart_v1.items[0].productId, 302)
  cleanup()
})

test('云顶平日和周末合并日历，按日期选择对应商品', async () => {
  const products = [
    { product_id: 201, source: '大好河山', name: '【云顶】平日日场1天自带板雪票', dailyPrice: rows([['2026-11-02', 328]]) },
    { product_id: 202, source: '大好河山', name: '【云顶】周末日场1天自带板雪票', dailyPrice: rows([['2026-11-07', 388]]) }
  ]
  const env = setup({ staff: { id: 28 }, products })
  const groups = require('../utils/skipass_group.js').buildGroups(products, NOW)
  const page = await openDetail(env, { group: groups[0].key, resort: encodeURIComponent('云顶') })
  assert.deepEqual(page.data.gearOptions.map(x => x.label), ['自带板'])
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-07' } } })
  assert.equal(page.data.productId, 202)
  assert.equal(page.data.priceStr, '388')
  page.onAddToCart()
  page.onConfirmAdd()
  assert.equal(env.store.skipass_cart_v1.items[0].productId, 202)
  cleanup()
})

test('富龙平日周末合并日期，选择和确认时使用当天对应的商品', async () => {
  const products = [
    { product_id: 101, name: '【富龙】平日日场1天自带板雪票', dailyPrice: rows([['2026-11-02', 515]]) },
    { product_id: 102, name: '【富龙】周末日场1天自带板雪票', dailyPrice: rows([['2026-11-07', 629]]) }
  ]
  const env = setup({ staff: { id: 28 }, products })
  const groups = require('../utils/skipass_group.js').buildGroups(products, NOW)
  assert.equal(groups[0].subtitle, '自带板')
  const page = await openDetail(env, { group: groups[0].key, resort: encodeURIComponent('富龙') })
  assert.deepEqual(page.data.gearOptions.map(x => x.label), ['自带板'])
  assert.deepEqual(page.data.months[0].cells.filter(x => x.enabled).map(x => x.date), ['2026-11-02', '2026-11-07'])
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-07' } } })
  assert.equal(page.data.productId, 102)
  assert.equal(page.data.selectedDate, '2026-11-07')
  assert.equal(page.data.priceStr, '629')
  page.onAddToCart()
  assert.equal(page.data.confirmDateRange.length, 2)
  page.onConfirmDateChange({ detail: { value: 0 } })
  page.onConfirmAdd()
  let item = env.store.skipass_cart_v1.items[0]
  assert.deepEqual([item.productId, item.date, item.price], [101, '2026-11-02', 515])
  assert.equal(page.data.productId, 101)
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-07' } } })
  page.onAddToCart()
  page.onConfirmAdd()
  item = env.store.skipass_cart_v1.items[1]
  assert.deepEqual([item.productId, item.date, item.price], [102, '2026-11-07', 629])
  assert.match(item.title, /周末/)
  cleanup()
})

test('富龙旧商品链接能找到合并后的票种；同一天商品有冲突时不猜测', async () => {
  const products = [
    { product_id: 101, name: '【富龙】平日日场1天自带板雪票', dailyPrice: rows([['2026-11-02', 515]]) },
    { product_id: 102, name: '【富龙】周末日场1天自带板雪票', dailyPrice: rows([['2026-11-07', 629]]) }
  ]
  const env = setup({ staff: { id: 28 }, products })
  const page = await openDetail(env, { id: '102', resort: encodeURIComponent('富龙') })
  assert.equal(page.data.hasPrice, true)
  assert.equal(page.data.gearOptions.length, 1)
  cleanup()
  products[1].dailyPrice = rows([['2026-11-02', 629]])
  const groups = require('../utils/skipass_group.js').buildGroups(products, NOW)
  assert.equal(groups[0].products.length, 2)
})

// ---------------- 详情页 ----------------

async function openDetail(env, options) {
  const page = load(DETAIL, env)
  page.onLoad(options)
  await settle()
  return page
}

function dayKey(page) {
  // 1天日场的分组键：和首页用同一个函数算出来
  return require('../utils/skipass_group.js').buildGroups(PRODUCTS, NOW).find(g => g.title === '1天日场').key
}

test('详情页：按分组打开，默认选自带板和第一个有价日期，月历只有有价日期可点', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey(), resort: encodeURIComponent('万龙') })
  assert.equal(page.data.groupTitle, '1天日场')
  // 含全套雪具不出现；含雪具留着但置灰
  assert.deepEqual(page.data.gearOptions.map(x => [x.id, x.label, x.minPriceStr, x.disabled]), [
    [32, '自带板', '399', false], [33, '含雪具', '579', true]
  ])
  assert.equal(page.data.productId, 32)
  assert.equal(page.data.selectedDate, '2026-11-02')
  assert.equal(page.data.priceStr, '399')
  assert.equal(page.data.summaryStr, '¥399.00')
  assert.equal(page.data.hasPrice, true)
  const nov = page.data.months[0]
  assert.deepEqual(nov.cells.filter(c => c.enabled).map(c => c.date), ['2026-11-02', '2026-11-03', '2026-11-07'])
  cleanup()
})

test('详情页：旧链接只带 id，也能打开所在分组并选中该商品；指到暂未上线的含雪具时改选可选的装备', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { id: '32' })
  assert.equal(page.data.groupTitle, '1天日场')
  assert.equal(page.data.productId, 32)
  cleanup()

  const env2 = setup({ staff: { id: 28 } })
  const page2 = await openDetail(env2, { id: '33' })
  assert.equal(page2.data.groupTitle, '1天日场')
  assert.equal(page2.data.productId, 32)
  assert.equal(page2.data.selectedDate, '2026-11-02')
  assert.equal(page2.data.priceStr, '399')
  cleanup()
})

const TWO_GEARS = PRODUCTS.concat([
  { product_id: 34, name: '【25-26雪季】1天日场不含雪具滑雪票', dailyPrice: rows([['2026-11-02', 419], ['2026-11-07', 499]]) }
])

test('详情页：切换装备，日期还有价就保留，没价就换成第一个有价日期', async () => {
  const env = setup({ staff: { id: 28 }, products: TWO_GEARS })
  const key = require('../utils/skipass_group.js').buildGroups(TWO_GEARS, NOW).find(g => g.title === '1天日场').key
  const page = await openDetail(env, { group: key })
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-07', enabled: true } } })
  assert.equal(page.data.priceStr, '479')
  page.onSelectGear({ currentTarget: { dataset: { id: 34 } } })
  assert.equal(page.data.productId, 34)
  assert.equal(page.data.selectedDate, '2026-11-07')
  assert.equal(page.data.priceStr, '499')
  page.setDate('2026-11-02')
  page.onSelectGear({ currentTarget: { dataset: { id: 32 } } })
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-03', enabled: true } } })
  page.onSelectGear({ currentTarget: { dataset: { id: 34 } } })
  assert.equal(page.data.selectedDate, '2026-11-02') // 不含雪具 11-03 没价格
  assert.equal(page.data.priceStr, '419')
  cleanup()
})

test('详情页：含雪具置灰，点了提示暂未上线、不切换；含全套雪具不出现', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  assert.equal(page.data.gearOptions.some(x => /全套/.test(x.label)), false)
  assert.equal(page.data.gearOptions.find(x => x.label === '含雪具').disabled, true)
  assert.equal(page.data.productId, 32)
  page.onSelectGear({ currentTarget: { dataset: { id: 33 } } })
  assert.equal(page.data.productId, 32)
  assert.equal(page.data.priceStr, '399')
  assert.deepEqual(env.toasts, ['含雪具暂未上线，请过几天再看'])
  cleanup()
})

test('详情页：整个分组只有含雪具（暂未上线）时，打开不报错但不能支付', async () => {
  const only = [{ product_id: 61, name: '【25-26雪季】1.5天日场含雪具套票', dailyPrice: rows([['2026-11-02', 799]]) }]
  const env = setup({ staff: { id: 28 }, products: only })
  const key = require('../utils/skipass_group.js').buildGroups(only, NOW)[0].key
  const page = await openDetail(env, { group: key })
  assert.equal(page.data.hasPrice, true)
  assert.equal(page.data.productId, 61)
  assert.equal(page.data.canAdd, false)
  cleanup()
})

test('详情页：点没有价格的日期没反应', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-05', enabled: false } } })
  assert.equal(page.data.selectedDate, '2026-11-02')
  cleanup()
})

test('详情页：顾客也能订——带出本人姓名手机号，能加入购物车，没有「仅限店员订票」提示', async () => {
  const env = setup({ myInfo: { real_name: '张顾客', cell: '13700137000' } })
  const page = await openDetail(env, { group: dayKey() })
  assert.equal(page.data.isStaff, false)
  assert.equal(page.data.canAdd, true)
  assert.equal(page.data.priceStr, '399')
  assert.equal(page.data.name, '张顾客')
  assert.equal(page.data.cell, '13700137000')
  page.onAddToCart()
  assert.equal(page.data.showConfirm, true)
  assert.deepEqual(env.toasts, [])
  cleanup()
})

test('详情页：顾客走完加入购物车：确认弹层 → 购物车里有这一条 → 跳购物车页', async () => {
  const env = setup({ myInfo: { real_name: '张顾客', cell: '13700137000' } })
  const page = await openDetail(env, { group: dayKey() })
  page.onAddToCart()
  page.onConfirmAdd()
  const item = env.store['skipass_cart_v1'].items[0]
  assert.deepEqual([item.date, item.price, item.count, item.name, item.cell], ['2026-11-02', 399, 1, '张顾客', '13700137000'])
  assert.equal(env.navs[env.navs.length - 1], '/pages/ski_pass/skipass_cart')
  cleanup()
})

test('详情页：页面里的游客信息、购物车入口不再按店员身份隐藏，确认弹层标题按身份区分', () => {
  const wxml = require('node:fs').readFileSync(require('node:path').join(__dirname, '../pages/ski_pass/skipass_detail_new.wxml'), 'utf8')
  assert.equal(wxml.includes('仅限店员'), false)
  assert.equal(/<view class="info-card" wx:if=/.test(wxml), false)
  assert.equal(/class="bar-actions"/.test(wxml) && !/wx:if="\{\{isStaff\}\}" class="bar-actions"/.test(wxml), true)
  assert.match(wxml, /isStaff \? '请和顾客确认订票信息' : '请确认订票信息'/)
})

test('详情页：店员带出本人姓名手机号，不再查预存款（结算时后端核对）', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  assert.equal(page.data.isStaff, true)
  assert.equal(page.data.canAdd, true)
  assert.equal(page.data.name, '王店员')
  assert.equal(page.data.cell, '13900139000')
  assert.equal(env.requests.some(u => u.indexOf('GetBalance') >= 0), false)
  assert.equal(env.requests.some(u => u.indexOf('ReserveSkiPass') >= 0), false)
  cleanup()
})

// 加入购物车要在底部弹层里确认：打开弹层 → （顾客核对、改）→ 确认加入
function addViaSheet(page) {
  page.onAddToCart()
  page.onConfirmAdd()
}

test('详情页：点加入购物车先打开确认弹层，带出日期、手机号、姓名和本张应付金额；不是系统弹窗', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  page.onAddToCart()
  assert.equal(page.data.showConfirm, true)
  assert.equal(env.modals.length, 0)
  assert.deepEqual([page.data.confirmDate, page.data.confirmDateText, page.data.confirmPriceStr], ['2026-11-02', '11月2日 周一', '¥399.00'])
  assert.deepEqual([page.data.confirmName, page.data.confirmCell], ['王店员', '13900139000'])
  assert.equal(page.data.confirmDateRange[0], '11月2日 周一  ¥399.00')
  assert.equal(page.data.confirmDateIndex, 0)
  assert.equal(env.store['skipass_cart_v1'], undefined) // 还没确认，不加
  cleanup()
})

test('详情页：弹层里顾客改日期，应付金额跟着变，确认后按新日期加入，并把页面选中的日期同步过去', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  page.onAddToCart()
  const idx = page.data.confirmDateRange.findIndex(x => x.indexOf('11月7日') === 0)
  page.onConfirmDateChange({ detail: { value: idx } })
  assert.deepEqual([page.data.confirmDate, page.data.confirmDateText, page.data.confirmPriceStr], ['2026-11-07', '11月7日 周六', '¥479.00'])
  page.onConfirmAdd()
  const item = env.store['skipass_cart_v1'].items[0]
  assert.deepEqual([item.date, item.price, item.count], ['2026-11-07', 479, 1])
  assert.equal(page.data.selectedDate, '2026-11-07')
  assert.equal(page.data.showConfirm, false)
  assert.deepEqual(env.toasts, [])
  assert.equal(env.navs[env.navs.length - 1], '/pages/ski_pass/skipass_cart')
  cleanup()
})

test('详情页：弹层里顾客改手机号和姓名，按改后的加入；不合法不让加，弹层留着', async () => {
  const env = setup({ staff: { id: 28 }, myInfo: {} })
  const page = await openDetail(env, { group: dayKey(), staffId: '28' })
  page.onAddToCart()
  page.onConfirmAdd()
  assert.deepEqual(env.toasts, ['请填写姓名'])
  page.onConfirmNameInput({ detail: { value: '张三' } })
  page.onConfirmAdd()
  assert.equal(env.toasts[1], '请填写正确的手机号')
  page.onConfirmCellInput({ detail: { value: '12345' } })
  page.onConfirmAdd()
  assert.equal(env.toasts[2], '请填写正确的手机号')
  assert.equal(page.data.showConfirm, true)
  assert.equal(env.store['skipass_cart_v1'], undefined)

  page.onConfirmCellInput({ detail: { value: ' 13800138000 ' } })
  page.onConfirmAdd()
  const cart = env.store['skipass_cart_v1']
  assert.deepEqual([cart.items[0].cell, cart.items[0].name, cart.items[0].price, cart.items[0].count], ['13800138000', '张三', 399, 1])
  assert.equal(cart.staffId, '28')
  assert.equal(cart.items[0].resort, '万龙')
  // 弹层里改过的手机号、姓名回写到页面，下一张默认就是这些
  assert.deepEqual([page.data.cell, page.data.name], ['13800138000', '张三'])
  // 加入后进购物车页
  assert.equal(env.navs[env.navs.length - 1], '/pages/ski_pass/skipass_cart')
  cleanup()
})

test('详情页：点「再改改」或点遮罩关闭弹层，什么都不加', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  page.onAddToCart()
  page.onCloseConfirm()
  assert.equal(page.data.showConfirm, false)
  assert.deepEqual(env.navs, [])
  assert.equal(env.store['skipass_cart_v1'], undefined)
  assert.equal(page.data.cartCount, 0)
  assert.deepEqual(env.toasts, [])
  cleanup()
})

test('详情页：相同的合并成一条；换一天是新的一条', async () => {
  const env = setup({ staff: { id: 28 }, myInfo: {} })
  const page = await openDetail(env, { group: dayKey() })
  page.onAddToCart()
  page.onConfirmNameInput({ detail: { value: '张三' } })
  page.onConfirmCellInput({ detail: { value: '13800138000' } })
  page.onConfirmAdd()
  addViaSheet(page)
  const cart = env.store['skipass_cart_v1']
  assert.equal(cart.items.length, 1)
  assert.equal(cart.items[0].count, 2)
  assert.equal(page.data.cartCount, 2)
  page.onSelectDay({ currentTarget: { dataset: { date: '2026-11-03', enabled: true } } })
  addViaSheet(page)
  assert.equal(env.store['skipass_cart_v1'].items.length, 2)
  assert.equal(page.data.cartCount, 3)
  assert.equal(env.requests.some(u => u.indexOf('ReserveSkiPass') >= 0), false)
  cleanup()
})

test('详情页：购物车满 10 张不能再加', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  for (let i = 0; i < 10; i++) addViaSheet(page)
  assert.equal(page.data.cartCount, 10)
  const navsBefore = env.navs.length
  addViaSheet(page)
  assert.equal(env.toasts[env.toasts.length - 1], '购物车最多 10 张票')
  assert.equal(page.data.cartCount, 10)
  assert.equal(env.navs.length, navsBefore) // 加不进去就不跳
  cleanup()
})

test('详情页：点购物车进购物车页', async () => {
  const env = setup({ staff: { id: 28 } })
  const page = await openDetail(env, { group: dayKey() })
  page.onOpenCart()
  assert.equal(env.navs[env.navs.length - 1], '/pages/ski_pass/skipass_cart')
  cleanup()
})

test('详情页：链接里的分组已经没有价格了，显示暂无价格而不是报错', async () => {
  const env = setup({ staff: { id: 28 }, products: [PRODUCTS[4]] })
  const page = await openDetail(env, { group: 'whatever' })
  assert.equal(page.data.hasPrice, false)
  assert.equal(page.data.canAdd, false)
  assert.deepEqual(page.data.months, [])
  cleanup()
})


test('扫码进雪票页时携带员工并覆盖已有购物车的归属', async () => {
  const env = setup()
  env.store.skipass_cart_v1 = { items: [{ key: 'existing', count: 1 }], staffId: '12' }
  const page = load(SELECTOR, env)
  page.onLoad({ scene: encodeURIComponent('s=42') })
  await settle()
  assert.equal(String(page.data.staffId), '42')
  assert.equal(String(env.store.skipass_cart_v1.staffId), '42')
  page.gotoDetail({ currentTarget: { dataset: { key: '1天日场' } } })
  assert.match(env.navs[env.navs.length - 1], /[?&]staffId=42/)
  cleanup()
})

test('小程序已打开时再次扫码，当前选购页也切换到新员工', async () => {
  const env = setup()
  env.app.globalData.entryRevision = 3
  env.app.globalData.skipassQrStaffId = '42'
  env.store.skipass_cart_v1 = { items: [{ key: 'existing', count: 1 }], staffId: '12' }
  const page = load(SELECTOR, env)
  page.onLoad({})
  page.onShow()
  await settle()
  assert.equal(String(page.data.staffId), '42')
  assert.equal(String(env.store.skipass_cart_v1.staffId), '42')
  cleanup()
})


test('扫码普通链接能恢复员工并更新购物车归属', async () => {
  const env = setup()
  env.store.skipass_cart_v1 = { items: [{ key: 'existing', count: 1 }], staffId: '12' }
  const page = load(SELECTOR, env)
  page.onLoad({ q: encodeURIComponent('https://mini.snowmeet.top/mapp/skipass_book?staffId=42') })
  await settle()
  assert.equal(String(page.data.staffId), '42')
  assert.equal(String(env.store.skipass_cart_v1.staffId), '42')
  cleanup()
})
