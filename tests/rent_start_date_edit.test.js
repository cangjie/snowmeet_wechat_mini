const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage } = require('./reception_harness.js')

function page() {
  global.getApp = () => ({ globalData: { sessionKey: 'test', staff: { title_level: 300 }, uiProfile: {}, requestPrefix: 'https://example.test/api/' } })
  global.wx = { showModal() {}, showToast() {}, showLoading() {}, hideLoading() {} }
  return loadPage('pages/admin/rent/rent_order_detail/rent_order_detail.js', {})
}

function rental() { return { id: 1, valid: 1, settled: 0, guaranty: 0, start_date: new Date().toISOString(), rentItems: [{ valid: 1, status: '已发放', logs: [] }], details: [], pricePresets: [] } }
function order(r, date) { return { id: 2, valid: 1, closed: 0, create_date: date, rentals: [r], availablePayments: [], retails: [] } }

test('仅当天创建且在租的商品显示修改入口', () => {
  const p = page()
  const today = new Date().toISOString()
  assert.equal(p.renderOrder(order(rental(), today)).rentals[0]._canEditStart, true)
  const yesterday = new Date(Date.now() - 86400000).toISOString()
  assert.equal(p.renderOrder(order(rental(), yesterday)).rentals[0]._canEditStart, false)
  const returned = rental(); returned.settled = 1
  assert.equal(p.renderOrder(order(returned, today)).rentals[0]._canEditStart, false)
  const unissued = rental(); unissued.rentItems[0].status = '未发放'
  assert.equal(p.renderOrder(order(unissued, today)).rentals[0]._canEditStart, false)
})

test('修改记录按商品展示操作者和前后时间', () => {
  const p = page()
  p.setData({ _startHistoryByRental: { 1: [{ staffName: '店员', previous: '2026-12-06 10:00:00', current: '2026-12-07 00:00:00', changedAt: '2026-12-06T12:00:00' }] } })
  p.onStartHistory({ currentTarget: { dataset: { id: 1 } } })
  assert.equal(p.data._startHistoryShow, true)
  assert.deepEqual(p.data._startHistoryRows[0], { staffName: '店员', previous: '2026-12-06 10:00:00', current: '2026-12-07 00:00:00', changedAt: '2026-12-06 12:00:00' })
})

test('起租日改到未来后，卡片租金与已生成的租金小计一致', () => {
  const p = page()
  const r = rental()
  const future = new Date(); future.setDate(future.getDate() + 1); future.setHours(0, 0, 0, 0)
  r.start_date = future.toISOString()
  r.details = [{ id: 11, charge_type: '租金', valid: 0, rental_date: new Date().toISOString(), amount: 150 },
    { id: 12, charge_type: '租金', valid: 1, rental_date: future.toISOString(), amount: 180 }]
  r.totalSummary = 180
  const result = p.renderOrder(order(r, new Date().toISOString())).rentals[0]
  assert.equal(result._rentDisplayStr, '¥180.00')
  assert.equal(result.totalSummaryStr, '¥180.00')
})

test('确认修改时提交原时间和所选的新时间，成功后刷新', async () => {
  const p = page()
  const d = new Date(); d.setDate(d.getDate() + 1)
  const date = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-')
  const old = '2026-12-06T10:00:00'
  p.setData({ order: { rentals: [{ id: 7 }] }, _startEditRidx: 0, _startEditExpected: old, _startEditDate: date, _startEditTime: '14:30', _startEditShow: true })
  let sent, refreshed = false
  p.getData = () => { refreshed = true }
  global.wx.showModal = x => x.success({ confirm: true })
  global.wx.request = x => { sent = x; x.success({ statusCode: 200, data: { code: 0, data: {} } }) }
  p.onStartEditConfirm()
  await new Promise(resolve => setImmediate(resolve))
  assert.match(sent.url, /ChangeRentalStartDateByStaff\/7/)
  assert.deepEqual(sent.data, { expectedStart: old, start: date + 'T14:30:00' })
  assert.equal(refreshed, true)
  assert.equal(p.data._startEditShow, false)
})
