const test = require('node:test')
const assert = require('node:assert/strict')
const helper = require('../utils/dish_stocktake.js')

test('formatQty strips trailing zeros and handles null', () => {
  assert.equal(helper.formatQty(null), '--')
  assert.equal(helper.formatQty(7.0), '7')
  assert.equal(helper.formatQty('7.500'), '7.5')
})

test('差 = 各位置盘点数 − 结余，盘多为正；空着的按 0；没盘的显示期内已保存盘点的差', () => {
  const row = (strs, extra) => {
    const it = Object.assign({ theoretical_qty: 20, adjust_qty: 0 }, extra)
    it.cells = strs.map(str => ({ str }))
    const r = helper.countRow(it)
    return [r.actualNum, r.diffText]
  }
  assert.deepEqual(row(['', '', '']), [null, '0'])
  assert.deepEqual(row(['', '', ''], { adjust_qty: -2 }), [null, '-2'])
  assert.deepEqual(row(['12', '5', '']), [17, '-3'])
  assert.deepEqual(row(['12', '0', '9'], { adjust_qty: -2 }), [21, '1'])
  assert.deepEqual(row(['', '20', '']), [20, '0'])
  assert.deepEqual(row(['', '', ''], { theoretical_qty: null, adjust_qty: null }), [null, '--'])
  assert.deepEqual(row(['', '4', ''], { theoretical_qty: null }), [4, '--'])
  const cells = it => helper.placeCells(it, [{ id: 1 }, { id: 2 }]).map(c => [c.now, c.str])
  assert.deepEqual(cells({ opening_place_qtys: [2, 3], place_qtys: [15, 5] }), [['15', ''], ['5', '']])
  assert.deepEqual(cells({ place_qtys: null, saved_place_qtys: [3, 0] }), [['--', '3'], ['--', '0']])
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
    { dish_code: '1', dish_name: '可乐', tracked: true, opening_qty: 1, stock_in_qty: 8, sale_qty: 3, adjust_qty: 0, theoretical_qty: 6, opening_place_qtys: [1, 0, 0], place_qtys: [6, 0, 0] },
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
  assert.deepEqual(page.data.visibleItems.map(x => [x.dish_name, x.openingText, x.inText, x.saleText, x.diffText, ...x.cells.map(c => c.now), x.theoreticalText].join(' ')), ['可乐 1 8 3 0 6 0 0 6', '面 -- -- -- -- -- -- -- --'])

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
  assert.deepEqual([page.data.visibleItems[0].theoreticalText, page.data.visibleItems[0].diffText, page.data.summary.enteredCount, page.data.summary.balanceSumText], ['6', '-1', 2, '6'])
  await page.onSave()
  // 差不为 0 的先列出来，没有结余的不算；返回修改时不保存
  assert.deepEqual([page.data.diffConfirmVisible, saves.length, page.data.diffRows.map(r => [r.name, r.balanceText, r.actualText, r.diffText, r.diffNum].join())], [true, 0, ['可乐,6,5,-1,-1']])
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
    saveDraft: async () => ({ draft: null, items: [] }),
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
    saveDraft: async () => ({ draft: null, items: [] }),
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
    ['12-15 20:00', '盘点', '0', '18', '实盘 18，差 -2 · 苍杰', 0],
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

test('每个存放位置各排各的顺序：默认第一个位置，几套一起保存，列表按选的位置显示', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = [], store = {}
  let failOn = 0, places = [{ id: 1, name: '餐柜' }, { id: 2, name: '餐库' }]
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {}, getStorageSync: k => store[k], setStorageSync: (k, v) => { store[k] = v } }
  const item = (code, i, place_sorts) => ({ dish_code: code, dish_name: code, category_name: '饮料', sort_order: i, place_sorts })
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ places, items: [item('a', 1, { 1: 3 }), item('b', 2, { 1: 1 }), item('c', 3, { 1: 2 }), item('d', null, {})] }),
    saveSort: async p => {
      if (failOn && p.place_id === failOn) throw 500
      saves.push((p.place_id || 0) + ':' + p.items.map(i => i.dish_code).join(''))
    }
  } }
  const open = () => { try { return loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] } }
  const mock = require.cache[apiPath]
  let page = open()
  const list = () => page.data.visibleItems.map(i => i.dish_code).join('')
  const rows = () => page.data.sortRows.map(i => i.dish_code + (i.sort_order ? '' : '*')).join('')
  await page.loadSnapshot(false)
  assert.deepEqual([page.data.sortPlaceOn, page.data.sortPlace, list()], [true, 1, 'bcad']) // 默认第一个位置，没排过的新菜在最后
  page.onSelectListOrder(tap({ id: 2 }))
  assert.equal(list(), 'abcd') // 没排过，用后端的默认顺序
  page.onSelectListOrder(tap({ id: 1 }))

  await page.onOpenSort() // 从列表正在用的那一套开始
  assert.deepEqual([page.data.sortTarget, rows(), page.data.sortOwn], [1, 'bcad*', true])
  page.onStepMove(tap({ index: 0, dir: 1 }))
  page.onSelectSortPlace(tap({ id: 2 }))
  assert.deepEqual([rows(), page.data.sortOwn], ['abcd*', false])
  page.onSortNumInput(Object.assign(tap({ key: 'c__' }), { detail: { value: '1' } }))
  page.onSelectSortPlace(tap({ id: 1 }))
  assert.equal(rows(), 'cbad*') // 换回来，改过的还在
  page.onSelectSortPlace(tap({ id: 2 }))
  assert.equal(rows(), 'cabd*')
  failOn = 2
  await page.onSaveSort()
  assert.deepEqual([saves, page.data.sortVisible], [['1:cbad'], true])
  failOn = 0
  await page.onSaveSort() // 重试只存没存上的
  assert.deepEqual([saves, page.data.sortVisible, page.data.sortPlace, list()], [['1:cbad', '2:cabd'], false, 2, 'cabd'])
  page.onSelectListOrder(tap({ id: 1 }))
  assert.equal(list(), 'cbad')

  // 下次进来还是上次选的；位置删掉后换成第一个位置
  page.onSelectListOrder(tap({ id: 2 }))
  require.cache[apiPath] = mock
  page = open()
  await page.loadSnapshot(false)
  assert.deepEqual([page.data.sortPlace, list()], [2, 'abcd'])
  places = [{ id: 1, name: '餐柜' }]
  await page.loadSnapshot(false)
  assert.deepEqual([page.data.sortPlace, list()], [1, 'bcad'])
})

test('填数量时把那行滚到键盘上方：不报高度的安卓机按屏幕估，换格不跳、收起后复原', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const scrolls = []
  let platform = 'android', bottom = 780
  global.getApp = () => ({ globalData: {} })
  global.wx = {
    showToast() {}, getDeviceInfo: () => ({ platform }), getWindowInfo: () => ({ windowHeight: 800 }), pageScrollTo: o => scrolls.push(o.scrollTop),
    createSelectorQuery: () => ({ select: () => ({ boundingClientRect() {} }), selectViewport: () => ({ scrollOffset() {} }), exec: cb => cb([{ bottom }, { scrollTop: 1000 }]) })
  }
  const page = loadPage('pages/restaurant/dish_stocktake/index.js', {})
  const setData = page.setData
  page.setData = function (data, done) { setData.call(this, data); if (done) done() }
  const ev = (row, height) => Object.assign(tap({ row }), { detail: { height } })
  const wait = ms => new Promise(r => setTimeout(r, ms))
  page.onQtyFocus(ev(20, 300))
  assert.deepEqual([page.data.kbHeight, scrolls], [300, [1292]]) // 780+12 滚到 500
  page.onQtyKeyboard(ev(20, 340)) // 键盘高度变了（多出一条工具栏）
  assert.deepEqual([page.data.kbHeight, scrolls.pop()], [340, 1332])
  // 换到上面露着的一行：不收、不滚
  page.onQtyBlur()
  bottom = 200
  page.onQtyFocus(ev(3, 0))
  await wait(250)
  assert.deepEqual([page.data.kbHeight, scrolls.length], [340, 1])
  page.onQtyBlur()
  await wait(250)
  assert.equal(page.data.kbHeight, 0)
  // 一直不报高度：安卓按 45% 估，开发者工具里没有键盘，不动
  bottom = 780
  page.onQtyFocus(ev(20, 0))
  await wait(450)
  assert.deepEqual([page.data.kbHeight, scrolls.pop()], [360, 1352])
  page.onQtyBlur()
  await wait(250)
  platform = 'devtools'
  page.onQtyFocus(ev(20, 0))
  await wait(450)
  assert.deepEqual([page.data.kbHeight, scrolls.length], [0, 1])
})

test('卖出和退菜隔着设总数、盘点时，退菜那行写明什么时候卖的', () => {
  const notes = (events, line, minDate) => helper.buildDailyHistory(events, minDate || '', [line]).map(r => (r.rows || []).map(x => [x.outText, x.retText, x.saleNote].join('/')).join())
  const ret = delta('2026-12-27 20:43:30', 0, 1, 0, 1)
  const line = orderLine('A', '2026-12-27 20:42:37', 1, '2026-12-27 20:45:23')
  // 设总数之前卖的，没算出库
  assert.deepEqual(notes([ret, opSet('2026-12-27 20:43:30', 0, 0), opSet('2026-12-27 20:43:18', 0, null)], line), ['0/1/20:42 卖出，在设总数之前，未计出库', '', '', '1/0/'])
  // 本来就在跟踪：出库在前面那段算过了
  assert.deepEqual(notes([ret, opSet('2026-12-27 20:43:30', 0, 4), delta('2026-12-27 20:40:00', 1, 0, 5, 4)], line), ['0/1/20:42 卖出，出库记在前面那段', '', '1/0/'])
  // 同一段里卖了又退，不写
  assert.deepEqual(notes([delta('2026-12-27 20:40:00', 1, 1, 5, 5)], line), ['1/1/'])
  // 前一天卖的；查询范围以外的不知道当时算没算，不写
  const old = orderLine('A', '2026-12-26 21:00:00', 1, '2026-12-27 20:45:23')
  assert.match(notes([ret, opSet('2026-12-27 20:43:30', 0, null)], old)[0], /\/12-26 21:00 卖出，在设总数之前，未计出库$/)
  assert.equal(notes([ret, opSet('2026-12-27 20:43:30', 0, null)], old, '2026-12-27')[0], '0/1/')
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

test('历史盘点分成有异常、没异常两类，默认看有异常', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getHistory: async () => [{ id: 8, categories: 'all', diff_items: 5 }, { id: 7, categories: '饮料', diff_items: 0 }, { id: 6, categories: '酒水', diff_items: 1 }]
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  const shown = () => page.data.historyList.filter(h => h.group === page.data.historyTab).map(h => h.id)
  await page.onOpenHistory()
  assert.deepEqual(page.data.historyTabs.map(t => t.label + t.count), ['有异常2', '没异常1'])
  assert.deepEqual(shown(), [8, 6])
  page.onHistoryTab(tap({ val: 'ok' }))
  assert.deepEqual(shown(), [7])
  page.onCloseHistory()
  await page.onOpenHistory()
  assert.deepEqual(shown(), [8, 6])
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

test('填一格就能点「确认」（有差、卖过、没结余都行），空格变 0，随盘点保存', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const saves = []
  global.getApp = () => ({ globalData: {} })
  const toasts = []
  global.wx = { showToast: o => toasts.push(o.title) }
  const item = (code, sale, theo) => ({ dish_code: code, dish_name: code, tracked: true, sale_qty: sale, theoretical_qty: theo, adjust_qty: 0, place_qtys: theo === null || code === 'd' ? null : [theo - 4, 4] })
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async () => ({ places: [{ id: 1, name: '餐柜' }, { id: 2, name: '餐库' }], items: [item('a', 0, 11), item('b', 2, 11), item('c', null, null), item('d', 0, 4)] }),
    saveStocktake: async p => { saves.push(p.lines) }
  } }
  let page
  try { page = loadPage('pages/restaurant/dish_stocktake/index.js', {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
  await page.loadSnapshot(false)
  const row = n => { const x = page.data.visibleItems[n]; return [x.cells.map(c => c.str).join(), x.diffText, x.confirmOff, x.confirmed] }
  const toggle = key => page.onToggleConfirm(tap({ key }))
  const fill = (key, place, value) => page.onActualInput(Object.assign(tap({ key, place }), { detail: { value } }))
  // 一格没填点不了，不会自动填上
  toggle('a__')
  assert.deepEqual([row(0), toasts.pop(), page.data.summary.enteredCount], [[',', '0', true, false], '请先填盘点数量，至少填一格', 0])
  // 和结余对不上也能确认：空着的格变成 0，差照样显示；取消后恢复成空的
  fill('a__', 0, '10')
  assert.deepEqual(row(0), ['10,', '-1', false, false])
  toggle('a__')
  assert.deepEqual(row(0), ['10,0', '-1', false, true])
  toggle('a__')
  assert.deepEqual(row(0), ['10,', '-1', false, false])
  toggle('a__')
  // 卖过的、没有结余的、没盘点过的都一样
  fill('b__', 1, '11')
  toggle('b__')
  assert.deepEqual(row(1), ['0,11', '0', false, true])
  fill('c__', 0, '2')
  toggle('c__')
  assert.deepEqual(row(2), ['2,0', '--', false, true])
  toggle('d__')
  assert.deepEqual(row(3), [',', '0', true, false])
  fill('d__', 0, '0') // 填 0 也算填了
  toggle('d__')
  assert.deepEqual(row(3), ['0,0', '-4', false, true])
  // 保存前照样列出有差的
  await page.onSave()
  assert.deepEqual([page.data.diffRows.map(r => r.name + r.diffText), saves.length], [['a-1', 'd-4'], 0])
  await page.onConfirmDiffSave()
  assert.deepEqual(saves.map(lines => lines.map(l => [l.dish_code, l.actual_qty, l.places.map(p => p.qty).join()])), [[['a', 10, '10,0'], ['b', 11, '0,11'], ['c', 2, '2,0'], ['d', 0, '0,0']]])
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
  assert.deepEqual([page.data.visibleItems[0].cells.map(c => c.str), page.data.visibleItems[0].diffText], [['3', '1', ''], '-5'])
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
    ['2026-12-25 21:49', '小王', '餐柜,餐库', ['鹅 14/6 0/7 14/13 -1', '施泰克 --/-- --/-- 1.1/1.4 0.3']],
    ['2026-12-24 22:00', '店员', '冰箱', ['可乐 --/5 3/5 2']]
  ])
  fail = true
  await page.onOpenDiffList()
  assert.deepEqual([page.data.diffListFailed, page.data.diffListLoading, page.data.diffGroups.length], [true, false, 0])
  page.onCloseDiffList()
  assert.deepEqual([page.data.diffListVisible, page.data.historyVisible], [false, true])
})

test('盘点异常列表的差带正负，页面据此正绿负红', () => {
  const rows = helper.groupStocktakeDiffs([{ id: 1, stocktake_id: 1, dish_name: '可乐', theoretical_qty: 6, actual_qty: 5 }, { id: 2, stocktake_id: 1, dish_name: '雪碧', theoretical_qty: 3, actual_qty: 5 }])[0].rows
  assert.deepEqual(rows.map(r => [r.diffNum, r.diffText]), [[-1, '-1'], [2, '2']])
})

test('盘点草稿存服务器：自动恢复、各商品记自己的盘点时间、保存后清掉', async () => {
  const { loadPage, tap } = require('./reception_harness.js')
  const apiPath = require.resolve('../pages/restaurant/dish_stocktake/api.js')
  const today = helper.currentBizDate()
  const cats = { a: '饮料', b: '饮料', c: '酒水' }
  const saves = [], drafts = {}, posts = [], queries = [], toasts = []
  let now = '12:05:00', sheet = null, offline = false, hold = null
  const stock = (code, time) => (code === 'a' && time >= '12:30:00' ? 4 : 5) // a 在 12:30 卖了 1
  const rowOf = (code, id) => {
    const line = id && sheet && sheet.lines.find(l => l.dish_code === code)
    const dr = drafts[id] && drafts[id].items.find(x => x.dish_code === code)
    const time = line ? line.count_time.slice(11) : dr ? dr.count_time : ''
    const n = stock(code, time || now)
    return { dish_code: code, dish_name: code, dish_tag: '', category_name: cats[code], tracked: true, sale_qty: 5 - n, theoretical_qty: n, adjust_qty: 0, place_qtys: [n, 0],
      saved_place_qtys: line ? line.places.map(p => p.qty) : null, count_time: time ? `${today} ${time}` : null }
  }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { staff: { id: 1, title_level: 200 } } })
  global.wx = { showToast: o => toasts.push(o.title), showModal: o => o.success({ confirm: true }) }
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: {
    getSnapshot: async q => {
      queries.push([q.categories, q.stocktakeId || '', q.draft || '', q.openDraft || ''].join())
      let id = q.stocktakeId || 0
      let categories = q.categories
      const last = q.openDraft && Object.keys(drafts).pop()
      if (last) { id = Number(last); categories = drafts[last].categories }
      return { places: [{ id: 1, name: '餐柜' }, { id: 2, name: '餐库' }], as_of_time: id ? sheet.as_of_time : `${today} ${now}`, selected_stocktake: id ? { id, remark: sheet.remark } : null, draft: drafts[id] || null,
        items: Object.keys(cats).filter(k => categories === '全部' || cats[k] === categories).map(k => rowOf(k, id)) }
    },
    saveDraft: async p => {
      posts.push(p)
      if (hold) await hold
      if (offline) throw new Error('offline')
      const id = p.stocktake_id
      const d = drafts[id] || (drafts[id] = { items: [], remark: null, as_of_time: `${today} ${now}` })
      if (p.clear) { delete drafts[id]; return { draft: null, items: [] } }
      d.categories = p.categories
      if (p.remark !== null) d.remark = p.remark
      p.items.forEach(x => {
        const before = d.items.find(y => y.dish_code === x.dish_code)
        d.items = d.items.filter(y => y !== before)
        if (!x.remove) d.items.push(Object.assign({}, x, { count_time: x.age_seconds === undefined && before ? before.count_time : now }))
      })
      const codes = d.items.map(x => x.dish_code).concat(p.items.map(x => x.dish_code))
      if (!d.items.length && d.remark === null) delete drafts[id]
      return { draft: drafts[id] || null, items: [...new Set(codes)].map(k => rowOf(k, id)) }
    },
    saveStocktake: async p => {
      saves.push(p)
      sheet = Object.assign({}, p, { lines: ((sheet && sheet.lines) || []).concat(p.lines) })
      const d = drafts[p.draft_stocktake_id]
      delete drafts[p.draft_stocktake_id]
      const rest = d.items.filter(x => !p.lines.some(l => l.dish_code === x.dish_code))
      if (rest.length) drafts[7] = Object.assign(d, { items: rest, remark: null })
      return { id: 7 }
    }
  } }
  const pages = []
  const open = async () => {
    const page = loadPage('pages/restaurant/dish_stocktake/index.js', {})
    pages.push(page)
    page.onLoad()
    await page.onShow()
    return page
  }
  const fill = (page, key, place, value) => page.onActualInput(Object.assign(tap({ key: key + '__', place }), { detail: { value } }))
  const toggle = (page, key) => page.onToggleConfirm(tap({ key: key + '__' }))
  const rows = page => page.data.allItems.map(x => `${x.dish_code}:${x.cells.map(c => c.str).join('+')}${x.confirmed ? '✓' : ''}/${x.theoreticalText}${x.countText && '@' + x.countText}`).join(' ')
  try {
    let page = await open()
    assert.deepEqual([queries.pop(), page.data.draftText], ['饮料,,true,true', ''])
    fill(page, 'a', 0, '3')
    fill(page, 'a', 1, '2')
    toggle(page, 'a')
    page.onRemarkInput({ detail: { value: '早班' } })
    assert.equal(page.data.draftText, '饮料 1 项')
    page.onHide() // 来电话：不等停手，马上存
    await page._flushing
    assert.deepEqual([posts.length, posts[0].remark, posts[0].items[0].qtys, posts[0].items[0].age_seconds < 5], [1, '早班', [{ place_id: 1, qty: 3 }, { place_id: 2, qty: 2 }], true])

    // 12:30 卖了 1，13:00 重新进来：a 停在 12:05、仍对得上；接着盘 b
    now = '13:00:00'
    page = await open()
    assert.deepEqual([rows(page), page.data.remark, page.data.draftText], ['a:3+2✓/5@12:05 盘 b:+/5', '早班', '饮料 1 项'])
    toggle(page, 'a') // 取消「确认」不算重新盘
    fill(page, 'b', 0, '5')
    toggle(page, 'b')
    await page._flushDraft()
    assert.equal(rows(page), 'a:3+2/5@12:05 盘 b:5+0✓/5@13:00 盘')
    assert.equal(posts[posts.length - 1].items.find(x => x.dish_code === 'a').age_seconds, undefined)
    // 重新数 a：时间变成现在，结余也按现在的
    fill(page, 'a', 0, '2')
    await page._flushDraft()
    assert.equal(rows(page), 'a:2+2/4@13:00 盘 b:5+0✓/5@13:00 盘')
    assert.deepEqual(page.data.allItems[0].cells.map(c => c.now), ['4', '0']) // 位置上方的数跟着结余变

    // 确认时补的 0 进草稿，但不算重新盘，时间不变；取消后恢复成空的
    now = '13:20:00'
    toggle(page, 'b')
    await page._flushDraft()
    assert.match(rows(page), /b:5\+\/5@13:00 盘$/)
    toggle(page, 'b')
    await page._flushDraft()
    assert.match(rows(page), /b:5\+0✓\/5@13:00 盘$/)
    assert.deepEqual(posts[posts.length - 1].items.map(x => [x.qtys, x.before, x.confirmed, x.age_seconds]), [[[{ place_id: 1, qty: 5 }, { place_id: 2, qty: 0 }], [{ place_id: 1, qty: 5 }], true, undefined]])
    now = '13:00:00'

    // 没网：提示没存上，填的还在，也不能保存；有网后一起补上
    offline = true
    page.setData({ categories: '酒水' })
    await page.loadSnapshot(false)
    fill(page, 'c', 0, '4')
    await page._flushDraft()
    assert.deepEqual([page.data.draftFailed, rows(page)], [true, 'c:4+/5'])
    await page.onSave()
    assert.deepEqual([saves.length, toasts.pop()], [0, '网络异常，请重试'])
    page.setData({ categories: '饮料' })
    await page.loadSnapshot(false)
    offline = false
    await page.onRetryDraft()
    await page._flushing
    assert.deepEqual([page.data.draftFailed, page.data.draftText], [false, '饮料 2 项、酒水 1 项'])

    // 存草稿的途中又填了同一行，不会被旧的返回冲掉
    let release
    hold = new Promise(r => { release = r })
    fill(page, 'b', 1, '1') // 已确认的行页面上填不了，这里只看数据
    const sending = page._flushDraft()
    fill(page, 'b', 1, '')
    hold = null
    release()
    await sending
    assert.match(rows(page), /b:5\+\//)

    // 保存只存当前分类，各带自己的盘点时间；酒水的草稿接着记在这张单下
    await page.onSave()
    assert.deepEqual([saves.length, saves[0].as_of_time, saves[0].remark, saves[0].draft_stocktake_id, saves[0].lines.map(l => l.dish_code + l.count_time.slice(11))],
      [1, `${today} 12:05:00`, '早班', 0, ['a13:00:00', 'b13:00:00']])
    assert.deepEqual([page.data.selectedStocktakeId, page.data.draftText, rows(page)], [7, '酒水 1 项', 'a:2+2/4@13:00 盘 b:5+0✓/5@13:00 盘'])
    await page.onSave()
    assert.deepEqual([saves.length, toasts.pop()], [1, '没有改动，不用重复保存'])
    page = await open()
    assert.deepEqual([page.data.selectedStocktakeId, page.data.draftText], [7, '酒水 1 项'])
    page.onClearDraft()
    await new Promise(r => setTimeout(r, 5))
    assert.deepEqual([page.data.draftText, Object.keys(drafts)], ['', []])
  } finally {
    pages.forEach(p => clearTimeout(p._draftTimer))
    if (old) require.cache[apiPath] = old
    else delete require.cache[apiPath]
  }
})
