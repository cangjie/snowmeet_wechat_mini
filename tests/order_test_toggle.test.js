const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const { loadComponent, settle } = require('./reception_harness.js')

// 订单详情页的「营业 / 测试订单」小组件：只有系统管理员（职级 >= 300）看得到、点得动。
const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')

async function mount({ level = 300, isTest = 0, confirm = true, fail = false } = {}) {
  const calls = [], modals = [], toasts = []
  global.getApp = () => ({
    loginPromiseNew: Promise.resolve(),
    globalData: { sessionKey: 'key+1==', staff: level == null ? null : { id: 9, title_level: level } }
  })
  global.wx = {
    showModal(o) { modals.push(o); o.success({ confirm, cancel: !confirm }) },
    showToast(o) { toasts.push(o) }
  }
  const fakeData = {
    setOrderTestByStaffPromise: (orderId, next, sessionKey) => {
      calls.push([orderId, next, sessionKey])
      return fail ? Promise.reject(new Error('没有权限')) : Promise.resolve(null)
    }
  }
  const toggle = loadComponent('components/order_test_toggle/index.js', fakeData)
  toggle.setProperty('orderId', 55)
  toggle.setProperty('isTest', isTest)
  toggle.invokeLifecycle('attached')
  await settle()
  return { toggle, calls, modals, toasts }
}

test('职级 300 看得到按钮；100、299、没登录员工都看不到', async () => {
  assert.equal((await mount({ level: 300 })).toggle.data.visible, true)
  for (const level of [100, 299, null]) {
    assert.equal((await mount({ level })).toggle.data.visible, false, '职级 ' + level)
  }
})

test('看不到按钮的人即使触发点击，也不弹窗、不发请求', async () => {
  const { toggle, calls, modals } = await mount({ level: 200 })
  toggle.onToggle()
  await settle()
  assert.equal(modals.length, 0)
  assert.equal(calls.length, 0)
})

test('营业订单点一下：先确认，再设为测试，并通知页面', async () => {
  const { toggle, calls, modals } = await mount({ isTest: 0 })
  toggle.onToggle()
  await settle()
  assert.match(modals[0].content, /测试订单不计入营业数据/)
  assert.deepEqual(calls, [[55, true, 'key+1==']])
  assert.deepEqual(toggle.events, [{ name: 'changed', detail: { isTest: 1 } }])
  assert.equal(toggle.data.busy, false)
})

test('测试订单点一下：设回营业', async () => {
  const { toggle, calls, modals } = await mount({ isTest: 1 })
  toggle.onToggle()
  await settle()
  assert.match(modals[0].content, /计入营业数据/)
  assert.deepEqual(calls, [[55, false, 'key+1==']])
  assert.deepEqual(toggle.events, [{ name: 'changed', detail: { isTest: 0 } }])
})

test('弹窗点取消：不发请求', async () => {
  const { toggle, calls } = await mount({ confirm: false })
  toggle.onToggle()
  await settle()
  assert.equal(calls.length, 0)
  assert.equal(toggle.events.length, 0)
})

test('请求失败：不通知页面，按钮可以再点', async () => {
  const { toggle } = await mount({ fail: true })
  toggle.onToggle()
  await settle()
  assert.equal(toggle.events.length, 0)
  assert.equal(toggle.data.busy, false)
})

test('接口：POST 到 Order/SetOrderTestByStaff，会话密钥做编码', async () => {
  const requests = []
  global.getApp = () => ({ globalData: { requestPrefix: 'https://x/api/' } })
  global.wx = {}
  const utilPath = require.resolve('../utils/util.js')
  const dataPath = require.resolve('../utils/data.js')
  const saved = [require.cache[utilPath], require.cache[dataPath]]
  delete require.cache[dataPath]
  require.cache[utilPath] = { id: utilPath, filename: utilPath, loaded: true, exports: { performWebRequest: (url, body) => { requests.push([url, body]); return Promise.resolve() } } }
  try {
    const data = require(dataPath)
    await data.setOrderTestByStaffPromise(55, true, 'key+1==')
    await data.setOrderTestByStaffPromise(55, false, 'key+1==')
  } finally {
    delete require.cache[dataPath]
    if (saved[0]) require.cache[utilPath] = saved[0]; else delete require.cache[utilPath]
    if (saved[1]) require.cache[dataPath] = saved[1]
  }
  assert.deepEqual(requests, [
    ['https://x/api/Order/SetOrderTestByStaff/55?isTest=true&sessionKey=key%2B1%3D%3D', {}],
    ['https://x/api/Order/SetOrderTestByStaff/55?isTest=false&sessionKey=key%2B1%3D%3D', {}]
  ])
})

const PAGES = [
  ['租赁', 'pages/admin/rent/rent_order_detail/rent_order_detail'],
  ['养护', 'pages/admin/care/care_order_detail/care_order_detail'],
  ['零售', 'pages/admin/retail/retail_order_detail'],
  ['餐饮', 'pages/restaurant/order_detail/index']
]

test('租赁、养护、零售、餐饮四个订单详情页都接了这个组件', () => {
  for (const [name, page] of PAGES) {
    const json = JSON.parse(read(page + '.json'))
    assert.equal(json.usingComponents['order-test-toggle'], '/components/order_test_toggle/index', name)
    const wxml = read(page + '.wxml')
    assert.match(wxml, /<order-test-toggle[^>]*order-id="\{\{order\.id\}\}"[^>]*is-test="\{\{order\.is_test\}\}"[^>]*bind:changed="onOrderTestChanged"/, name)
    assert.match(read(page + '.js'), /onOrderTestChanged\(e\)/, name)
  }
})

test('内部养护批次页不显示这个按钮', () => {
  assert.match(read('pages/admin/care/care_order_detail/care_order_detail.wxml'), /<order-test-toggle wx:if="\{\{order\.type === '养护'\}\}"/)
})
