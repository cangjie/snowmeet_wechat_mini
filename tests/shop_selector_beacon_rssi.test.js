const test = require('node:test')
const assert = require('node:assert/strict')

const UUID_FLAGSHIP = '01122334-4556-6778-899A-ABBCCDDEEF02'
const UUID_DUODAI = '01122334-4556-6778-899A-ABBCCDDEEF03'
const MAC_FLAGSHIP = '18:69:0A:E0:F7:CD'
const MAC_DUODAI = '6C:E4:A4:01:0B:14'

const SHOPS = [
  { id: 9, name: '崇礼旗舰店', sale: 1, rent: 1, care: 1, restuarant: 0, beacon_mac: MAC_FLAGSHIP, beacon_uuid: UUID_FLAGSHIP },
  { id: 12, name: '多呆一会儿吧', sale: 0, rent: 0, care: 0, restuarant: 1, beacon_mac: MAC_DUODAI, beacon_uuid: UUID_DUODAI }
]

function load({ platform = 'ios', shops = SHOPS } = {}) {
  const utilPath = require.resolve('../utils/util.js')
  const componentPath = require.resolve('../components/shop_selector/shop_selector.js')
  const originalUtil = require.cache[utilPath]
  delete require.cache[componentPath]
  require.cache[utilPath] = { id: utilPath, filename: utilPath, loaded: true, exports: { performWebRequest: async () => shops } }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://x/api/', staff: { base_shop_id: 9 } } })
  let definition = null
  global.Component = value => { definition = value }
  require(componentPath)
  delete global.Component
  if (originalUtil) require.cache[utilPath] = originalUtil
  else delete require.cache[utilPath]

  const events = []
  const wxCalls = { beaconHandler: null, foundHandler: null }
  global.wx = {
    getSystemInfoSync: () => ({ platform }),
    stopBeaconDiscovery(o) { if (o && o.complete) o.complete() },
    startBeaconDiscovery(o) { o.success({}) },
    onBeaconUpdate(fn) { wxCalls.beaconHandler = fn },
    offBeaconUpdate() {},
    onBeaconServiceChange() {},
    openBluetoothAdapter(o) { o.success({}) },
    getBluetoothAdapterState(o) { o.success({ available: true, discovering: false }) },
    startBluetoothDevicesDiscovery(o) { o.success({}) },
    onBluetoothDeviceFound(fn) { wxCalls.foundHandler = fn },
    offBluetoothDeviceFound() {},
    stopBluetoothDevicesDiscovery(o) { if (o && o.complete) o.complete() },
    closeBluetoothAdapter() {},
    showToast() {}
  }
  const instance = {
    properties: { scene: 'recept', defaultShop: '' },
    data: JSON.parse(JSON.stringify(definition.data)),
    setData(values) { Object.assign(this.data, values) },
    triggerEvent(name, detail) { if (name === 'ShopSelected') events.push(detail) }
  }
  Object.keys(definition.methods).forEach(name => { instance[name] = definition.methods[name].bind(instance) })
  return { definition, instance, events, wxCalls }
}

function cleanup(instance) {
  instance._stopScan()
  delete global.getApp
  delete global.wx
}

const flush = () => new Promise(resolve => setImmediate(resolve))

test('iOS 过滤 rssi=0（未知信号），不被地下一层多呆一会儿吧误选中', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load({ platform: 'ios' })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()

  // 仅收到 rssi=0 时不得触发选店
  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_DUODAI, major: 1, minor: 1, rssi: 0 }] })
  t.mock.timers.tick(2000)
  assert.deepEqual(ctx.events, [])

  // 同批出现 rssi=0 与旗舰店 rssi=-60，忽略 0 后选中崇礼旗舰店
  ctx.wxCalls.beaconHandler({
    beacons: [
      { uuid: UUID_DUODAI, major: 1, minor: 1, rssi: 0 },
      { uuid: UUID_FLAGSHIP, major: 1, minor: 1, rssi: -60 }
    ]
  })
  t.mock.timers.tick(2000)
  assert.equal(ctx.events.at(-1).shop, '崇礼旗舰店')
  cleanup(ctx.instance)
})

test('iOS 多店采样窗口防抢先锁定：多呆先到(-82)，800ms后旗舰(-56)到达，窗口结算选中旗舰店', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load({ platform: 'ios' })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()

  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_DUODAI, major: 1, minor: 1, rssi: -82 }] })
  t.mock.timers.tick(800)
  assert.deepEqual(ctx.events, [], '采样窗口内不应提前锁店')

  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_FLAGSHIP, major: 1, minor: 1, rssi: -56 }] })
  t.mock.timers.tick(1200)
  assert.equal(ctx.events.at(-1).shop, '崇礼旗舰店')
  cleanup(ctx.instance)
})

test('Android 多店采样窗口防抢先锁定：按 MAC 采集并在窗口结算选出信号更强门店', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load({ platform: 'android' })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()

  ctx.wxCalls.foundHandler({ devices: [{ deviceId: MAC_DUODAI, RSSI: -80 }] })
  t.mock.timers.tick(500)
  assert.deepEqual(ctx.events, [])

  ctx.wxCalls.foundHandler({ devices: [{ deviceId: MAC_FLAGSHIP, RSSI: -54 }] })
  t.mock.timers.tick(1500)
  assert.equal(ctx.events.at(-1).shop, '崇礼旗舰店')
  cleanup(ctx.instance)
})

test('中位数抗单帧 RSSI 毛刺：多呆偶发强帧(-40)但中位(-84)弱于旗舰(-59)', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load({ platform: 'ios' })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()

  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_DUODAI, major: 1, minor: 1, rssi: -85 }] })
  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_DUODAI, major: 1, minor: 1, rssi: -84 }] })
  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_DUODAI, major: 1, minor: 1, rssi: -40 }] })
  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_FLAGSHIP, major: 1, minor: 1, rssi: -60 }] })
  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_FLAGSHIP, major: 1, minor: 1, rssi: -58 }] })
  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_FLAGSHIP, major: 1, minor: 1, rssi: -59 }] })
  t.mock.timers.tick(2000)
  assert.equal(ctx.events.at(-1).shop, '崇礼旗舰店')
  cleanup(ctx.instance)
})

test('2 秒采样窗口内店员手动选店，窗口到期后不得覆盖手动选择', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load({ platform: 'ios' })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()

  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_DUODAI, major: 1, minor: 1, rssi: -75 }] })
  ctx.instance.selectChanged({ detail: { value: 1 } }) // 手选崇礼旗舰店
  assert.equal(ctx.events.at(-1).shop, '崇礼旗舰店')

  t.mock.timers.tick(2000)
  assert.equal(ctx.events.length, 1)
  assert.equal(ctx.events[0].shop, '崇礼旗舰店')
  cleanup(ctx.instance)
})

test('极弱穿墙信号(< -95 dBm)不计入有效命中', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const ctx = load({ platform: 'ios' })
  ctx.definition.lifetimes.ready.call(ctx.instance)
  await flush()

  ctx.wxCalls.beaconHandler({ beacons: [{ uuid: UUID_DUODAI, major: 1, minor: 1, rssi: -98 }] })
  t.mock.timers.tick(2000)
  assert.deepEqual(ctx.events, [])
  cleanup(ctx.instance)
})
