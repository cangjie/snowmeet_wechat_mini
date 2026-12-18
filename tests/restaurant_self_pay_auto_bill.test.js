// 餐饮自助收款店员出码页：选好桌号后自动把这桌美团未结账单的应收填进「美团账单金额」（用户 2026-12-12 要求）。
// 多张未结账单填合计；店员自己填过或改过的金额不覆盖；换桌时上一桌自动填的金额先清掉；刷新到新应收时跟着更新。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle, tap } = require('./reception_harness.js')
const restaurantOrder = require('../utils/restaurant_order.js')
const apiPath = require.resolve('../pages/restaurant/self_pay_api.js')

const pages = []
test.afterEach(() => pages.splice(0).forEach(p => p.stop()))

function unpaid(orderNo, receivable, tableNo = '卡2') {
  return { orderNo, status: 200, statusName: '待结账', tableNo, amount: receivable, discount: 0, receivable, payed: 0,
    orderTime: '2026-12-12 18:05', dishes: [] }
}

// byTable: 桌号 → 美团未结账单数组或 { orders, linkedOrders, recentLinkedOrder }
function staffPage(byTable) {
  const created = [], unpaidCalls = [], modals = [], navigated = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://example.test/api/' } })
  global.wx = {
    showToast() {},
    redirectTo() {},
    navigateTo(opts) { if (opts && opts.url) navigated.push(opts.url) },
    showModal(opts) { modals.push(opts) }
  }
  const fake = {
    create: async (tables, mode, billAmount, payChannel, meituanOrderNo) => {
      created.push([tables[0].tableNo, billAmount, meituanOrderNo || ''])
      return { id: 100 + created.length, qrText: 'q' + created.length }
    },
    staff: async () => ({ stage: 'waiting_scan' }),
    meituanUnpaid: async (tableNo, refresh) => {
      unpaidCalls.push([tableNo, refresh])
      const raw = byTable[tableNo]
      const v = typeof raw === 'function' ? raw() : raw
      if (Array.isArray(v)) {
        return { collectorOnline: true, lastRoundAt: '2026-12-12 18:10:00', orders: v, linkedOrders: [], recentLinkedOrder: null }
      }
      if (v && typeof v === 'object') {
        return Object.assign({ collectorOnline: true, lastRoundAt: '2026-12-12 18:10:00', orders: [], linkedOrders: [], recentLinkedOrder: null }, v)
      }
      return { collectorOnline: true, lastRoundAt: '2026-12-12 18:10:00', orders: [], linkedOrders: [], recentLinkedOrder: null }
    }
  }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: fake }
  let page
  try { page = loadPage('pages/restaurant/self_pay_staff/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  page.onLoad()
  pages.push(page)
  const select = async (area, number) => { page.areaTap(tap({ area })); await page.numberTap(tap({ number })); await settle(); await settle() }
  return { page, created, unpaidCalls, modals, navigated, select }
}

test('美团应收合计：单张取应收，多张相加保留两位小数，没有单返回空串', () => {
  const fmt = list => list.map(restaurantOrder.formatMeituanOrder)
  assert.equal(restaurantOrder.meituanBillTotal(fmt([unpaid('A', 135)])), '135')
  assert.equal(restaurantOrder.meituanBillTotal(fmt([unpaid('A', 100.5), unpaid('B', 50.25)])), '150.75')
  assert.equal(restaurantOrder.meituanBillTotal(fmt([unpaid('A', 0.1), unpaid('B', 0.2)])), '0.3')
  assert.equal(restaurantOrder.meituanBillTotal([]), '')
  // 已结账的不算（接口只回未结账单，这里再保险一次）
  assert.equal(restaurantOrder.meituanBillTotal(fmt([{ ...unpaid('A', 99), status: 300 }])), '')
})

test('选好桌号后自动填入这桌美团未结账单的应收并立即出码', async () => {
  const { page, created, select } = staffPage({ '卡2': [unpaid('0003', 135)] })
  await select('卡', 2)
  assert.equal(page.data.bill, '135')
  assert.equal(page.data.issued, '135')
  assert.equal(page.data.selectedMeituanOrderNo, '0003')
  assert.deepEqual(created, [['卡2', 135, '0003']])
  assert.match(page.data.autoBillNote, /0003/)
})

test('这桌有多张未结账单时仅优先匹配最新一张，不相加', async () => {
  const { page, created, select } = staffPage({ '卡2': [unpaid('0003', 100.5), unpaid('0004', 50)] })
  await select('卡', 2)
  assert.equal(page.data.bill, '100.5')
  assert.equal(page.data.selectedMeituanOrderNo, '0003')
  assert.deepEqual(created, [['卡2', 100.5, '0003']])
  assert.match(page.data.autoBillNote, /最新.*0003/)
})

test('店员先填了金额：不覆盖，但仍绑定匹配到的美团单号', async () => {
  const { page, created, select } = staffPage({ '卡2': [unpaid('0003', 135)] })
  page.billInput({ detail: { value: '88' } })
  await select('卡', 2)
  assert.equal(page.data.bill, '88')
  assert.deepEqual(created, [['卡2', 88, ''], ['卡2', 88, '0003']])
  assert.equal(page.data.autoBillNote, '')
})

test('自动填入后店员改了金额：刷新不再覆盖', async () => {
  let receivable = 135
  const { page, created, select } = staffPage({ '卡2': () => [unpaid('0003', receivable)] })
  await select('卡', 2)
  page.billInput({ detail: { value: '120' } })
  assert.equal(page.data.autoBillNote, '')
  await page.billDone()
  receivable = 160
  await page.refreshMeituan(); await settle()
  assert.equal(page.data.bill, '120')
  assert.deepEqual(created, [['卡2', 135, '0003'], ['卡2', 120, '0003']])
})

test('还是自动填的金额时刷新到新应收（加了菜）：跟着更新并重新出码', async () => {
  let receivable = 135
  const { page, created, unpaidCalls, select } = staffPage({ '卡2': () => [unpaid('0003', receivable)] })
  await select('卡', 2)
  receivable = 173
  await page.refreshMeituan(); await settle()
  assert.deepEqual(unpaidCalls, [['卡2', false], ['卡2', true]])
  assert.equal(page.data.bill, '173')
  assert.deepEqual(created, [['卡2', 135, '0003'], ['卡2', 173, '0003']])
})

test('换到没有未结账单的桌：上一桌自动填的金额清掉，并弹出未匹配提示', async () => {
  const { page, created, modals, select } = staffPage({ '卡2': [unpaid('0003', 135)], '卡3': [] })
  await select('卡', 2)
  await select('卡', 3)
  assert.equal(page.data.bill, '')
  assert.equal(page.data.qr, '')
  assert.equal(page.data.autoBillNote, '')
  assert.deepEqual(created, [['卡2', 135, '0003']])
  assert.equal(modals.length, 1)
  assert.equal(modals[0].title, '未匹配到美团订单')
})

test('该桌只有已关联过小程序的美团单时弹窗询问是否跳转订单明细', async () => {
  const linked = { ...unpaid('0009', 188, '卡3'), orderId: 456, orderCode: 'QJ_CY_261218_00001' }
  const { modals, navigated, select } = staffPage({ '卡3': { orders: [], linkedOrders: [linked] } })
  await select('卡', 3)
  assert.equal(modals.length, 1)
  assert.equal(modals[0].title, '该桌未匹配到新的美团订单')
  assert.match(modals[0].content, /QJ_CY_261218_00001/)
  modals[0].success({ confirm: true })
  assert.deepEqual(navigated, ['/pages/restaurant/order_detail/index?id=456'])
})

test('换到另一张有未结账单的桌：填新桌的应收', async () => {
  const { page, created, select } = staffPage({ '卡2': [unpaid('0003', 135)], '厅1': [unpaid('0002', 43, '厅1')] })
  await select('卡', 2)
  await select('厅', 1)
  assert.equal(page.data.bill, '43')
  assert.deepEqual(created, [['卡2', 135, '0003'], ['厅1', 43, '0002']])
})

test('出码页在账单金额下显示自动填入的提示', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/restaurant/self_pay_staff/index.wxml'), 'utf8')
  assert.match(wxml, /autoBillNote/)
})
