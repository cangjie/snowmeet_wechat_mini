// 选桌名单：采集机每天从美团抓的桌台，带号码的先选前缀再选号码，其余按拼音排在后面
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle, tap } = require('./reception_harness.js')
const tables = require('../utils/restaurant_tables.js')

const LIST = [{ name: '前门冷柜', pinyin: 'QMLG' }, { name: '厅10', pinyin: 'T10' }, { name: '厅2', pinyin: 'T2' }, { name: '露台1A', pinyin: 'LT1A' }, { name: '露台3', pinyin: 'LT3' },
  { name: '露台1B', pinyin: 'LT1B' }, { name: 'VIP', pinyin: 'VIP' }, { name: '后门冷柜', pinyin: 'HMLG' }, { name: '88', pinyin: '88' }]

test('分组和排序', () => {
  const l = tables.layout(LIST)
  assert.deepEqual(l.areas, ['厅', '露台', '88', '后门冷柜', '前门冷柜', 'VIP'])
  assert.deepEqual(l.numbers, { 厅: [2, 10], 露台: ['1A', '1B', 3] })
  assert.deepEqual(tables.locate(l, '露台1B'), { area: '露台', number: '1B' })
  assert.deepEqual(tables.locate(l, '后门冷柜'), { area: '后门冷柜', number: null })
  for (const name of ['厅3', '吧1', '厅', '', null]) assert.equal(tables.locate(l, name), null)
  assert.equal(tables.DEFAULT_TABLES.length, 35)
})

function env(t, respond) {
  const storage = {}
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 's', requestPrefix: 'https://example.test/api/' } })
  global.wx = { showToast() {}, showModal() {}, redirectTo() {}, navigateTo() {}, getStorageSync: k => storage[k] || '', setStorageSync: (k, v) => { storage[k] = v }, removeStorageSync() {} }
  const util = require('../utils/util.js'), original = util.performWebRequest
  util.performWebRequest = async url => { if (!/MeituanCollector\/Tables\?/.test(url)) throw new Error('x'); return respond() }
  t.after(() => { util.performWebRequest = original; delete global.wx; delete global.getApp })
  return storage
}

test('取到新名单就存下来；取不到用上次的', async t => {
  let online = true
  env(t, () => { if (!online) throw new Error('x'); return { tables: LIST } })
  assert.ok(tables.cached().areas.includes('教室'))
  assert.deepEqual((await tables.refresh()).areas.slice(0, 2), ['厅', '露台'])
  online = false
  assert.equal(await tables.refresh(), null)
  assert.deepEqual(tables.cached().areas.slice(0, 2), ['厅', '露台'])
})

test('自助收款页：按最新名单选桌，单独的桌点一下就选中', async t => {
  env(t, () => ({ tables: LIST }))
  const page = loadPage('pages/restaurant/self_pay_staff/index.js', {})
  t.after(() => page.stop())
  page.onLoad(); await settle()
  assert.deepEqual(page.data.areas, ['厅', '露台', '88', '后门冷柜', '前门冷柜', 'VIP', '散台', '自定义'])
  page.areaTap(tap({ area: '露台' })); await page.numberTap(tap({ number: '1A' }))
  assert.deepEqual(page.data.tables, [{ tableNo: '露台1A' }])
  await page.areaTap(tap({ area: '后门冷柜' }))
  assert.deepEqual(page.data.tables, [{ tableNo: '后门冷柜' }]); assert.deepEqual(page.data.numbers, [])
})

test('正在选的区域从名单里没了就取消选中，还在就更新号码', async t => {
  env(t, () => ({ tables: LIST }))
  const page = loadPage('pages/restaurant/self_pay_staff/index.js', {})
  t.after(() => page.stop())
  page.onLoad()
  page.areaTap(tap({ area: '厅' })); assert.equal(page.data.numbers.length, 8)
  await settle(); assert.deepEqual(page.data.numbers, [2, 10]); assert.equal(page.data.area, '厅')
  page.areaTap(tap({ area: '露台' })); page.applyTableList(tables.layout([{ name: '厅1' }]))
  assert.equal(page.data.area, ''); assert.deepEqual(page.data.numbers, [])
})

test('接待开单：单独的桌不用选号码；带字母的号码也能选', async t => {
  env(t, () => ({ tables: LIST }))
  const page = loadPage('pages/admin/reception/recept_new.js', {})
  await page.onLoad({ bizType: 'restaurant' }); await settle()
  assert.deepEqual(page.data.restaurantAreas, ['厅', '露台', '88', '后门冷柜', '前门冷柜', 'VIP', '自定义'])
  const name = () => page.data.restaurantDisplayTables[0].tableName
  page.onRestaurantAreaTap(tap({ area: '后门冷柜' })); assert.equal(name(), '后门冷柜')
  page.onRestaurantAreaTap(tap({ area: '露台' })); assert.equal(name(), '')
  page.onRestaurantNumberTap(tap({ number: '1B' })); assert.equal(name(), '露台1B')
})
