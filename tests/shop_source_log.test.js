// 开单门店来源记录：选店组件说明门店是自动识别 / 手动选择 / 自动兜底，开单页在订单生成后静默上报一次
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle } = require('./reception_harness.js')

const WANLONG = { id: 1, name: '万龙服务中心', sale: 1, rent: 1, care: 1, restuarant: 0, beacon_mac: '70:D0:7E:BB:6C:9E', beacon_uuid: '01122334-4556-6778-899A-ABBCCDDEEF01' }
const FLAGSHIP = { id: 9, name: '崇礼旗舰店', sale: 1, rent: 1, care: 1, restuarant: 0, beacon_mac: '18:69:0A:E0:F7:CD', beacon_uuid: '01122334-4556-6778-899A-ABBCCDDEEF02' }
const FOOD = { id: 12, name: '多呆一会儿吧', sale: 0, rent: 0, care: 0, restuarant: 1 }

function selector(scene, options) {
  const opts = options || {}
  const utilPath = require.resolve('../utils/util.js')
  const componentPath = require.resolve('../components/shop_selector/shop_selector.js')
  const originalUtil = require.cache[utilPath]
  delete require.cache[componentPath]
  require.cache[utilPath] = { id: utilPath, filename: utilPath, loaded: true, exports: { performWebRequest: async () => [WANLONG, FLAGSHIP, FOOD] } }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://x/api/', staff: {} } })
  let definition = null
  global.Component = value => { definition = value }
  require(componentPath)
  delete global.Component
  if (originalUtil) require.cache[utilPath] = originalUtil
  else delete require.cache[utilPath]
  const events = []
  const calls = {}
  global.wx = {
    getSystemInfoSync: () => ({ platform: 'android' }),
    stopBeaconDiscovery() {},
    openBluetoothAdapter(o) { if (opts.bluetoothOff) o.fail({ errCode: 10001 }); else o.success({}) },
    getBluetoothAdapterState(o) { o.success({ available: true, discovering: false }) },
    startBluetoothDevicesDiscovery(o) { o.success({}) },
    onBluetoothDeviceFound(fn) { calls.found = fn },
    offBluetoothDeviceFound() {},
    stopBluetoothDevicesDiscovery() {},
    showToast() {}
  }
  const instance = {
    properties: { scene, defaultShop: '', fallbackShop: '多呆一会儿吧' },
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(values) { Object.assign(this.data, values) },
    triggerEvent(name, detail) { events.push({ name, detail }) }
  }
  Object.keys(definition.methods).forEach(name => { instance[name] = definition.methods[name].bind(instance) })
  return { definition, instance, events, calls, sources: () => events.filter(e => e.name === 'ShopSource').map(e => e.detail) }
}
const flush = () => new Promise(resolve => setImmediate(resolve))
const clean = () => { delete global.getApp; delete global.wx }

test('beacon 命中：来源是自动识别，带每家门店的信号和匹配方式，且先于 ShopSelected 发出', async t => {
  t.after(clean)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = selector('recept')
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  ctx.calls.found({ devices: [{ deviceId: FLAGSHIP.beacon_mac, RSSI: -60 }, { deviceId: WANLONG.beacon_mac, RSSI: -80 }] })
  ctx.calls.found({ devices: [{ deviceId: FLAGSHIP.beacon_mac, RSSI: -64 }] })
  t.mock.timers.tick(2000)
  const [source] = ctx.sources()
  assert.equal(source.shop, '崇礼旗舰店')
  assert.equal(source.source, '自动识别')
  assert.equal(source.platform, 'android')
  assert.equal(typeof source.waitMs, 'number')
  assert.deepEqual(source.beacons, [
    { shop: '崇礼旗舰店', rssi: -62, max: -60, count: 2, match: 'MAC 18690AE0F7CD' },
    { shop: '万龙服务中心', rssi: -80, max: -80, count: 1, match: 'MAC 70D07EBB6C9E' }
  ])
  assert.deepEqual(ctx.events.map(e => e.name), ['ShopSource', 'ShopSelected'])
})

test('自动识别后店员又手动改店：来源是手动选择，并留下原来自动选的门店和信号', async t => {
  t.after(clean)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = selector('recept')
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  ctx.calls.found({ devices: [{ deviceId: WANLONG.beacon_mac, RSSI: -55 }] })
  t.mock.timers.tick(2000)
  ctx.instance.selectChanged({ detail: { value: String(ctx.instance.data.name_list.indexOf('崇礼旗舰店')) } })
  const source = ctx.sources().at(-1)
  assert.equal(source.shop, '崇礼旗舰店')
  assert.equal(source.source, '手动选择')
  assert.equal(source.autoShop, '万龙服务中心')
  assert.equal(source.beacons[0].shop, '万龙服务中心')
})

test('没识别到时的兜底：超时和蓝牙打不开分别写明原因', async t => {
  t.after(clean)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const timeout = selector('recept')
  timeout.definition.lifetimes.ready.call(timeout.instance)
  await flush()
  t.mock.timers.tick(30000)
  assert.equal(timeout.sources()[0].source, '自动兜底')
  assert.equal(timeout.sources()[0].reason, '30 秒未识别到')
  assert.equal(timeout.sources()[0].shop, '多呆一会儿吧')
  const off = selector('recept', { bluetoothOff: true })
  off.definition.lifetimes.ready.call(off.instance)
  await flush()
  assert.equal(off.sources()[0].reason, '蓝牙未开或无权限')
})

test('查询 / 报表页不发来源事件', async t => {
  t.after(clean)
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = selector('')
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  ctx.calls.found({ devices: [{ deviceId: WANLONG.beacon_mac, RSSI: -55 }] })
  t.mock.timers.tick(2000)
  ctx.instance.selectChanged({ detail: { value: '1' } })
  assert.deepEqual(ctx.sources(), [])
})

for (const file of ['recept_member', 'recept_entry']) {
  test(file + '：来源随本次开单草稿带给开单页，且 wxml 已绑定事件', t => {
    t.after(clean)
    const storage = {}
    global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
    global.wx = { setStorageSync(k, v) { storage[k] = v }, navigateTo() {}, showToast() {} }
    const page = loadPage('pages/admin/reception/' + file + '.js', {})
    const go = () => file === 'recept_member' ? page._navigateToBusiness('retail')
      : page.onBizTap({ currentTarget: { dataset: { type: 'retail' } } })
    const pick = { shop: '万龙服务中心', sale: 1, rent: 1, care: 1 }
    page.shopSourceChanged({ detail: { shop: '万龙服务中心', source: '自动识别' } })
    page.shopSelected({ detail: pick })
    go()
    assert.equal(storage.reception_draft.shopSource.source, '自动识别')
    page.shopSelected({ detail: { ...pick, shop: '崇礼旗舰店' } }) // 来源与门店对不上时不带
    go()
    assert.equal(storage.reception_draft.shopSource, null)
    const wxml = require('node:fs').readFileSync(require('node:path').join(__dirname, '../pages/admin/reception/' + file + '.wxml'), 'utf8')
    assert.match(wxml, /bindShopSource="shopSourceChanged"/)
  })
}

async function newPage(t, options, draftSource, respond) {
  t.after(clean)
  const requests = []
  const toasts = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'a b', requestPrefix: 'https://x/api/' } })
  global.wx = {
    getStorageSync: () => ({ shopSource: draftSource }), setStorageSync() {},
    showToast(o) { toasts.push(o) }, request(o) { requests.push(o); if (respond) respond(o) }
  }
  const page = loadPage('pages/admin/reception/recept_new.js', {})
  page._restoreCareCardDraft = async () => {}
  await page.onLoad(options)
  return { page, requests, toasts }
}
const OK = o => o.success({ statusCode: 200, data: { code: 0 } })

test('订单生成后只上报一次；下一张新单再报', async t => {
  const source = { shop: '万龙服务中心', source: '手动选择', beacons: [] }
  const { page, requests } = await newPage(t, { bizType: 'maintain', shop: '万龙服务中心' }, source, OK)
  page._reportShopSource({ id: 0 })
  page._reportShopSource(null)
  assert.equal(requests.length, 0)
  page._reportShopSource({ id: 77 })
  page._reportShopSource({ id: 77 })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].url, 'https://x/api/Order/LogShopSource/77?sessionKey=a%20b')
  assert.equal(requests[0].method, 'POST')
  assert.deepEqual(requests[0].data, source)
  page._reportShopSource({ id: 78 })
  assert.equal(requests.length, 2)
})

test('后端还没有这个接口或断网：不提示、不抛错，最多试 3 次', async t => {
  const source = { shop: '万龙服务中心', source: '自动识别' }
  let n = 0
  const { page, requests, toasts } = await newPage(t, { bizType: 'maintain', shop: '万龙服务中心' }, source,
    o => { n++ % 2 ? o.fail({}) : o.success({ statusCode: 404, data: '' }) })
  for (let i = 0; i < 6; i++) page._reportShopSource({ id: 77 })
  assert.equal(requests.length, 3)
  assert.deepEqual(toasts, [])
})

test('找回 / 修改旧单、或草稿来源属于别的门店时不上报', async t => {
  const other = await newPage(t, { bizType: 'maintain', shop: '万龙服务中心' }, { shop: '崇礼旗舰店', source: '自动识别' }, OK)
  other.page._reportShopSource({ id: 77 })
  assert.equal(other.requests.length, 0)
  const old = await newPage(t, { bizType: 'maintain', shop: '万龙服务中心', orderId: '55' }, { shop: '万龙服务中心', source: '自动识别' }, OK)
  old.page._reportShopSource({ id: 55 })
  assert.equal(old.requests.length, 0)
})

test('养护、租赁、零售、餐饮四种开单在订单生成后都会上报', async t => {
  const source = { shop: '万龙服务中心', source: '自动识别' }
  const reply = o => o.success({ statusCode: 200, data: { code: 0, data: { id: 90, valid: 1, cares: [], rentals: [] } } })
  const { page, requests } = await newPage(t, { bizType: 'maintain', shop: '万龙服务中心' }, source, reply)
  Object.assign(global.wx, { showLoading() {}, hideLoading() {}, navigateTo() {} })
  page.selectComponent = () => null
  const reported = []
  page._reportShopSource = o => reported.push(o.id)
  page.data.order = { id: 0, shop: '万龙服务中心', cares: [{ equipment: '双板' }], rentals: [{ name: 'x' }] }
  await page._doSaveCareRecept()
  page.data.order = { id: 0, shop: '万龙服务中心', cares: [], rentals: [{ name: 'x' }] }
  await page._doSaveRentRecept()
  page.onRetailCheckout({ detail: { retail: { deal_price: 1 } } })
  await settle()
  page._restaurantNormalizeForm = () => ({})
  page._restaurantCurrentLine = () => ({ amount: 1, discount: 0, requestId: 'r' })
  page._createRestaurantOrder = async () => ({ id: 91 })
  page.data.restaurantTables = []
  page.data.restaurantHasCurrent = true
  await page.onRestaurantSubmit()
  assert.deepEqual(reported, [90, 90, 90, 91])
  assert.equal(requests.length, 3)
})
