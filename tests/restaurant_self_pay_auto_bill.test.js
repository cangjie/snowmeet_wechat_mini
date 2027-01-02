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
test.afterEach(() => pages.splice(0).forEach(p => p.pause()))

function unpaid(orderNo, receivable, tableNo = '卡2') {
  return { orderNo, status: 200, statusName: '待结账', tableNo, amount: receivable, discount: 0, receivable, payed: 0,
    orderTime: '2026-12-12 18:05', dishes: [] }
}

// byTable: 桌号 → 美团未结账单数组或 { orders, linkedOrders, recentLinkedOrder }
function staffPage(byTable, preOrder = null, all = null) {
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
      const v = typeof raw === 'function' ? await raw() : raw
      if (Array.isArray(v)) {
        return { collectorOnline: true, lastRoundAt: '2026-12-12 18:10:00', orders: v, linkedOrders: [], recentLinkedOrder: null }
      }
      if (v && typeof v === 'object') {
        return Object.assign({ collectorOnline: true, lastRoundAt: '2026-12-12 18:10:00', orders: [], linkedOrders: [], recentLinkedOrder: null }, v)
      }
      return { collectorOnline: true, lastRoundAt: '2026-12-12 18:10:00', orders: [], linkedOrders: [], recentLinkedOrder: null }
    }
  }
  if (all) fake.meituanUnpaidAll = all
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
  assert.equal(modals[0].title, '这桌没有待结账的单')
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

// 用户 2026-12-31：散1 有张 12-28 的单一直没结，自助收款搜不到。更早的未结单要显示，但店员点了才填金额
const older = (orderNo, receivable, extra) => ({ ...unpaid(orderNo, receivable, '散1'), orderTime: '2026-12-28 18:00', ...extra })

test('更早的未结单不自动填金额，弹窗确认后才填并出码，再查时仍选着它', async () => {
  const { page, created, modals, select } = staffPage({ '散1': { olderOrders: [older('OLD', 500, { orderId: 75380, orderCode: 'QJ', orderState: '未支付', isPreCreatedUnpaid: true })] } })
  await select('散', 1)
  assert.equal(page.data.bill, '')
  assert.deepEqual(created, [])
  assert.equal(page.data.meituanOlderOrders[0].openedDay, '12-28')
  assert.equal(modals.length, 1)
  assert.equal(modals[0].title, '这桌有以前未结的单')
  assert.match(modals[0].content, /12-28/)
  modals[0].success({ confirm: true })
  await settle(); await settle()
  assert.equal(page.data.bill, '500')
  assert.deepEqual(created, [['散1', 500, 'OLD']])
  assert.equal(page.data.meituanOlderOrders.length, 0)
  await page.refreshMeituan(); await settle()
  assert.equal(page.data.selectedMeituanOrderNo, 'OLD')
  assert.equal(page.data.bill, '500')
  assert.equal(created.length, 1)
})

test('今天有单时照旧自动选今天的；点更早的单会换过去，填回今天的单又换回来', async () => {
  const { page, created, modals, select } = staffPage({ '散1': { orders: [unpaid('NEW', 80, '散1')], olderOrders: [older('OLD', 500)] } })
  await select('散', 1)
  assert.equal(modals.length, 0)
  assert.equal(page.data.bill, '80')
  await page.pickOlderOrder(tap({ orderNo: 'OLD' })); await settle()
  assert.equal(page.data.bill, '500')
  assert.match(page.data.autoBillNote, /12-28/)
  await page.fillMeituanBill({ detail: { amount: '80', orderNo: 'NEW' } }); await settle()
  assert.deepEqual(page.data.meituanOrders.map(o => o.orderNo), ['NEW'])
  assert.deepEqual(page.data.meituanOlderOrders.map(o => o.orderNo), ['OLD'])
  assert.deepEqual(created, [['散1', 80, 'NEW'], ['散1', 500, 'OLD'], ['散1', 80, 'NEW']])
})

test('选更早的单时恢复它原来的优惠，店员手填过的金额也换掉', async () => {
  const { page, created, select } = staffPage({ '散1': { olderOrders: [older('OLD', 500, { orderId: 9, isPreCreatedUnpaid: true, miniDiscounts: [{ type: '餐饮减免', amount: 50, reason: '' }] })] } })
  await select('散', 1)
  page.billInput({ detail: { value: '33' } })
  await page.pickOlderOrder(tap({ orderNo: 'OLD' })); await settle()
  assert.equal(page.data.bill, '450')
  assert.deepEqual(created, [['散1', 450, 'OLD']])
})

test('更早的单对应的小程序订单已付款时只能看明细，结了账就清掉选择，换桌也清掉', async () => {
  const table = { '散1': { olderOrders: [older('PAID', 500, { orderId: 9, orderState: '已支付' })] }, '散2': { olderOrders: [older('OLD', 60)] } }
  const { page, created, modals, select } = staffPage(table)
  await select('散', 1)
  await page.pickOlderOrder(tap({ orderNo: 'PAID' }))
  assert.equal(modals.length, 0)
  assert.deepEqual(created, [])
  await select('散', 2)
  await page.pickOlderOrder(tap({ orderNo: 'OLD' })); await settle()
  assert.equal(page.data.bill, '60')
  table['散2'] = []
  await page.refreshMeituan(); await settle()
  assert.equal(page.data.bill, '')
  assert.equal(page.data.selectedMeituanOrderNo, '')
  assert.deepEqual(page.data.meituanOlderOrders, [])
})

test('没有未结单时说明数据更新到几点；旧后端不返回更早的单也不报错', async () => {
  const { page, modals, select } = staffPage({})
  await select('散', 1)
  assert.match(modals[0].content, /2026-12-12 18:10:00/)
  assert.deepEqual(page.data.meituanOlderOrders, [])
})

// 用户 2026-12-31：打开自助收款就列出待收款的桌台；钱收过、只差在收银机结账的单独一组，免得重复收
const todayAt = time => require('../utils/util.js').formatDate(new Date()) + ' ' + time
const board = () => ({ collectorOnline: true, lastRoundAt: '2026-12-31 14:51:27',
  orders: [{ ...unpaid('T6', 257, '厅6'), orderTime: todayAt('13:56') }],
  linkedOrders: [
    { ...unpaid('Q1', 138, '前门桌1A'), orderTime: todayAt('13:31'), orderId: 1, orderState: '已支付', orderPaid: 138 },
    { ...unpaid('GZ', 60, '卡1'), orderTime: todayAt('12:00'), orderId: 2, orderState: '已挂账' },
    { ...unpaid('HALF', 90, '厅1'), orderTime: todayAt('14:00'), orderId: 3, orderState: '部分支付', orderPaid: 40 }],
  olderOrders: [older('OLD', 500), older('PAIDOLD', 10, { orderId: 4, orderState: '已支付', orderPaid: 10 })] })

test('桌台列表：没收钱的在前、按桌号排，更早的放最后，已收款的单独一组', async () => {
  const { page } = staffPage({}, null, async () => board())
  await settle()
  assert.deepEqual(page.data.pendingTables.map(r => [r.tableNo, r.note]), [
    ['厅1', '14:00 开单 · 小程序已收 ¥40.00，还没收齐'], ['厅6', '13:56 开单'], ['散1', '12-28 开单，一直未结']])
  assert.deepEqual(page.data.settledTables.map(r => [r.tableNo, r.note]), [
    ['卡1', '12:00 开单 · 已挂账'], ['前门桌1A', '13:31 开单 · 小程序已收 ¥138.00'], ['散1', '12-28 开单，一直未结 · 小程序已收 ¥10.00']])
  assert.deepEqual(page.data.pendingTables.map(r => r.tag), ['没收齐', '未收款', '未收款'])
  assert.deepEqual(page.data.settledTables.map(r => r.tag), ['已挂账', '已收款', '已收款'])
  assert.equal(page.data.listSyncedAt, '2026-12-31 14:51:27')
  assert.equal(page.data.listOpen, true)
})

test('点刷新先弹确认框：取消不刷新，确定才刷新，连点只弹一个', async () => {
  const calls = []
  const { page, modals, unpaidCalls } = staffPage({ 卡1: [unpaid('A', 60, '卡1')] }, null, async refresh => { calls.push(!!refresh); return { collectorOnline: true, orders: [], linkedOrders: [], olderOrders: [] } })
  await settle()
  const answer = async confirm => { const m = modals.pop(); m.success({ confirm }); m.complete(); await settle(); await settle() }
  page.askRefreshList(); page.askRefreshList()
  assert.equal(modals.length, 1)
  await answer(false)
  assert.equal(calls.includes(true), false)
  page.askRefreshList(); await answer(true)
  assert.equal(calls.filter(Boolean).length, 1)
  page.add('卡1'); await settle(); await settle()
  page.askRefreshMeituan()
  assert.equal(unpaidCalls.some(c => c[1]), false)
  await answer(true)
  assert.deepEqual(unpaidCalls.filter(c => c[1]), [['卡1', true]])
  const wxml = require('fs').readFileSync(require('path').join(__dirname, '../pages/restaurant/self_pay_staff/index.wxml'), 'utf8')
  assert.match(wxml, /bindtap="askRefreshList"/)
  assert.match(wxml, /bindtap="askRefreshMeituan"/)
})

test('桌台格子：未收款红、已收款美团未结账黄、没账单白，点格子和点列表一样', async () => {
  const { page, created, navigated } = staffPage({ 卡1: [unpaid('A', 60, '卡1')] }, null, async () => ({ collectorOnline: true,
    orders: [{ ...unpaid('A', 60, '卡1'), orderTime: todayAt('12:00') }, unpaid('X', 5, '临时桌')],
    linkedOrders: [{ ...unpaid('B', 138, '前门桌1A'), orderId: 7, orderState: '已支付', orderPaid: 138 },
      { ...unpaid('C', 40, '厅2'), orderId: 8, orderState: '已支付', orderPaid: 40 }],
    olderOrders: [older('O1', 5, { tableNo: '厅2', receivable: 500 })] }))
  await settle()
  const tile = name => page.data.tiles.find(t => t.name === name)
  assert.deepEqual([tile('卡1').state, tile('卡1').amountStr, tile('卡1').tag], ['unpaid', '¥60.00', '未收款'])
  assert.deepEqual([tile('前门桌1A').state, tile('前门桌1A').tag], ['paid', '已收款'])
  assert.equal(tile('厅2').state, 'unpaid') // 一张已收、一张没收，算没收
  assert.deepEqual([tile('厅1').state, tile('厅1').amountStr], ['empty', ''])
  assert.equal(page.data.tiles[page.data.tiles.length - 1].name, '临时桌')
  assert.deepEqual([page.data.tileCount.unpaid, page.data.tileCount.paid], [3, 1])
  assert.equal(page.data.tiles.some(t => t.name === '自定义'), false)
  page.tileTap(tap({ name: '前门桌1A' }))
  assert.match(navigated[0], /order_detail\/index\?id=7$/)
  await page.tileTap(tap({ name: '卡1' })); await settle(); await settle()
  assert.equal(page.data.tables[0].tableNo, '卡1')
  assert.deepEqual(created.map(c => c[1]), [60])
  await page.tileTap(tap({ name: '厅8' })); await settle()
  assert.equal(page.data.tables[0].tableNo, '厅8')
  assert.equal(page.data.bill, '')
})

test('桌台格子：美团已结账、小程序没付款的用橙色，同桌又有新单时以未收款为准，点开是订单详情', async () => {
  const settled = (no, table, id) => ({ ...unpaid(no, 383, table), status: 300, statusName: '已结账', orderId: id, orderState: '未支付', orderTime: todayAt('18:45') })
  const { page, created, navigated } = staffPage({}, null, async () => ({ collectorOnline: true, linkedOrders: [], olderOrders: [],
    orders: [unpaid('A', 60, '卡1')], settledUnpaidOrders: [settled('S1', '卡3', 31), settled('S2', '卡1', 32)] }))
  await settle()
  const tile = name => page.data.tiles.find(t => t.name === name)
  assert.deepEqual([tile('卡3').state, tile('卡3').amountStr, tile('卡3').tag], ['mtSettled', '¥383.00', '美团已结账'])
  assert.deepEqual([tile('卡1').state, tile('卡1').amountStr], ['unpaid', '¥60.00'])
  assert.deepEqual([page.data.tileCount.unpaid, page.data.tileCount.mtSettled, page.data.tileCount.paid], [1, 1, 0])
  assert.match(page.data.pendingTables.find(r => r.orderNo === 'S1').note, /18:45 开单 · 美团已结账/)
  page.tileTap(tap({ name: '卡3' }))
  assert.match(navigated[0], /order_detail\/index\?id=31$/)
  assert.equal(created.length, 0)
  const wxss = fs.readFileSync(path.join(__dirname, '../pages/restaurant/self_pay_staff/index.wxss'), 'utf8')
  assert.match(wxss, /\.tile--mtSettled\{/)
  assert.match(wxss, /\.dot--mtSettled\{/)
})

test('页面开着时每分钟更新桌台状态，不触发抓取，离开就停', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() })
  const calls = []
  const { page } = staffPage({}, null, async refresh => { calls.push(refresh); return { collectorOnline: true, orders: [], linkedOrders: [], olderOrders: [] } })
  await settle(); page.onShow(); await settle()
  const before = calls.length
  t.mock.timers.tick(60000); await settle()
  assert.equal(calls.length, before + 1)
  assert.equal(calls.some(Boolean), false)
  page.onHide(); t.mock.timers.tick(180000); await settle()
  assert.equal(calls.length, before + 1)
})

test('桌台列表按「选择区域」的顺序：先区域再号码，10 号在 2 号后面，名单里没有的放后面，更早的最后', async () => {
  const names = ['后门冷柜', '临时桌', '前门桌1B', '散2', '卡10', '卡2', '前门桌1A', '厅8', '厅1']
  const { page } = staffPage({}, null, async () => ({ collectorOnline: true, linkedOrders: [], orders: names.map((n, i) => ({ ...unpaid('N' + i, 10, n), orderTime: todayAt('1' + i + ':00') })),
    olderOrders: [older('O2', 5, { tableNo: '厅2' }), older('O1', 5, { tableNo: '厅1' })] }))
  await settle()
  page.applyTableList(require('../utils/restaurant_tables.js').layout(['厅1', '厅2', '厅8', '卡2', '卡10', '散2', '前门桌1A', '前门桌1B', '后门冷柜'].map(name => ({ name, pinyin: '' }))))
  assert.deepEqual(page.data.pendingTables.map(r => r.tableNo), ['厅1', '厅8', '卡2', '卡10', '散2', '前门桌1A', '前门桌1B', '后门冷柜', '临时桌', '厅1', '厅2'])
})

test('旧后端不返回已收金额时只写已收款，不显示 ¥0.00', async () => {
  const { page } = staffPage({}, null, async () => ({ collectorOnline: true, orders: [], linkedOrders: [{ ...unpaid('A', 248, '厅4'), orderId: 1, orderState: '已支付' }] }))
  await settle()
  assert.match(page.data.settledTables[0].note, /小程序已收款$/)
})

test('刷新时界面变灰、按钮读秒，查完、出错或离开页面都恢复', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'Date'], now: Date.now() })
  let release, fail = false, slow = false
  const { page, select } = staffPage({ '厅6': () => { if (fail) throw new Error('x'); return [unpaid('T6', 257, '厅6')] } }, null,
    async refresh => { if (slow && refresh) { await new Promise(r => { release = r }); if (fail) throw new Error('x') } return board() })
  await settle()
  slow = true
  for (const bad of [false, true]) {
    fail = bad
    const p = page.refreshTableList(); await settle()
    assert.deepEqual([page.data.waiting, page.data.waitSeconds], ['list', 1])
    t.mock.timers.tick(2000)
    assert.equal(page.data.waitSeconds, 3)
    release(); await p
    assert.equal(page.data.waiting, '')
  }
  fail = false
  const p = page.refreshTableList(); await settle(); page.onHide()
  assert.equal(page.data.waiting, '')
  release(); await p
  page.onShow(); await select('厅', 6)
  for (const bad of [false, true]) {
    fail = bad
    const q = page.refreshMeituan()
    assert.equal(page.data.waiting, 'table')
    await q; await settle()
    assert.equal(page.data.waiting, '')
  }
  const wxml = require('fs').readFileSync(require('path').join(__dirname, '../pages/restaurant/self_pay_staff/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{waiting\}\}" class="wait-mask" catchtap="noop" catchtouchmove="noop"/)
})

test('后端等不到时接着读秒，正在抓的一轮和自己这一轮都完成才恢复；最多 90 秒，离开就停', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.now() })
  const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
  let at = '15:49:40'
  const tables = []
  const { page } = staffPage({ '厅6': () => { tables.push(at); return { orders: [unpaid('T6', 257, '厅6')], refreshPending: true } } }, null,
    async refresh => ({ ...board(), lastRoundAt: at, refreshPending: !!refresh, refreshWarning: refresh ? '美团还在抓取，先显示上一次的数据' : '' }))
  await flush()
  for (const run of ['refreshTableList', 'refreshMeituan']) {
    if (run === 'refreshMeituan') { page.setData({ tables: [{ tableNo: '厅6' }] }); tables.length = 0 }
    at = '15:49:40'
    page[run](); await flush()
    assert.equal(page.data.listWarning, '')
    at = '15:50:32'; t.mock.timers.tick(3000); await flush()
    assert.notEqual(page.data.waiting, '') // 只完成了点之前就在抓的那一轮
    at = '15:50:58'; t.mock.timers.tick(3000); await flush()
    assert.equal(page.data.waiting, '')
    assert.equal(page.data.listSyncedAt, '15:50:58')
  }
  assert.equal(tables[tables.length - 1], '15:50:58') // 抓完后这桌又查了一次
  page.refreshTableList(); await flush()
  for (let i = 0; i < 31; i++) { assert.equal(page.data.waiting, 'list'); t.mock.timers.tick(3000); await flush() }
  assert.equal(page.data.waiting, '')
  assert.match(page.data.listWarning, /还没抓完/)
  page.refreshTableList(); await flush(); page.onHide()
  assert.equal(page.data.waiting, '')
})

test('刷新单桌：这桌的单是点之后抓的就恢复，不等别的桌抓完；点之前抓的不算', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout', 'Date'], now: Date.now() })
  const flush = async () => { for (let i = 0; i < 40; i++) await Promise.resolve() }
  const since = '2026-12-31 23:34:31', round = '2026-12-31 23:33:46'
  let captured, other, release, hold
  const six = () => ({ ...unpaid('T6', 257, '厅6'), capturedAt: captured })
  const { page } = staffPage({ '厅6': async () => {
    const pending = hold
    if (hold) { hold = false; await new Promise(r => { release = r }) }
    return { orders: [six()], lastRoundAt: round, refreshPending: pending }
  } }, null, async () => ({ collectorOnline: true, serverNow: since, lastRoundAt: round, linkedOrders: [], olderOrders: [], orders: [six(), { ...unpaid('T4', 90, '厅4'), capturedAt: other }] }))
  await flush()
  page.setData({ tables: [{ tableNo: '厅6' }] })
  for (const backendAnswered of [false, true]) {
    captured = '2026-12-31 23:33:40'; other = '2026-12-31 23:34:40'; hold = true
    page.refreshMeituan(); await flush()
    if (backendAnswered) { release(); await flush() }
    t.mock.timers.tick(3000); await flush()
    assert.equal(page.data.waiting, 'table') // 抓到的是别的桌
    captured = since; t.mock.timers.tick(3000); await flush()
    assert.equal(page.data.waiting, 'table') // 同一秒分不出先后，不算
    captured = '2026-12-31 23:34:48'; t.mock.timers.tick(3000); await flush()
    assert.equal(page.data.waiting, '')
    assert.equal(page.data.meituanMeta.lastRoundAt, '2026-12-31 23:34:48')
    if (!backendAnswered) { release(); await flush(); assert.equal(page.data.meituanMeta.lastRoundAt, '2026-12-31 23:34:48') }
  }
})

test('点待收款的桌就选中并出码、列表收起；更早的先问；已收款的只打开明细', async () => {
  const { page, created, modals, navigated } = staffPage({ '厅6': [unpaid('T6', 257, '厅6')], '散1': { olderOrders: [older('OLD', 500)] } }, null, async () => board())
  await settle()
  await page.listRowTap(tap({ orderNo: 'Q1' })); await page.listRowTap(tap({ orderNo: 'HALF' }))
  assert.deepEqual(navigated.map(u => u.split('id=')[1]), ['1', '3'])
  assert.deepEqual(created, [])
  await page.listRowTap(tap({ orderNo: 'T6' })); await settle(); await settle()
  assert.deepEqual(created, [['厅6', 257, 'T6']])
  assert.equal(page.data.listOpen, false)
  await page.listRowTap(tap({ orderNo: 'OLD' })); await settle(); await settle()
  assert.equal(page.data.tables[0].tableNo, '散1')
  assert.equal(created.length, 1)
  assert.equal(modals[0].title, '这桌有以前未结的单')
  await page.listRowTap(tap({ orderNo: 'OLD' })); await settle() // 弹窗点了不收，又回来点这一行
  assert.deepEqual(created[1], ['散1', 500, 'OLD'])
})

test('桌台列表：手动刷新会让后端即时抓取；查不到时留着上次的并提示；回到本页重新查', async () => {
  const calls = []; let online = true
  const { page } = staffPage({}, null, async refresh => { calls.push(refresh); return online ? board() : { collectorOnline: false } })
  await settle(); page.onShow(); await settle()
  assert.deepEqual(calls, [false]) // 刚查过，不重复查
  online = false
  await page.refreshTableList()
  assert.deepEqual(calls, [false, false, true])
  assert.equal(page.data.waiting, '')
  assert.equal(page.data.listWarning, '暂时查不到美团账单')
  assert.equal(page.data.pendingTables.length, 3)
  online = true
  page.onHide(); page.onShow(); await settle()
  assert.equal(calls.length, 4)
  assert.equal(page.data.listWarning, '')
})

test('后端拦下出码时，原因留在页面上', async () => {
  const reason = '这张美团单已有测试订单 QJ_CY_270102_00012，请先关闭或删除'
  for (const [err, shown] of [[reason, reason], [{ errMsg: '' }, '出码失败，请重新生成']]) {
    const order = {}
    Object.defineProperty(order, 'id', { enumerable: true, get() { throw err } })
    const { page, select } = staffPage({ '卡2': [unpaid('0003', 135)] }, order)
    await select('卡', 2)
    assert.equal(page.data.message, shown)
    assert.equal(page.data.qr, '')
    assert.equal(page.data.loading, false)
  }
})
