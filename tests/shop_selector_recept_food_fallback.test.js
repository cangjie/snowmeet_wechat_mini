// 开单场景（scene='recept'）的门店选择：首项「请选择门店」、不默认选店，beacon 命中才选中，没命中由店员手动选
const test = require('node:test')
const assert = require('node:assert/strict')

const UUID = '12345678-1234-1234-1234-123456789ABC'
const SERVICE = { id: 1, name: '万龙服务中心', sale: 1, rent: 0, care: 1, restuarant: 0 }
const EXPERIENCE = { id: 10, name: '万龙体验中心', sale: 1, rent: 1, care: 0, restuarant: 0 }

function load(shops, staff) {
  const utilPath = require.resolve('../utils/util.js')
  const componentPath = require.resolve('../components/shop_selector/shop_selector.js')
  const originalUtil = require.cache[utilPath]
  delete require.cache[componentPath]
  require.cache[utilPath] = { id: utilPath, filename: utilPath, loaded: true, exports: { performWebRequest: async () => shops } }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://x/api/', staff: staff || { base_shop_id: 10 } } })
  let definition = null
  global.Component = value => { definition = value }
  require(componentPath)
  delete global.Component
  if (originalUtil) require.cache[utilPath] = originalUtil
  else delete require.cache[utilPath]

  const events = []
  const toasts = []
  const wxCalls = { beaconHandler: null }
  global.wx = {
    getSystemInfoSync: () => ({ platform: 'devtools' }),
    stopBeaconDiscovery(o) { if (o && o.complete) o.complete() },
    startBeaconDiscovery(o) { o.success({}) },
    onBeaconUpdate(fn) { wxCalls.beaconHandler = fn },
    offBeaconUpdate() {},
    onBeaconServiceChange() {},
    stopBluetoothDevicesDiscovery(o) { if (o && o.complete) o.complete() },
    closeBluetoothAdapter() {},
    showToast(o) { toasts.push(o.title) }
  }
  const instance = {
    properties: { scene: 'recept', defaultShop: '', fallbackShop: '多呆一会儿吧' },
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(values) { Object.assign(this.data, values) },
    triggerEvent(name, detail) { if (name === 'ShopSelected') events.push(detail) }
  }
  Object.keys(definition.methods).forEach(name => { instance[name] = definition.methods[name].bind(instance) })
  return { definition, instance, events, toasts, wxCalls }
}

function cleanup(instance) {
  instance._stopScan()
  delete global.getApp
  delete global.wx
}

const flush = () => new Promise(resolve => setImmediate(resolve))

const FOOD = { id: 12, name: '多呆一会儿吧', sale: 0, rent: 0, care: 0, restuarant: 1 }

test('没有 beacon 配置时选择餐饮门店', async () => {
  const ctx = load([SERVICE, FOOD])
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  assert.equal(ctx.events.at(-1).shop, FOOD.name)
  assert.equal(ctx.events.at(-1).restuarant, 1)
  cleanup(ctx.instance)
})

test('扫描超时未匹配时选择餐饮门店', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load([{ ...SERVICE, beacon_uuid: UUID }, FOOD])
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  t.mock.timers.tick(30000)
  assert.equal(ctx.events.at(-1).shop, FOOD.name)
  cleanup(ctx.instance)
})

test('扫描期间手选其他门店后不得被兜底覆盖', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load([{ ...SERVICE, beacon_uuid: UUID }, FOOD])
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  ctx.instance.selectChanged({ detail: { value: 1 } })
  t.mock.timers.tick(30000)
  assert.equal(ctx.events.at(-1).shop, SERVICE.name)
  assert.equal(ctx.events.length, 1)
  cleanup(ctx.instance)
})

test('iOS 扫描启动失败时选择餐饮门店', async () => {
  const ctx = load([{ ...SERVICE, beacon_uuid: UUID }, FOOD])
  wx.startBeaconDiscovery = o => o.fail({ errCode: 1 })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  assert.equal(ctx.events.at(-1).shop, FOOD.name)
  cleanup(ctx.instance)
})

test('识别到已配置 beacon 时优先选择匹配门店', async () => {
  const ctx = load([{ ...SERVICE, beacon_uuid: UUID }, FOOD])
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID, major: 1, minor: 1, rssi: -50 }] })
  assert.equal(ctx.events.at(-1).shop, SERVICE.name)
  cleanup(ctx.instance)
})

test('门店列表没有兜底门店时保持未选，不虚构门店', async () => {
  const ctx = load([SERVICE])
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  assert.deepEqual(ctx.events, [])
  assert.equal(ctx.instance.data.name_list[0], '请选择门店')
  cleanup(ctx.instance)
})

test('Android 蓝牙不可用时选择餐饮门店', async () => {
  const ctx = load([{ ...SERVICE, beacon_uuid: UUID }, FOOD])
  wx.getSystemInfoSync = () => ({ platform: 'android' })
  wx.openBluetoothAdapter = o => o.fail({ errCode: 10001 })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()
  assert.equal(ctx.events.at(-1).shop, FOOD.name)
  cleanup(ctx.instance)
})
