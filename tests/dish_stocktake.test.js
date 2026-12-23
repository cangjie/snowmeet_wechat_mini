const test = require('node:test')
const assert = require('node:assert/strict')
const helper = require('../utils/dish_stocktake.js')

test('formatQty strips trailing zeros and handles null', () => {
  assert.equal(helper.formatQty(null), '--')
  assert.equal(helper.formatQty(7.0), '7')
  assert.equal(helper.formatQty('7.500'), '7.5')
})

test('calcDiff computes gain, loss, zero and empty', () => {
  assert.deepEqual(helper.calcDiff('', 10), { actualNum: null, diffNum: null, diffText: '未盘', diffClass: 'diff-empty' })
  assert.deepEqual(helper.calcDiff('12', 10), { actualNum: 12, diffNum: 2, diffText: '+2', diffClass: 'diff-gain' })
  assert.deepEqual(helper.calcDiff('8.5', 10), { actualNum: 8.5, diffNum: -1.5, diffText: '-1.5', diffClass: 'diff-loss' })
  assert.deepEqual(helper.calcDiff('10', 10), { actualNum: 10, diffNum: 0, diffText: '0', diffClass: 'diff-zero' })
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
    theoreticalSumText: '30',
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
      { dish_code: '101', dish_name: '朝日听', theoretical_qty: 10, actualNum: 8, note: '少2听' },
      { dish_code: '102', dish_name: '可乐', theoretical_qty: 20, actualNum: null }
    ]
  })
  assert.equal(payload.lines.length, 1)
  assert.equal(payload.lines[0].actual_qty, 8)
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

test('营业日从 9 点到次日 9 点，半夜卖的算前一天；minDate 之前的不显示', () => {
  const events = [delta('2027-01-01 09:00:00', 1, 0, 3, 2), delta('2027-01-01 00:30:00', 1, 0, 4, 3), delta('2026-12-31 22:00:00', 1, 0, 5, 4), delta('2026-12-31 08:59:59', 1, 0, 6, 5)]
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

test('列表显示上一日扣减，没有退库时不写退库，旧后端不显示', () => {
  assert.equal(helper.prevDayText('2026-12-22', { prev_deduct_qty: 10, prev_return_qty: 0 }), '上一日（12-22）扣减 10')
  assert.equal(helper.prevDayText('2026-12-22', { prev_deduct_qty: 3, prev_return_qty: 1 }), '上一日（12-22）扣减 3，退库 1')
  assert.equal(helper.prevDayText('2026-12-22', { prev_deduct_qty: 0, prev_return_qty: 0 }), '上一日（12-22）扣减 0')
  assert.equal(helper.prevDayText(undefined, {}), '')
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
