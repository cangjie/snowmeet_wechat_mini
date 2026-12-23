function formatQty(v) {
  if (v === null || v === undefined || v === '') return '--'
  const n = Number(v)
  if (!Number.isFinite(n)) return '--'
  return String(Number(n.toFixed(3)))
}

function calcDiff(actualStr, theoreticalQty) {
  const raw = actualStr === null || actualStr === undefined ? '' : String(actualStr).trim()
  if (raw === '') return { actualNum: null, diffNum: null, diffText: '未盘', diffClass: 'diff-empty' }
  const actualNum = Number(raw)
  if (!Number.isFinite(actualNum)) return { actualNum: null, diffNum: null, diffText: '格式错', diffClass: 'diff-loss' }
  if (theoreticalQty === null || theoreticalQty === undefined) {
    return { actualNum, diffNum: null, diffText: '无理论', diffClass: 'diff-empty' }
  }
  const diffNum = Number((actualNum - Number(theoreticalQty)).toFixed(3))
  if (diffNum > 0) return { actualNum, diffNum, diffText: '+' + formatQty(diffNum), diffClass: 'diff-gain' }
  if (diffNum < 0) return { actualNum, diffNum, diffText: formatQty(diffNum), diffClass: 'diff-loss' }
  return { actualNum, diffNum: 0, diffText: '0', diffClass: 'diff-zero' }
}

function filterItems(items, opts = {}) {
  const kw = String(opts.keyword || '').trim().toLowerCase()
  const onlyTracked = !!opts.onlyTracked
  const onlyDiff = !!opts.onlyDiff
  return (items || []).filter(item => {
    if (onlyTracked && !item.tracked) return false
    if (onlyDiff && (item.diffNum === null || item.diffNum === undefined || item.diffNum === 0)) return false
    if (kw) {
      const name = String(item.dish_name || '').toLowerCase()
      const code = String(item.dish_code || '').toLowerCase()
      if (!name.includes(kw) && !code.includes(kw)) return false
    }
    return true
  })
}

function summarizeItems(items) {
  let totalCount = 0
  let trackedCount = 0
  let theoreticalSum = 0
  let enteredCount = 0
  let diffCount = 0
  for (const it of items || []) {
    totalCount++
    if (it.tracked && it.theoretical_qty !== null && it.theoretical_qty !== undefined) {
      trackedCount++
      theoreticalSum += Number(it.theoretical_qty)
    }
    if (it.actualNum !== null && it.actualNum !== undefined) {
      enteredCount++
      if (it.diffNum !== null && it.diffNum !== undefined && it.diffNum !== 0) diffCount++
    }
  }
  return {
    totalCount,
    trackedCount,
    theoreticalSumText: formatQty(theoreticalSum),
    enteredCount,
    diffCount
  }
}

function buildSavePayload({ date, asOfTime, categories, remark, items }) {
  const lines = []
  for (const it of items || []) {
    if (it.actualNum === null || it.actualNum === undefined) continue
    lines.push({
      dish_code: it.dish_code,
      dish_name: it.dish_name,
      dish_tag: it.dish_tag || '',
      category_name: it.category_name || '',
      unit_name: it.unit_name || '',
      anchor_time: it.anchor_time || null,
      anchor_qty: it.anchor_qty === undefined ? null : it.anchor_qty,
      deduct_qty: Number(it.deduct_qty || 0),
      return_qty: Number(it.return_qty || 0),
      theoretical_qty: it.theoretical_qty === undefined ? null : it.theoretical_qty,
      actual_qty: it.actualNum,
      note: (it.note || '').trim() || null
    })
  }
  return {
    stocktake_date: date,
    as_of_time: asOfTime,
    categories: categories || '饮料,酒水',
    remark: (remark || '').trim() || null,
    lines
  }
}

function shiftDate(dateStr, deltaDays) {
  const parts = String(dateStr || '').split('-').map(Number)
  if (parts.length !== 3 || parts.some(n => !Number.isFinite(n))) return dateStr
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2] + deltaDays))
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

// 营业日从早上 9 点算到次日 9 点（和美团沽清日报一致），半夜卖的算前一天
function bizDateOf(dateTime) {
  const s = String(dateTime || '')
  const date = s.slice(0, 10)
  return s.slice(11, 13) < '09' ? shiftDate(date, -1) : date
}

// 当天的设置总数、取消设置、盘点：逐条列出，说明库存为什么不是只按销售变化
function formatDayNote(ev, bizDate) {
  const t = String(ev.event_time || '')
  const time = t.slice(0, 10) === bizDate ? t.slice(11, 16) : t.slice(5, 16)
  const operator = ev.operator_name || ''
  const hasBefore = ev.stock_before !== null && ev.stock_before !== undefined
  if (ev.event_type === 'op_set') {
    return { badgeText: '设置总数', badgeClass: 'ev-badge-set', time, text: `${hasBefore ? `原 ${formatQty(ev.stock_before)}，` : ''}设为 ${formatQty(ev.set_qty)}`, subText: operator }
  }
  if (ev.event_type === 'op_cancel') {
    return { badgeText: '取消设置', badgeClass: 'ev-badge-cancel', time, text: `${hasBefore ? `原 ${formatQty(ev.stock_before)}，` : ''}不再跟踪`, subText: operator }
  }
  const diff = ev.diff_qty !== null && ev.diff_qty !== undefined
    ? (Number(ev.diff_qty) > 0 ? '+' : '') + formatQty(ev.diff_qty)
    : '--'
  return {
    badgeText: '小程序盘点',
    badgeClass: 'ev-badge-st',
    time,
    text: `实盘 ${formatQty(ev.actual_qty)}，理论 ${formatQty(ev.theoretical_qty)}，差异 ${diff}`,
    subText: [operator, ev.note ? `备注：${ev.note}` : ''].filter(Boolean).join(' · ')
  }
}

// 库存变化按营业日汇总，每天一条，最近的在前。events 是接口返回的明细（最近的在前）；minDate 之前的不要
function buildDailyHistory(events, minDate) {
  const days = []
  const byDate = {}
  for (const ev of (events || []).slice().reverse()) {
    if (!ev || !ev.event_time) continue
    const date = bizDateOf(ev.event_time)
    if (minDate && date < minDate) continue
    let day = byDate[date]
    if (!day) {
      day = byDate[date] = { date, deduct: 0, ret: 0, before: undefined, after: undefined, notes: [] }
      days.push(day)
    }
    if (ev.event_type === 'delta') {
      day.deduct += Number(ev.deduct_qty || 0)
      day.ret += Number(ev.return_qty || 0)
    } else {
      day.notes.push(formatDayNote(ev, date))
    }
    // 盘点只记录差异，不改理论库存
    if (ev.event_type !== 'stocktake') {
      if (day.before === undefined) day.before = ev.stock_before === undefined ? null : ev.stock_before
      day.after = ev.stock_after === undefined ? null : ev.stock_after
    }
  }
  return days.reverse().map(day => {
    const parts = []
    if (day.deduct > 0) parts.push(`扣减 ${formatQty(day.deduct)}`)
    if (day.ret > 0) parts.push(`退库 ${formatQty(day.ret)}`)
    let stockText = ''
    if (day.after === null) stockText = '未跟踪'
    else if (day.after !== undefined) stockText = day.before === null ? `理论 ${formatQty(day.after)}` : `${formatQty(day.before)} → ${formatQty(day.after)}`
    return { date: day.date, dateText: day.date.slice(5), changeText: parts.join('，') || '无销售', stockText, notes: day.notes }
  })
}

module.exports = { formatQty, calcDiff, filterItems, summarizeItems, buildSavePayload, shiftDate, buildDailyHistory }
