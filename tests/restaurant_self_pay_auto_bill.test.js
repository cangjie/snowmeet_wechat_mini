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
function staffPage(byTable, preOrder = null) {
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
      return Object.assign({ id: 100 + created.length, qrText: 'q' + created.length }, preOrder)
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
  assert.equal(modals[0].title, '该桌已关联小程序订单')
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

// 新版后端：出码即建单并关联，再查时本页刚建的单会出现在 linkedOrders 里
function ownOrderPage() {
  const state = { linked: false, receivable: 135, orderId: 456, extra: [], paid: false }
  const own = { orderId: 456, orderCode: 'QJ_CY_261219_00004' }
  const ctx = staffPage({ '卡2': () => {
    const o = unpaid('0003', state.receivable)
    if (!state.linked) return [o]
    return { orders: state.extra, linkedOrders: [{ ...o, ...own, orderId: state.orderId, isPreCreatedUnpaid: !state.paid }] }
  } }, own)
  return { ...ctx, state }
}

test('本页刚生成的订单：刷新后保留金额和二维码，不弹窗', async () => {
  const { page, created, modals, select, state } = ownOrderPage()
  await select('卡', 2)
  const qr = page.data.qr
  assert.ok(qr)
  state.linked = true
  await page.refreshMeituan(); await settle()
  assert.equal(page.data.bill, '135')
  assert.equal(page.data.qr, qr)
  assert.equal(page.data.selectedMeituanOrderNo, '0003')
  assert.equal(page.data.meituanOrders.length, 1)
  assert.equal(page.data.meituanLinkedOrders.length, 0)
  assert.equal(created.length, 1)
  assert.equal(modals.length, 0)
})

test('本页刚生成的订单：看完明细返回，二维码和金额还在', async () => {
  const { page, created, modals, select, state } = ownOrderPage()
  await select('卡', 2)
  const qr = page.data.qr
  state.linked = true
  page.onHide(); page.onShow(); await settle(); await settle()
  assert.equal(page.data.bill, '135')
  assert.equal(page.data.qr, qr)
  assert.equal(created.length, 1)
  assert.equal(modals.length, 0)
})

test('本页刚生成的订单打过折：刷新后优惠和应付金额不变', async () => {
  const { page, created, select, state } = ownOrderPage()
  await select('卡', 2)
  await page.rateTableChange({ detail: { percent: 80, actual: null } }); await settle(); await settle()
  assert.equal(page.data.bill, '108')
  state.linked = true
  const n = created.length
  await page.refreshMeituan(); await settle()
  assert.equal(page.data.bill, '108')
  assert.equal(page.data.discounts.length, 1)
  assert.equal(created.length, n)
})

test('本页刚生成的订单，美团又加了菜：刷新后按新应收重新出码', async () => {
  const { page, created, modals, select, state } = ownOrderPage()
  await select('卡', 2)
  state.linked = true; state.receivable = 173
  await page.refreshMeituan(); await settle()
  assert.equal(page.data.bill, '173')
  assert.deepEqual(created, [['卡2', 135, '0003'], ['卡2', 173, '0003']])
  assert.equal(modals.length, 0)
})

test('同桌又来一张新的美团单：仍以本页已出码的那张为准', async () => {
  const { page, created, select, state } = ownOrderPage()
  await select('卡', 2)
  state.linked = true; state.extra = [unpaid('0010', 50)]
  await page.refreshMeituan(); await settle()
  assert.equal(page.data.selectedMeituanOrderNo, '0003')
  assert.equal(page.data.bill, '135')
  assert.equal(page.data.meituanOrders.length, 2)
  assert.equal(created.length, 1)
})

test('关联的是别人的订单，或本页订单已付款：照常弹窗', async () => {
  for (const change of [{ orderId: 789 }, { paid: true }]) {
    const { page, modals, select, state } = ownOrderPage()
    await select('卡', 2)
    Object.assign(state, { linked: true }, change)
    await page.refreshMeituan(); await settle()
    assert.equal(modals.length, 1)
    assert.equal(modals[0].title, '该桌已关联小程序订单')
  }
})

test('打折跳过酒水饮料咖啡特调：按可打折的菜算，赠掉和退掉的不重复扣', async () => {
  const order = { ...unpaid('0003', 200), dishes: [
    { name: '朝日听', count: 1, totalPrice: 30, categoryName: '酒水', noRateDiscount: true },
    { name: '豆腐牛腩', count: 1, totalPrice: 120, categoryName: '炒菜' },
    { name: '可乐', count: 1, totalPrice: 10, categoryName: '饮料', noRateDiscount: true },
    { name: '脆皮茄子', count: 1, totalPrice: 40, categoryName: '炒菜' },
    { name: '拿铁', count: 1, totalPrice: 25, categoryName: '咖啡', noRateDiscount: true, isReturned: true }] }
  const { page, select } = staffPage({ '卡2': [order] })
  await select('卡', 2)
  assert.deepEqual(page.data.meituanOrders[0].dishes.map(d => [d.idx, d.name, d.categoryHead || '']),
    [[1, '豆腐牛腩', '炒菜'], [3, '脆皮茄子', ''], [0, '朝日听', '酒水'], [2, '可乐', '饮料'], [4, '拿铁', '咖啡']])
  await page.rateTableChange({ detail: { percent: 80, actual: null } }); await settle()
  assert.equal(page.data.bill, '168')
  await page.toggleDishGift({ detail: { orderNo: '0003', idx: 0, name: '朝日听', price: 30 } }); await settle()
  assert.equal(page.data.bill, '138')
})

test('全是不打折的分类时提示，不改金额', async () => {
  const { page, select } = staffPage({ '卡2': [{ ...unpaid('0003', 30), dishes: [{ name: '朝日听', totalPrice: 30, categoryName: '酒水', noRateDiscount: true }] }] })
  await select('卡', 2)
  const toasts = []; global.wx.showToast = x => toasts.push(x.title)
  await page.rateTableChange({ detail: { percent: 80, actual: null } }); await settle()
  assert.equal(page.data.bill, '30')
  assert.match(toasts[0], /没有可打折的菜品/)
})

test('该桌的小程序订单已了结时，弹窗说清状态再问要不要查看', async () => {
  const base = { ...unpaid('0014', 7, '卡3'), orderId: 456, orderCode: 'QJ_CY_261219_00011' }
  for (const state of ['已支付', '已挂账', '已招待', '已完成', '已关闭']) {
    for (const res of [{ linkedOrders: [{ ...base, orderState: state }] }, { recentLinkedOrder: { ...base, status: 600, statusName: '关闭', receivable: 0, orderState: state } }]) {
      const { modals, navigated, select } = staffPage({ '卡3': res })
      await select('卡', 3)
      assert.equal(modals.length, 1)
      assert.equal(modals[0].title, '该桌订单' + state)
      assert.match(modals[0].content, new RegExp('QJ_CY_261219_00011 ' + state))
      assert.doesNotMatch(modals[0].content, /¥¥/)
      modals[0].success({ confirm: true })
      assert.deepEqual(navigated, ['/pages/restaurant/order_detail/index?id=456'])
    }
  }
})

test('该桌的小程序订单还没支付时，弹窗也说明未支付', async () => {
  const { modals, select } = staffPage({ '卡3': { recentLinkedOrder: { ...unpaid('0014', 0, '卡3'), status: 600, statusName: '关闭', orderId: 456, orderCode: 'X1', orderState: '未支付' } } })
  await select('卡', 3)
  assert.equal(modals[0].title, '该桌未匹配到新的美团订单')
  assert.match(modals[0].content, /X1 还是未支付（美团单 0014 关闭，应收 ¥0\.00）/)
})

test('续用旧单：恢复出来的打折和赠菜能认回来，再换一档不会重复打折', async () => {
  const order = { ...unpaid('0003', 135), isPreCreatedUnpaid: true, orderId: 9, dishes: [{ name: '长寿面', totalPrice: 15 }, { name: '牛腩', totalPrice: 120 }],
    miniDiscounts: [{ type: '餐饮赠菜', amount: 15, reason: '长寿面' }, { type: '餐饮减免', amount: 24, reason: '8折' }] }
  const { page, select } = staffPage({ '卡2': [order] })
  await select('卡', 2)
  assert.equal(page.data.bill, '96')
  assert.deepEqual(page.data.giftedDishKeys, { '0003:0': true })
  await page.rateTableChange({ detail: { percent: 90, actual: 20 } }); await settle()
  assert.equal(page.data.bill, '100')
  assert.deepEqual(page.data.discounts.map(d => d.reason), ['长寿面', '9折 手动'])
})

// 2026-12-28 订单 QJ_CY_261228_00002：美团应收 735 减到 500，页面一直带着 735 重新出码，出一个作废一个，共 269 个
function renewPage({ receivable = () => 500, ...fake } = {}) {
  const created = [], redirects = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://example.test/api/' } })
  global.wx = { showToast() {}, redirectTo(o) { redirects.push(o.url) }, navigateTo() {}, showModal() {} }
  const exports = {
    // 第 7 个参数是页面记着的美团应收
    create: async (tables, mode, bill, channel, orderNo, discounts, mt) => { created.push([bill, mt]); return { id: created.length, qrText: 'q' + created.length } },
    staff: async () => ({ stage: 'expired' }),
    meituanUnpaid: async () => ({ collectorOnline: true, orders: [unpaid('0003', receivable())], linkedOrders: [] }),
    ...fake
  }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports }
  let page
  try { page = loadPage('pages/restaurant/self_pay_staff/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  page.onLoad(); pages.push(page)
  const pick = async () => { page.areaTap(tap({ area: '卡' })); await page.numberTap(tap({ number: 1 })); await settle(); await settle() }
  const poll = async () => { await page.poll(page._version); await settle() }
  return { page, created, redirects, pick, poll }
}

test('码失效后先重新查美团应收，按新应收只出一个码', async () => {
  let mt = 735
  const { page, created, pick, poll } = renewPage({ receivable: () => mt })
  await pick()
  assert.deepEqual(created, [[735, 735]])
  mt = 500
  await poll()
  assert.deepEqual(created, [[735, 735], [500, 500]])
  assert.equal(page.data.issued, '500')
})

test('店员自己填的金额不改，但带上新应收并提示核对', async () => {
  let mt = 735
  const { page, created, pick, poll } = renewPage({ receivable: () => mt })
  await pick()
  page.billInput({ detail: { value: '490' } }); await page.billDone(); await settle()
  mt = 500
  await poll()
  assert.deepEqual(created, [[735, 735], [490, 735], [490, 500]])
  assert.match(page.data.autoBillNote, /735 变为 ¥500/)
})

test('连续失效三次后停止自动出码，手动重新生成可以恢复', async () => {
  const { page, created, pick, poll } = renewPage()
  await pick()
  for (let i = 0; i < 6; i++) await poll()
  assert.equal(created.length, 4)
  assert.equal(page._timer, null)
  assert.deepEqual([page.data.qr, page.data.loading], ['', false])
  assert.match(page.data.message, /已停止自动生成/)
  await page.refresh(); await settle()
  assert.equal(created.length, 5)
  assert.match(page.data.qr, /q5/)
})

test('隔得久的正常过期不算连续失效', async () => {
  const { page, created, pick, poll } = renewPage()
  await pick()
  for (let i = 0; i < 6; i++) { page._issuedAt -= 120000; await poll() }
  assert.equal(created.length, 7)
})

for (const leave of ['onHide', 'onUnload']) {
  test(`${leave} 后没返回的美团查询和失效查询都不再出码`, async () => {
    let mt = 735
    const { page, created, pick } = renewPage({ receivable: () => mt, staff: async () => ({ stage: 'waiting_scan' }) })
    await pick()
    mt = 500
    const count = created.length
    page._unpaidAllCache = null
    const apiCall = page.loadMeituanUnpaid('卡1', true, true) // 离开时还没返回
    page[leave]()
    await apiCall; await settle()
    await page.renew(); await page.create(); await settle()
    assert.equal(created.length, count)
    assert.equal(page._timer, null)
    if (leave === 'onHide') { page.onShow(); await settle(); assert.notEqual(page._timer, null) }
  })
}
