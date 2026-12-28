const test = require('node:test')
const assert = require('node:assert/strict')
const helper = require('../utils/dish_stocktake.js')

test('formatQty strips trailing zeros and handles null', () => {
  assert.equal(helper.formatQty(null), '--')
  assert.equal(helper.formatQty(7.0), '7')
  assert.equal(helper.formatQty('7.500'), '7.5')
})

test('差 = 结余 − 各位置盘点数；空着的按 0；没盘的显示期内已保存盘点的差', () => {
  const row = (strs, extra) => {
    const it = Object.assign({ theoretical_qty: 20, adjust_qty: 0 }, extra)
    it.cells = strs.map(str => ({ str }))
    const r = helper.countRow(it)
    return [r.actualNum, r.diffText]
  }
  assert.deepEqual(row(['', '', '']), [null, '0'])
  assert.deepEqual(row(['', '', ''], { adjust_qty: -2 }), [null, '2'])
  assert.deepEqual(row(['12', '5', '']), [17, '3'])
  assert.deepEqual(row(['12', '0', '9'], { adjust_qty: -2 }), [21, '-1'])
  assert.deepEqual(row(['', '20', '']), [20, '0'])
  assert.deepEqual(row(['', '', ''], { theoretical_qty: null, adjust_qty: null }), [null, '--'])
  assert.deepEqual(row(['', '4', ''], { theoretical_qty: null }), [4, '--'])
  const cells = it => helper.placeCells(it, [{ id: 1 }, { id: 2 }]).map(c => [c.opening, c.str])
  assert.deepEqual(cells({ opening_place_qtys: [15, 5] }), [['15', ''], ['5', '']])
  assert.deepEqual(cells({ opening_place_qtys: null, saved_place_qtys: [3, 0] }), [['--', '3'], ['--', '0']])
})

test('filterItems and summarizeItems work together', () => {
  const items = [
    { dish_code: '101', dish_name: '朝日听', tracked: true, theoretical_qty: 10, actualNum: 8, diffNum: -2 },
    { dish_code: '102', dish_name: '可口可乐', tracked: true, theoretical_qty: 20, actualNum: 20, diffNum: 0 },
    { dish_code: '103', dish_name: '汤力水', tracked: false, theoretical_qty: null, actualNum: null, diffNum: null }
  ]
  assert.equal(helper.filterItems(items, { keyword: '朝日' }).length, 1)
  assert.equal(helper.filterItems(items, { onlyTracked: true }).length, 2)
  assert.equal(helper.filterItems(items, { onlyDiff: true }).length, 1)
  assert.deepEqual(helper.summarizeItems(items), {
    totalCount: 3,
    trackedCount: 2,
    balanceSumText: '30',
    enteredCount: 2,
    diffCount: 1
  })
})

test('buildSavePayload includes only entered lines and shiftDate handles month boundary', () => {
  const payload = helper.buildSavePayload({
    date: '2026-12-14',
    asOfTime: '2026-12-14 19:30:00',
    categories: '饮料,酒水',
    remark: '晚班',
    items: [
      { dish_code: '101', dish_name: '朝日听', theoretical_qty: 10, place_qtys: [7, 3], actualNum: 8, cells: [{ id: 1, str: '8' }, { id: 2, str: '' }], note: '少2听' },
      { dish_code: '102', dish_name: '可乐', theoretical_qty: 20, actualNum: null }
    ]
  })
  assert.equal(payload.lines.length, 1)
  const l = payload.lines[0]
  assert.deepEqual([l.actual_qty, l.places], [8, [{ place_id: 1, qty: 8, theoretical_qty: 7 }, { place_id: 2, qty: 0, theoretical_qty: 3 }]])
  assert.equal(helper.shiftDate('2026-03-01', -1), '2026-02-28')
  assert.equal(helper.shiftDate('2026-12-31', 1), '2027-01-01')
})

const delta = (start, deduct, ret, before, after) => ({ event_type: 'delta', event_time: start, deduct_qty: deduct, return_qty: ret, net_change: ret - deduct, stock_before: before, stock_after: after })

test('库存变化按日汇总：同一天合成一条，最近的在前', () => {
  const days = helper.buildDailyHistory([
    delta('2026-12-20 20:19:01', 2, 0, 6, 4),
    delta('2026-12-18 19:19:01', 1, 0, 7, 6),
    delta('2026-12-18 18:42:01', 2, 1, 8, 7)
  ])
  assert.deepEqual(days.map(d => [d.dateText, d.changeText, d.stockText]), [
    ['12-20', '扣减 2', '6 → 4'],
    ['12-18', '扣减 3，退库 1', '8 → 6']
  ])
})

test('营业日从 6 点到次日 6 点，半夜卖的算前一天；minDate 之前的不显示', () => {
  const events = [delta('2027-01-01 06:00:00', 1, 0, 3, 2), delta('2027-01-01 00:30:00', 1, 0, 4, 3), delta('2026-12-31 22:00:00', 1, 0, 5, 4), delta('2026-12-31 05:59:59', 1, 0, 6, 5)]
  assert.deepEqual(helper.buildDailyHistory(events).map(d => [d.dateText, d.stockText]), [['01-01', '3 → 2'], ['12-31', '5 → 3'], ['12-30', '6 → 5']])
  assert.deepEqual(helper.buildDailyHistory(events, '2026-12-31').map(d => d.dateText), ['01-01', '12-31'])
})

const opSet = (time, qty, before) => ({ event_type: 'op_set', event_time: time, set_qty: qty, stock_before: before, stock_after: qty, operator_name: '收银员' })
const orderLine = (no, time, qty, ret) => ({ meituan_order_no: no, order_code: 'QJ_' + no, table_name: '厅7', qty, item_time: time, return_time: ret || null })

test('设置总数单独成条，当天前后的扣减和订单分开，库存前后接得上', () => {
  const rows = helper.buildDailyHistory([
    { event_type: 'stocktake', event_time: '2026-12-15 01:00:00', actual_qty: 22, theoretical_qty: 24, diff_qty: -2, operator_name: '苍杰' },
    delta('2026-12-14 17:04:10', 1, 0, 25, 24),
    opSet('2026-12-14 17:04:09', 25, 3),
    delta('2026-12-14 16:00:00', 2, 0, 5, 3)
  ], '', [orderLine('A', '2026-12-14 16:01:00', 2), orderLine('A', '2026-12-14 17:05:00', 1)])
  assert.deepEqual(rows.map(r => [r.isOp, r.dateText, r.changeText, r.stockText, r.orders.map(o => o.qtyText).join()]), [
    [false, '12-14 17:04 后', '扣减 1', '25 → 24', '点 1'],
    [true, '12-14 17:04', '设为 25 · 收银员', '3 → 25', ''],
    [false, '12-14 17:04 前', '扣减 2', '5 → 3', '点 2']
  ])
  assert.equal(rows[1].badgeText, '设置总数')
  assert.deepEqual(rows[0].notes.map(n => [n.badgeText, n.time, n.text, n.subText]), [['小程序盘点', '次日 01:00', '实盘 22，理论 24，差异 -2', '苍杰']])
  assert.equal(new Set(rows.map(r => r.key)).size, 3)
})

test('第一次设总数之前卖的单独一条，说明不计扣减；没有销售时只有设置总数一条', () => {
  const set = opSet('2026-12-13 20:56:00', 11, null)
  const rows = helper.buildDailyHistory([set], '', [orderLine('A', '2026-12-13 15:49:00', 2), orderLine('B', '2026-12-13 19:07:00', 1)])
  assert.deepEqual(rows.map(r => [r.dateText, r.changeText, r.stockText, r.orders.length]), [
    ['12-13 20:56', '设为 11 · 收银员', '理论 11', 0],
    ['12-13 20:56 前', '卖出 3，还没设总数，不计扣减', '', 2]
  ])
  assert.equal(helper.buildDailyHistory([set]).length, 1)
})

test('点单几秒后才设总数、扣减记在设总数之后的，订单也归到之后', () => {
  const set = opSet('2026-12-15 20:15:16', 24, 0)
  const late = orderLine('A', '2026-12-15 20:15:11', 6)
  const text = rows => rows.map(r => [r.dateText, r.changeText, r.orders.map(o => o.qtyText).join(), r.restText])
  assert.deepEqual(text(helper.buildDailyHistory([delta('2026-12-15 20:15:16', 6, 0, 24, 18), set, delta('2026-12-15 19:35:01', 7, 0, 7, 0)], '', [orderLine('A', '2026-12-15 19:37:53', 7), late])), [
    ['12-15 20:15 后', '扣减 6', '点 6', ''],
    ['12-15 20:15', '设为 24 · 收银员', '', ''],
    ['12-15 20:15 前', '扣减 7', '点 7', '']
  ])
  // 扣减确实记在设总数之前的不动
  assert.deepEqual(text(helper.buildDailyHistory([delta('2026-12-15 21:00:00', 6, 0, 24, 18), set, delta('2026-12-15 20:15:00', 6, 0, 6, 0)], '', [late])).map(r => r[2]), ['', '', '点 6'])
})

test('没关联小程序订单的扣减写明桌号，对不上桌的只写份数', () => {
  const linked = orderLine('A', '2026-12-23 18:00:00', 2)
  const loose = (no, table, time, qty, ret) => Object.assign(orderLine(no, time, qty, ret), { order_code: '', table_name: table })
  const run = (deduct, ret, lines, unlinked) => {
    const [row] = helper.buildDailyHistory([delta('2026-12-23 18:10:00', deduct, ret, 20, 20 - deduct + ret)], '', lines, unlinked)
    return [row.orders.length, row.restText]
  }
  assert.deepEqual(run(1, 0, [], [loose('B', '厅6', '2026-12-23 18:13:46', 1)]), [0, '厅6 扣减 1，没有关联的小程序订单'])
  assert.deepEqual(run(8, 1, [linked], [
    loose('B', '厅6', '2026-12-23 18:13:46', 1), loose('B', '厅6', '2026-12-23 18:20:00', 1), loose('C', '卡2', '2026-12-23 19:00:00', 3, '2026-12-23 19:05:00')
  ]), [1, '厅6 扣减 2；卡2 扣减 3，退库 3，没有关联的小程序订单。另有扣减 1，没查到是哪桌'])
  assert.deepEqual(run(2, 0, [linked], []), [1, ''])
  // 采集机连不上或旧后端
  assert.deepEqual(run(3, 0, [linked], null), [1, '扣减 1，没有关联的小程序订单'])
})

test('取消设置单独成条；只有盘点的日子；空数据', () => {
  const cancel = helper.buildDailyHistory([{ event_type: 'op_cancel', event_time: '2026-12-13 20:56:00', stock_before: 4, stock_after: null }])
  assert.deepEqual(cancel.map(r => [r.badgeText, r.changeText, r.stockText]), [['取消设置', '不再跟踪库存', '未跟踪']])
  const [st] = helper.buildDailyHistory([{ event_type: 'stocktake', event_time: '2026-12-13 20:56:00', actual_qty: 4, theoretical_qty: 4, diff_qty: 0 }])
  assert.deepEqual([st.dateText, st.changeText, st.stockText, st.notes.length], ['12-13', '无扣减', '', 1])
  assert.deepEqual(helper.buildDailyHistory(null), [])
})

test('每天下面按订单统计：同一单合并，退菜算在退的那天，没关联订单的份数单独说明', () => {
  const line = (no, item, qty, ret) => ({ meituan_order_no: no, order_code: 'QJ_' + no, table_name: '厅7', qty, item_time: item, return_time: ret || null })
  const days = helper.buildDailyHistory([
    delta('2026-12-21 10:00:00', 0, 1, 2, 3),
    delta('2026-12-20 19:00:00', 7, 0, 9, 2)
  ], '', [
    line('B', '2026-12-21 00:30:00', 1),
    line('A', '2026-12-20 20:20:35', 2),
    line('A', '2026-12-20 19:01:00', 1),
    line('C', '2026-12-20 21:00:00', 1, '2026-12-21 10:01:00')
  ])
  assert.deepEqual(days[1].orders.map(o => [o.code, o.timeText, o.qtyText]), [
    ['QJ_A', '19:01', '点 3'], ['QJ_C', '21:00', '点 1'], ['QJ_B', '次日 00:30', '点 1']
  ])
  assert.equal(days[1].restText, '扣减 2，没有关联的小程序订单')
  assert.deepEqual([days[0].orders[0].qtyText, days[0].restText], ['退 1', ''])
})

test('没有订单数据（旧后端）时不影响按日汇总', () => {
  const [day] = helper.buildDailyHistory([delta('2026-12-20 19:00:00', 2, 0, 6, 4)])
  assert.deepEqual([day.orders, day.changeText], [[], '扣减 2'])
})

test('点订单进入订单详情，返回时不重新加载，未保存的实盘数还在', async () => {
  const urls = []
  let page
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { staff: { title_level: 100 }, requestPrefix: '' } })
  global.wx = { navigateTo: o => { urls.push(o.url); if (urls.length === 2) o.fail() } }
  global.Page = p => { page = p }
  require('../pages/restaurant/dish_stocktake/index.js')
  let loads = 0
  Object.assign(page, { setData() {}, loadSnapshot: async () => { loads++ } })
  const [day] = helper.buildDailyHistory([delta('2026-12-18 18:50:00', 2, 0, 8, 6)], '', [Object.assign(orderLine('A', '2026-12-18 18:46:00', 2), { order_id: 74784 })])
  const tap = id => page.onOpenOrder({ currentTarget: { dataset: { id } } })

  await page.onShow()
  assert.equal(loads, 1)
  tap(day.orders[0].id)
  tap(day.orders[0].id) // 连点只打开一次
  assert.deepEqual(urls, ['/pages/restaurant/order_detail/index?id=74784'])
  await page.onShow()
  assert.equal(loads, 1)
  await page.onShow() // 之后切回来照常刷新
  assert.equal(loads, 2)
  tap(0)
  assert.equal(urls.length, 1)
  tap(5) // 打开失败
  await page.onShow()
  assert.equal(loads, 3)
})

test('营业日、统计时间和自然数输入', () => {
  assert.equal(helper.currentBizDate(new Date(2027, 0, 1, 5, 59)), '2026-12-31')
  assert.equal(helper.currentBizDate(new Date(2027, 0, 1, 6, 0)), '2027-01-01')
  assert.equal(helper.periodText('2026-12-20 09:00:00', '2026-12-22 08:59:59'), '12-20 09:00 ~ 12-22 08:59')
  assert.equal(helper.periodText(undefined, '2026-12-22 08:59:59'), '')
  assert.deepEqual(['12', '1.5', '-3', '007', '0', 'a', '', undefined].map(helper.naturalNumber), ['12', '15', '3', '7', '0', '', '', ''])
})

test('页面默认查当天，换时间段重查；表格数字和实际清点', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const calls = [], saves = [], waits = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { staff: { title_level: 100 } } })
  global.wx = { showToast() {} }
  const reply = q => ({ period_start: q.startDate + ' 09:00:00', as_of_time: q.date + ' 21:00:00', is_realtime: true, day_stocktakes: [], places: [{ id: 1, name: '餐柜' }, { id: 2, name: '餐库' }, { id: 3, name: '便柜' }], items: [
    { dish_code: '1', dish_name: '可乐', tracked: true, opening_qty: 1, stock_in_qty: 8, sale_qty: 3, adjust_qty: 0, theoretical_qty: 6, opening_place_qtys: [1, 0, 0] },
    { dish_code: '2', dish_name: '面', tracked: false, opening_qty: null, stock_in_qty: null, sale_qty: null, adjust_qty: null, theoretical_qty: null, opening_place_qtys: null }] })
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: q => { calls.push(q); return waits.length ? waits.shift()(q) : Promise.resolve(reply(q)) },
    saveStocktake: async p => { saves.push(p); return { id: 9 } }
  } }
  let page
  delete require.cache[require.resolve('../pages/restaurant/dish_stocktake/index.js')]
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  const today = helper.currentBizDate()
  page.onLoad()
  await page.onShow()
  assert.deepEqual([calls[0].startDate, calls[0].date, calls[0].categories], [today, today, '饮料'])
  assert.deepEqual(page.data.visibleItems.map(x => [x.dish_name, x.openingText, x.inText, x.saleText, x.diffText, ...x.cells.map(c => c.opening), x.theoreticalText].join(' ')), ['可乐 1 8 3 0 1 0 0 6', '面 -- -- -- -- -- -- -- --'])

  // 先发的请求后返回，不能盖掉新的时间段
  let slow
  waits.push(() => new Promise(r => { slow = r }))
  page.onDateRangeChange({ detail: { startDate: '2026-12-01', endDate: '2026-12-02' } })
  page.onDateRangeChange({ detail: { startDate: '2026-12-10', endDate: '2026-12-12' } })
  await new Promise(r => setImmediate(r))
  slow(reply({ startDate: '2026-12-01', date: '2026-12-02' }))
  await new Promise(r => setImmediate(r))
  assert.equal(page.data.asOfTime, '2026-12-12 21:00:00')
  assert.equal(page.data.loading, false)

  const input = (key, place, value) => page.onActualInput(Object.assign(tap({ key, place }), { detail: { value } }))
  assert.equal(input('1__', 0, '3.'), '3')
  input('1__', 1, '2')
  input('2__', 2, '0')
  assert.deepEqual([page.data.visibleItems[0].theoreticalText, page.data.visibleItems[0].diffText, page.data.summary.enteredCount, page.data.summary.balanceSumText], ['6', '1', 2, '6'])
  await page.onSave()
  // 差不为 0 的先列出来，没有结余的不算；返回修改时不保存
  assert.deepEqual([page.data.diffConfirmVisible, saves.length, page.data.diffRows.map(r => [r.name, r.balanceText, r.actualText, r.diffText, r.diffNum].join())], [true, 0, ['可乐,6,5,1,1']])
  page.onCloseDiffConfirm()
  assert.deepEqual([page.data.diffConfirmVisible, page.data.visibleItems[0].cells[0].str], [false, '3'])
  await page.onSave()
  await page.onConfirmDiffSave()
  assert.deepEqual([page.data.diffConfirmVisible, saves.length], [false, 1])
  assert.deepEqual([saves[0].stocktake_date, saves[0].as_of_time, saves[0].lines.map(l => [...l.places.map(p => p.qty), l.actual_qty].join())], ['2026-12-12', '2026-12-12 21:00:00', ['3,2,0,5', '0,0,0,0']])
  page.onDateRangeChange({ detail: { startDate: '2099-01-01', endDate: '2099-01-01' } })
  assert.deepEqual([page.data.startDate, page.data.endDate], [today, today])
})

test('后端不让盘以前的日期时只能查看，旧后端没说的照常能盘', async () => {
  let page
  let can = false
  const saves = []
  const toasts = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 's', staff: { title_level: 200 } } })
  global.wx = { showToast: o => toasts.push(o.title), stopPullDownRefresh() {} }
  global.Page = options => { page = options }
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ can_stocktake: can, places: [{ id: 1, name: '餐柜' }], items: [{ dish_code: 'a', dish_name: 'a', tracked: true, theoretical_qty: 5, adjust_qty: 0 }] }),
    saveStocktake: async p => { saves.push(p); return { id: 1 } }
  } }
  delete require.cache[require.resolve('../pages/restaurant/dish_stocktake/index.js')]
  require('../pages/restaurant/dish_stocktake/index.js')
  page.setData = function (patch) { for (const k of Object.keys(patch)) { const m = k.match(/^(\w+)\[(\d+)\]$/); if (m) this.data[m[1]][m[2]] = patch[k]; else this.data[k] = patch[k] } }
  page.onLoad()
  await page.loadSnapshot(false)
  page.onActualInput({ currentTarget: { dataset: { key: 'a__', place: 0 } }, detail: { value: '5' } })
  await page.onSave()
  assert.deepEqual([page.data.canStocktake, saves.length, toasts.pop()], [false, 0, '只能盘点当天的库存'])
  can = undefined
  await page.loadSnapshot(false)
  page.onActualInput({ currentTarget: { dataset: { key: 'a__', place: 0 } }, detail: { value: '5' } })
  await page.onSave()
  assert.deepEqual([page.data.canStocktake, saves.length], [true, 1])
})

test('存过的盘点单没改动不再保存；改了、清空了才提交', async () => {
  let page
  const saves = []
  const toasts = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 's', staff: { title_level: 200 } } })
  global.wx = { showToast: o => toasts.push(o.title), stopPullDownRefresh() {} }
  global.Page = options => { page = options }
  const item = (code, saved) => ({ dish_code: code, dish_tag: 't', dish_name: code, tracked: true, theoretical_qty: 5, adjust_qty: 0, place_qtys: [5], saved_place_qtys: saved })
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async q => (q.stocktakeId
      ? { places: [{ id: 1, name: '餐柜' }], as_of_time: 'T', selected_stocktake: { id: 7, remark: '早班' }, items: [item('a', [5]), item('b', [5]), item('c', null)] }
      : { places: [{ id: 1, name: '餐柜' }], as_of_time: 'T', items: [item('a', null), item('b', null), item('c', null)] }),
    saveStocktake: async p => { saves.push(p); return { id: 7 } }
  } }
  delete require.cache[require.resolve('../pages/restaurant/dish_stocktake/index.js')]
  require('../pages/restaurant/dish_stocktake/index.js')
  page.setData = function (patch) { for (const k of Object.keys(patch)) { const m = k.match(/^(\w+)\[(\d+)\]$/); if (m) this.data[m[1]][m[2]] = patch[k]; else this.data[k] = patch[k] } }
  const fill = (key, value) => page.onActualInput({ currentTarget: { dataset: { key, place: 0 } }, detail: { value } })
  page.onLoad()
  await page.loadSnapshot(false)
  fill('a__t', '5')
  fill('b__t', '5')
  await Promise.all([page.onSave(), page.onSave()]) // 连点
  assert.deepEqual([saves.length, saves[0].remark, saves[0].cleared, page.data.selectedStocktakeId], [1, null, [], 7])
  await page.onSave()
  assert.deepEqual([saves.length, toasts.pop()], [1, '没有改动，不用重复保存'])
  fill('b__t', '')
  page.onRemarkInput({ detail: { value: '' } })
  await page.onSave()
  assert.deepEqual([saves.length, saves[1].remark, saves[1].lines.map(l => l.dish_code), saves[1].cleared], [2, '', ['a'], [{ dish_code: 'b', dish_tag: 't' }]])
})

test('变化历史表格：入库、出库、退库、结余前后接得上', () => {
  const cells = events => helper.buildDailyHistory(events, '2026-12-14').map(r => [r.dateText, r.inText, r.outText, r.retText, r.balanceText, r.subText])
  assert.deepEqual(cells([
    delta('2026-12-17 20:00:00', 2, 1, 16, 15),
    opSet('2026-12-17 14:00:00', 16, null), // 取消前剩 15，只多 1
    delta('2026-12-17 13:30:00', 3, 0, null, null), // 没设总数，不计
    { event_type: 'op_cancel', event_time: '2026-12-17 13:00:00', stock_before: 15, stock_after: null },
    opSet('2026-12-16 12:00:00', 15, 20),
    { event_type: 'stocktake', event_time: '2026-12-15 20:00:00', actual_qty: 19, theoretical_qty: 20, diff_qty: -1 },
    opSet('2026-12-14 11:00:00', 20, 15),
    opSet('2026-12-13 20:00:00', 15, null)
  ]), [
    ['12-17 14:00 后', '0', '2', '1', '15', ''],
    ['12-17 14:00', '1', '0', '0', '16', '收银员'],
    ['12-17 13:00 后', '--', '--', '--', '--', ''],
    ['12-17 13:00', '--', '--', '--', '--', '不再跟踪库存'],
    ['12-16 12:00', '0', '5', '0', '15', '收银员'],
    ['12-15', '0', '0', '0', '20', ''],
    ['12-14 11:00', '5', '0', '0', '20', '收银员']
  ])
  const [first, before] = [helper.buildDailyHistory([opSet('2026-12-13 20:56:00', 11, null)], '', [orderLine('A', '2026-12-13 15:49:00', 2)])].flat()
  assert.deepEqual([first.inText, first.balanceText, before.outText, before.subText], ['11', '11', '--', '卖出 2，还没设总数，不计扣减'])
})

test('盘点后从实盘数接着算：盘点单独成条，前后的扣减分开', () => {
  const count = (before, actual) => ({ event_type: 'stocktake', event_time: '2026-12-15 20:00:00', actual_qty: actual, theoretical_qty: before, diff_qty: before === null ? null : actual - before, stock_before: before, stock_after: actual, operator_name: '苍杰' })
  const rows = helper.buildDailyHistory([delta('2026-12-15 21:00:00', 2, 0, 18, 16), count(20, 18), delta('2026-12-15 12:00:00', 1, 0, 21, 20)], '', [orderLine('A', '2026-12-15 21:01:00', 2)])
  assert.deepEqual(rows.map(r => [r.dateText, r.badgeText || '', r.outText, r.balanceText, r.subText, r.orders.length]), [
    ['12-15 20:00 后', '', '2', '16', '', 1],
    ['12-15 20:00', '盘点', '0', '18', '实盘 18，差 2 · 苍杰', 0],
    ['12-15 20:00 前', '', '1', '20', '', 0]
  ])
  assert.equal(helper.buildDailyHistory([count(null, 5)])[0].subText, '实盘 5 · 苍杰')
})

test('展开订单后按时间逐单显示出库、退库、结余，最后一行等于当天结余', () => {
  const line = (no, table, time, qty, ret) => Object.assign(orderLine(no, '2026-12-23 ' + time, qty, ret), { table_name: table, order_id: 5 })
  const loose = (...args) => Object.assign(line(...args), { order_id: 0, order_code: '' })
  const run = (lines, unlinked) => helper.buildDailyHistory([delta('2026-12-23 18:10:00', 8, 3, 20, 15)], '', lines, unlinked)[0]
  const cells = row => row.rows.map(r => [r.name, r.code || r.sub, r.outText, r.retText, r.balanceText])
  const row = run([line('A', '厅7', '18:00:00', 3, '2026-12-23 19:00:00'), line('C', '厅8', '21:00:00', 1)], [loose('B', '厅6', '20:00:00', 2)])
  assert.deepEqual(cells(row), [
    ['18:00 厅7', 'QJ_A', '3', '3', '20'],
    ['20:00 厅6', '没有关联的小程序订单', '2', '0', '18'],
    ['21:00 厅8', 'QJ_C', '1', '0', '17'],
    ['其余', '没查到是哪桌', '2', '0', '15']
  ])
  assert.equal(row.balanceText, '15')
  // 订单比美团扣减还多，对不上，不写结余
  assert.deepEqual(cells(run([line('A', '厅7', '18:00:00', 9)], null))[0], ['18:00 厅7', 'QJ_A', '9', '0', '--'])
})

test('调整排序：按分类筛选，填序号后排序，只动这个分类', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = []
  const item = (code, cat) => ({ dish_code: code, dish_name: code, category_name: cat, sort_order: 1 })
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ items: [item('a', '饮料'), item('X', '酒水'), item('b', '饮料'), item('c', '饮料'), item('Y', '酒水'), item('d', '饮料')] }),
    saveSort: async p => { saves.push(p.items.map(i => i.dish_code).join('')) }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  const all = () => page.data.sortItems.map(i => i.dish_code).join('')
  const rows = () => page.data.sortRows.map(i => i.dish_code).join('')
  const fill = (code, value) => page.onSortNumInput(Object.assign(tap({ key: code + '__' }), { detail: { value } }))

  await page.onOpenSort()
  assert.deepEqual([page.data.sortCategory, rows(), all()], ['饮料', 'abcd', 'aXbcYd']) // 默认饮料
  page.onSelectSortCategory(tap({ val: '全部' }))
  assert.equal(rows(), 'aXbcYd')
  page.onSelectSortCategory(tap({ val: '饮料' }))
  fill('d', '1')
  fill('a', '3')
  assert.equal(rows(), 'abcd') // 填的时候不跳行
  assert.equal(page.data.sortNumCount, 2)
  page.onApplyNumbers()
  assert.deepEqual([rows(), all(), page.data.sortNumCount], ['dbac', 'dXbaYc', 0])
  page.onStepMove(tap({ index: 0, dir: 1 }))
  assert.equal(all(), 'bXdaYc')
  // 点选连排也只在这个分类里排
  page.onSwitchSortMode(tap({ mode: 'pick' }))
  assert.equal(page.data.pickVisibleItems.length, 4)
  page.onTogglePickItem(tap({ key: 'c__' }))
  page.onApplyPicked()
  assert.equal(all(), 'cXbdYa')
  // 搜索只影响显示：序号仍是在分类里的第几位，换着搜时填过的还在
  const search = value => page.onSortKeywordInput({ detail: { value } })
  const shown = () => page.data.sortRows.map((r, i) => (r.hit ? `${i + 1}${r.dish_code}${r.num}` : '')).join('')
  search('D')
  assert.equal(shown(), '3d')
  fill('d', '1')
  search('a')
  fill('a', '2')
  assert.equal(shown(), '4a2')
  page.onApplyNumbers()
  assert.deepEqual([shown(), rows()], ['2a', 'dacb'])
  page.onClearSortKeyword()
  assert.equal(shown(), '1d2a3c4b')
  fill('c', '1'); fill('b', '2'); fill('d', '3')
  page.onApplyNumbers()
  assert.equal(all(), 'cXbdYa')
  // 切换分类、保存前没点按钮的序号也会排上
  fill('a', '1')
  page.onSelectSortCategory(tap({ val: '酒水' }))
  assert.deepEqual([rows(), all()], ['XY', 'aXcbYd'])
  fill('Y', '1')
  await page.onSaveSort()
  assert.deepEqual(saves, ['aYcbXd'])
})

test('盘点页默认查饮料，打开已保存的盘点单时按那张单的分类查', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const asked = []
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async q => { asked.push(q.categories); return { items: [], day_stocktakes: [{ id: 5, categories: '酒水' }] } },
    getHistory: async () => [{ id: 6, categories: '全部' }, { id: 7, categories: '饮料' }, { id: 8, categories: '饮料,酒水' }]
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  await page.loadSnapshot(false)
  page.onSelectStocktake(tap({ id: 5 }))
  page.onSelectStocktake(tap({ id: '' })) // 最新推算：分类不变
  await page.onOpenHistory()
  for (const id of [6, 7, 8]) page.onPickHistory(tap({ id, date: '2026-12-24' }))
  assert.deepEqual(asked, ['饮料', '酒水', '酒水', '全部', '饮料', '全部'])
})

test('设置简称：有简称显示简称，清空恢复全称，只提交改过的，不冲掉填好的实盘数', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = []
  const item = (code, name, short, cat = '饮料') => ({ dish_code: code, dish_name: name, short_name: short, category_name: cat, tracked: true, theoretical_qty: 5 })
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const old = require.cache[apiPath]
  let fail = false
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ places: [{ id: 1, name: '餐柜' }], items: [item('a', '【山姆】奇异果汁', null), item('b', '汤力水', '汤力'), item('c', '朝日啤酒', null, '酒水')] }),
    saveShortNames: async p => { if (fail) throw 404; saves.push(p.items) }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  const input = (key, value) => Object.assign(tap({ key }), { detail: { value } })
  const names = () => page.data.visibleItems.map(i => i.showName)

  await page.loadSnapshot(false)
  assert.deepEqual(names(), ['【山姆】奇异果汁', '汤力', '朝日啤酒'])
  page.onActualInput(Object.assign(tap({ key: 'a__', place: 0 }), { detail: { value: '3' } }))
  await page.onOpenShort()
  assert.deepEqual(page.data.shortRows.map(r => r.dish_name), ['【山姆】奇异果汁', '汤力水']) // 默认饮料
  page.onShortInput(input('a__', ' 奇异果 '))
  page.onShortInput(input('b__', ''))
  page.onSelectShortCategory(tap({ val: '酒水' }))
  page.onShortInput(input('c__', '朝日'))
  page.onShortInput(input('c__', '')) // 改回原样不算改过
  page.onSelectShortCategory(tap({ val: '饮料' }))
  assert.deepEqual([page.data.shortRows.map(r => r.edit), page.data.shortEditCount], [[' 奇异果 ', ''], 2])
  fail = true
  await page.onSaveShort()
  assert.deepEqual([page.data.shortVisible, page.data.shortEditCount, page.data.shortSaving], [true, 2, false])
  fail = false
  await page.onSaveShort()
  assert.deepEqual(saves, [[{ dish_code: 'a', dish_tag: '', short_name: '奇异果' }, { dish_code: 'b', dish_tag: '', short_name: '' }]])
  assert.deepEqual([page.data.shortVisible, names(), page.data.visibleItems[0].cells[0].str], [false, ['奇异果', '汤力水', '朝日啤酒'], '3'])
  // 简称、全称都能搜到；盘点单里存的仍是全称
  for (const kw of ['奇异果', '山姆']) { page.onKeywordInput({ detail: { value: kw } }); assert.deepEqual(names(), ['奇异果']) }
  assert.equal(helper.buildSavePayload({ items: page.data.allItems }).lines[0].dish_name, '【山姆】奇异果汁')
})

test('明细弹窗设置简称：只存这一个商品，标题跟着变，失败保留输入，没改不请求', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = []
  let fail = true
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ places: [{ id: 1, name: '餐柜' }], items: [{ dish_code: 'a', dish_tag: 't', dish_name: '【山姆】山楂汁', category_name: '饮料', unit_name: '份', tracked: true, theoretical_qty: 20 }] }),
    getDishHistory: async () => ({ tracked: true, current_stock: 19, events: [] }),
    saveShortNames: async p => { if (fail) throw 404; saves.push(p.items) }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  const head = () => [page.data.dishHistoryTitle, page.data.dishHistorySub]
  const type = value => page.onDishShortInput({ detail: { value } })

  await page.loadSnapshot(false)
  page.onActualInput(Object.assign(tap({ key: 'a__t', place: 0 }), { detail: { value: '3' } }))
  await page.onOpenDishHistory(tap({ key: 'a__t' }))
  assert.deepEqual(head(), ['【山姆】山楂汁', '饮料 · 份 · 当前结余 19'])
  page.onOpenDishShort()
  type(' 山楂汁 ')
  await page.onSaveDishShort()
  assert.deepEqual([page.data.dishShortVisible, page.data.dishShortEdit, page.data.shortSaving], [true, ' 山楂汁 ', false])
  fail = false
  await page.onSaveDishShort()
  assert.deepEqual(saves, [[{ dish_code: 'a', dish_tag: 't', short_name: '山楂汁' }]])
  assert.deepEqual([page.data.dishShortVisible, page.data.dishHistoryVisible, ...head()], [false, true, '山楂汁', '【山姆】山楂汁 · 饮料 · 份 · 当前结余 19'])
  assert.deepEqual([page.data.visibleItems[0].showName, page.data.visibleItems[0].cells[0].str], ['山楂汁', '3'])
  page.onOpenDishShort()
  assert.equal(page.data.dishShortEdit, '山楂汁')
  await page.onSaveDishShort()
  assert.deepEqual([saves.length, page.data.dishShortVisible], [1, false])
  page.onOpenDishShort()
  type('')
  await page.onSaveDishShort()
  assert.deepEqual([saves[1][0].short_name, ...head()], ['', '【山姆】山楂汁', '饮料 · 份 · 当前结余 19'])
})

test('明细弹窗设置规格：单瓶容量和整件数量可以只填一项，失败保留输入，没改不请求，不冲掉实盘数', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = []
  const toasts = []
  let fail = true
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast: o => { toasts.push(o.title) } }
  const old = require.cache[apiPath]
  const item = (code, more) => Object.assign({ dish_code: code, dish_tag: 't', dish_name: '东方树叶', category_name: '饮料', unit_name: '份', tracked: true, theoretical_qty: 6 }, more)
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ places: [{ id: 1, name: '餐柜' }], items: [item('a'), item('b', { bottle_ml: 330, bottles_per_case: 24 })] }),
    getDishHistory: async () => ({ tracked: true, current_stock: 6, events: [] }),
    saveSpec: async p => { if (fail) throw 404; saves.push(p) }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  const type = (field, value) => assert.equal(page.onSpecInput(Object.assign(tap({ field }), { detail: { value } })), undefined)
  const sub = () => page.data.dishHistorySub

  await page.loadSnapshot(false)
  page.onActualInput(Object.assign(tap({ key: 'a__t', place: 0 }), { detail: { value: '3' } }))
  await page.onOpenDishHistory(tap({ key: 'b__t' }))
  assert.equal(sub(), '饮料 · 份 · 330毫升 × 24瓶/件 · 当前结余 6')
  const listed = () => page.data.visibleItems.map(it => it.specShort)
  assert.deepEqual(listed(), ['', '330ml×24'])
  await page.onOpenDishHistory(tap({ key: 'a__t' }))
  assert.equal(sub(), '饮料 · 份 · 当前结余 6')
  page.onOpenDishSpec()
  assert.deepEqual([page.data.specName, page.data.specMl, page.data.specCase], ['东方树叶', '', ''])
  type('specMl', '0')
  await page.onSaveDishSpec()
  assert.deepEqual([toasts.pop(), page.data.specVisible], ['规格不能填 0', true])
  type('specMl', '500')
  type('specCase', '1.5')
  assert.equal(page.data.specCase, '15')
  await page.onSaveDishSpec()
  assert.deepEqual([page.data.specVisible, page.data.specMl, page.data.specSaving], [true, '500', false])
  fail = false
  await page.onSaveDishSpec()
  assert.deepEqual(saves, [{ dish_code: 'a', dish_tag: 't', bottle_ml: 500, bottles_per_case: 15 }])
  assert.deepEqual([page.data.specVisible, sub(), page.data.visibleItems[0].cells[0].str], [false, '饮料 · 份 · 500毫升 × 15瓶/件 · 当前结余 6', '3'])
  assert.deepEqual(listed(), ['500ml×15', '330ml×24'])
  page.onOpenDishSpec()
  await page.onSaveDishSpec()
  assert.deepEqual([saves.length, page.data.specVisible], [1, false])
  page.onOpenDishSpec()
  type('specMl', '')
  await page.onSaveDishSpec()
  assert.deepEqual([saves[1].bottle_ml, sub()], [null, '饮料 · 份 · 15瓶/件 · 当前结余 6'])
  assert.deepEqual(listed(), ['15瓶/件', '330ml×24'])
})

test('没卖过的点确认按推算数填上，取消恢复原来填的，随盘点保存', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = []
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const item = (code, sale, theo) => ({ dish_code: code, dish_name: code, tracked: true, sale_qty: sale, theoretical_qty: theo, adjust_qty: 0, place_qtys: theo === null || code === 'd' ? null : [theo - 4, 4] })
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ places: [{ id: 1, name: '餐柜' }, { id: 2, name: '餐库' }], items: [item('a', 0, 11), item('b', 2, 11), item('c', null, null), item('d', 0, 4)] }),
    saveStocktake: async p => { saves.push(p.lines) }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  await page.loadSnapshot(false)
  assert.deepEqual(page.data.visibleItems.map(x => [x.canConfirm, x.confirmOff]), [[true, false], [false, false], [false, false], [true, true]])
  const a = () => { const x = page.data.visibleItems[0]; return [x.cells.map(c => c.str).join(), x.diffText, x.confirmed, page.data.summary.enteredCount] }
  const toggle = key => page.onToggleConfirm(tap({ key }))
  toggle('b__') // 卖过的不能直接确认
  assert.equal(page.data.summary.enteredCount, 0)
  toggle('a__')
  assert.deepEqual(a(), ['7,4', '0', true, 1])
  toggle('a__')
  assert.deepEqual(a(), [',', '0', false, 0])
  page.onActualInput(Object.assign(tap({ key: 'a__', place: 0 }), { detail: { value: '10' } }))
  assert.deepEqual(a(), ['10,', '1', false, 1])
  // 手填的和结余对不上，不能点确认
  assert.equal(page.data.visibleItems[0].confirmOff, true)
  toggle('a__')
  assert.deepEqual(a(), ['10,', '1', false, 1])
  // 手填到和结余一致不会自动锁住；点确认时保留自己填的分法
  page.onActualInput(Object.assign(tap({ key: 'a__', place: 0 }), { detail: { value: '11' } }))
  assert.deepEqual(a(), ['11,', '0', false, 1])
  toggle('a__')
  assert.deepEqual(a(), ['11,', '0', true, 1])
  // 没盘点过的只有结余：不填点不了，手填到合计一致才能确认；取消后留着手填的
  const d = () => { const x = page.data.visibleItems[3]; return [x.theoreticalText, x.cells.map(c => c.opening + ':' + c.str).join(), x.confirmOff, x.confirmed] }
  const fillD = (place, value) => page.onActualInput(Object.assign(tap({ key: 'd__', place }), { detail: { value } }))
  toggle('d__')
  assert.deepEqual(d(), ['4', '--:,--:', true, false])
  fillD(0, '1')
  toggle('d__')
  assert.deepEqual(d(), ['4', '--:1,--:', true, false])
  fillD(1, '3')
  assert.deepEqual(d(), ['4', '--:1,--:3', false, false])
  toggle('d__')
  assert.deepEqual(d(), ['4', '--:1,--:3', false, true])
  toggle('d__')
  assert.deepEqual(d(), ['4', '--:1,--:3', false, false])
  await page.onSave()
  assert.deepEqual(saves.map(lines => lines.map(l => [l.dish_code, l.actual_qty, l.places.map(p => p.qty).join()])), [[['a', 11, '11,0'], ['d', 4, '1,3']]])
})

test('存放位置：增加、改名、上移、删除后列跟着变，没保存的数还在', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = [], toasts = []
  let places = [{ id: 1, name: '餐柜' }, { id: 2, name: '餐库' }, { id: 3, name: '便柜' }]
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast: o => toasts.push(o.title) }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ places, items: [{ dish_code: 'a', dish_name: 'a', tracked: true, theoretical_qty: 9, adjust_qty: 0, opening_place_qtys: places.map((p, i) => (i ? 0 : 9)) }] }),
    savePlaces: async p => { saves.push(p); places = p.items.map(x => ({ id: x.id || 4, name: x.name })) }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  const at = (index, value) => Object.assign(tap({ index }), { detail: { value } })
  await page.loadSnapshot(false)
  const fill = (place, value) => page.onActualInput(Object.assign(tap({ key: 'a__', place }), { detail: { value } }))
  fill(0, '1'); fill(1, '2'); fill(2, '3')
  page.onOpenPlaces()
  page.onRemovePlace(at(1))
  page.onMovePlaceUp(at(1))
  page.onAddPlace()
  await page.onSavePlaces()
  assert.deepEqual([toasts, saves.length], [['位置名称不能为空'], 0])
  page.onPlaceNameInput(at(2, '便柜'))
  await page.onSavePlaces()
  assert.equal(toasts[1], '位置名称重复了')
  page.onPlaceNameInput(at(2, ' 冰箱 '))
  await page.onSavePlaces()
  assert.deepEqual(saves, [{ items: [{ id: 3, name: '便柜' }, { id: 1, name: '餐柜' }, { id: null, name: '冰箱' }], removed_ids: [2] }])
  assert.deepEqual([page.data.placeVisible, page.data.places.map(p => p.name)], [false, ['便柜', '餐柜', '冰箱']])
  assert.deepEqual([page.data.visibleItems[0].cells.map(c => c.str), page.data.visibleItems[0].diffText], [['3', '1', ''], '5'])
  page.onOpenPlaces()
  page.onRemovePlace(at(0)); page.onRemovePlace(at(0)); page.onRemovePlace(at(0))
  assert.deepEqual([page.data.placeRows.length, toasts[2]], [1, '至少要留一个位置'])
})

test('填序号：重复的挨着放，0 和空的不算，超过总数的放最后', () => {
  const sort = nums => helper.sortByNumbers('abcde'.split('').map((key, i) => ({ key, num: nums[i] || '' }))).map(r => r.key).join('')
  assert.equal(sort(['', '', '1', '1']), 'cdabe')
  assert.equal(sort(['99', '0', '', '', '2']), 'becda')
  assert.equal(sort([]), 'abcde')
})

test('盘点异常列表：按盘点单分组，仓位用当时的名字，有简称显示简称；加载失败可以重试', async () => {
  const { loadPage } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const calls = []
  let fail = false
  const place = (id, name, theo, actual) => ({ place_id: id, place_name: name, theoretical_qty: theo, actual_qty: actual })
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getStocktakeDiffs: async (...a) => {
      calls.push(a)
      if (fail) throw 500
      return [
        { id: 5, stocktake_id: 2, dish_name: '鹅岛', short_name: '鹅', as_of_time: '2026-12-25 21:49:10', staff_name: '小王', theoretical_qty: 14, actual_qty: 13, places: [place(1, '餐柜', 14, 6), place(2, '餐库', 0, 7)] },
        { id: 6, stocktake_id: 2, dish_name: '施泰克', as_of_time: '2026-12-25 21:49:10', staff_name: '小王', theoretical_qty: 1.1, actual_qty: 1.4, places: [] },
        { id: 3, stocktake_id: 1, dish_name: '可乐', as_of_time: '2026-12-24 22:00:00', staff_name: '', theoretical_qty: 3, actual_qty: 5, places: [place(4, '冰箱', null, 5)] }
      ]
    }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  page.setData({ today: '2026-12-25', historyVisible: true })
  await page.onOpenDiffList()
  const show = g => [g.timeText, g.staffName, g.places.map(p => p.name).join(), g.rows.map(r => `${r.name} ${r.slots.map(s => s.theory + '/' + s.actual).join(' ')} ${r.diffText}`)]
  assert.deepEqual(calls, [['2026-11-25', '2026-12-25']])
  assert.deepEqual([page.data.diffListVisible, page.data.diffListLoading, page.data.diffListCount], [true, false, 3])
  assert.deepEqual(page.data.diffGroups.map(show), [
    ['2026-12-25 21:49', '小王', '餐柜,餐库', ['鹅 14/6 0/7 14/13 1', '施泰克 --/-- --/-- 1.1/1.4 -0.3']],
    ['2026-12-24 22:00', '店员', '冰箱', ['可乐 --/5 3/5 -2']]
  ])
  fail = true
  await page.onOpenDiffList()
  assert.deepEqual([page.data.diffListFailed, page.data.diffListLoading, page.data.diffGroups.length], [true, false, 0])
  page.onCloseDiffList()
  assert.deepEqual([page.data.diffListVisible, page.data.historyVisible], [false, true])
})

test('盘点异常列表的差带正负，页面据此正红负绿', () => {
  const rows = helper.groupStocktakeDiffs([{ id: 1, stocktake_id: 1, dish_name: '可乐', theoretical_qty: 6, actual_qty: 5 }, { id: 2, stocktake_id: 1, dish_name: '雪碧', theoretical_qty: 3, actual_qty: 5 }])[0].rows
  assert.deepEqual(rows.map(r => [r.diffNum, r.diffText]), [[1, '1'], [-2, '-2']])
})
