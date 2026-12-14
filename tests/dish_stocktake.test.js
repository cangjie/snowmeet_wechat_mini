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

test('formatHistoryEvent formats op_set, delta, stocktake and op_cancel', () => {
  const e1 = helper.formatHistoryEvent({ event_type: 'op_set', event_time: '2026-12-14 17:04:09', set_qty: 25, stock_before: 3, stock_after: 25, operator_name: '收银员' })
  assert.equal(e1.badgeText, '设置总数')
  assert.equal(e1.changeText, '设为 25')
  assert.equal(e1.stockChangeText, '原 3 → 理论 25')

  const e2 = helper.formatHistoryEvent({ event_type: 'delta', event_time: '2026-12-14 17:04:09', window_end: '2026-12-14 18:00:00', deduct_qty: 1, return_qty: 0, net_change: -1, stock_before: 25, stock_after: 24 })
  assert.equal(e2.badgeText, '销售扣减')
  assert.equal(e2.stockChangeText, '25 → 24')

  const e3 = helper.formatHistoryEvent({ event_type: 'stocktake', event_time: '2026-12-14 20:00:00', actual_qty: 22, theoretical_qty: 24, diff_qty: -2, operator_name: '苍杰' })
  assert.equal(e3.badgeText, '小程序盘点')
  assert.equal(e3.stockChangeText, '差异 -2')
})
