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

function clockOf(dateTime, bizDate) {
  const t = String(dateTime)
  return t.slice(0, 10) === bizDate ? t.slice(11, 16) : `次日 ${t.slice(11, 16)}`
}

function stockChangeText(before, after) {
  if (after === undefined) return ''
  if (after === null) return '未跟踪'
  return before === null || before === undefined ? `理论 ${formatQty(after)}` : `${formatQty(before)} → ${formatQty(after)}`
}

function changeTextOf(deduct, ret) {
  const parts = []
  if (deduct > 0) parts.push(`扣减 ${formatQty(deduct)}`)
  if (ret > 0) parts.push(`退库 ${formatQty(ret)}`)
  return parts.join('，')
}

// 盘点只记录差异、不改理论库存，列在当天那条下面
function formatStocktakeNote(ev, bizDate) {
  const diff = ev.diff_qty !== null && ev.diff_qty !== undefined
    ? (Number(ev.diff_qty) > 0 ? '+' : '') + formatQty(ev.diff_qty)
    : '--'
  return {
    badgeText: '小程序盘点',
    badgeClass: 'ev-badge-st',
    time: clockOf(ev.event_time, bizDate),
    text: `实盘 ${formatQty(ev.actual_qty)}，理论 ${formatQty(ev.theoretical_qty)}，差异 ${diff}`,
    subText: [ev.operator_name || '', ev.note ? `备注：${ev.note}` : ''].filter(Boolean).join(' · ')
  }
}

// 列表上的「上一日」扣减；旧后端没有这个数据时不显示
function prevDayText(prevDate, item) {
  if (!prevDate || item.prev_deduct_qty === undefined || item.prev_deduct_qty === null) return ''
  const ret = Number(item.prev_return_qty || 0)
  return `上一日（${String(prevDate).slice(5)}）扣减 ${formatQty(item.prev_deduct_qty)}${ret > 0 ? `，退库 ${formatQty(ret)}` : ''}`
}

// 库存变化按营业日汇总，最近的在前。events 是接口返回的明细（最近的在前）；minDate 之前的不要。
// 设置总数、取消设置单独成条，并把当天分成前后几段，每段的扣减和订单分开算，库存数字才能前后接上。
// orderLines 是小程序订单关联的菜品明细，归到对应那段的 orders 里；没关联订单的写在 restText。
// unlinkedLines 是没关联小程序订单的美团单明细，只用来在 restText 里写明桌号；拿不到时只写份数
function buildDailyHistory(events, minDate, orderLines, unlinkedLines) {
  const days = {}
  const dayOf = date => days[date] || (days[date] = { date, ops: [], segs: {} })
  const segOf = (day, index) => day.segs[index] || (day.segs[index] = { deduct: 0, ret: 0, notes: [], lines: [], orders: [], loose: [] })

  for (const ev of (events || []).slice().reverse()) {
    if (!ev || !ev.event_time) continue
    const date = bizDateOf(ev.event_time)
    if (minDate && date < minDate) continue
    const day = dayOf(date)
    if (ev.event_type === 'op_set' || ev.event_type === 'op_cancel') {
      day.ops.push(ev)
      continue
    }
    const seg = segOf(day, day.ops.length)
    if (ev.event_type === 'stocktake') {
      seg.notes.push(formatStocktakeNote(ev, date))
      continue
    }
    seg.hasDelta = true
    seg.deduct += Number(ev.deduct_qty || 0)
    seg.ret += Number(ev.return_qty || 0)
    if (seg.before === undefined) seg.before = ev.stock_before === undefined ? null : ev.stock_before
    seg.after = ev.stock_after === undefined ? null : ev.stock_after
  }

  const place = (line, time, field) => {
    const day = time && days[bizDateOf(time)]
    if (day) segOf(day, day.ops.filter(op => op.event_time <= time).length).lines.push({ line, time, field, qty: Number(line.qty || 0) })
  }
  const unlinked = (unlinkedLines || []).map(line => Object.assign({}, line, { unlinked: true }))
  for (const line of (orderLines || []).concat(unlinked)) {
    place(line, line.item_time, 'deduct')
    place(line, line.return_time, 'ret')
  }
  Object.keys(days).forEach(date => {
    moveLateDeducts(days[date], segOf)
    Object.keys(days[date].segs).forEach(i => groupOrders(days[date].segs[i]))
  })

  const rows = []
  for (const day of Object.keys(days).sort().map(date => days[date])) {
    for (let i = 0; i <= day.ops.length; i++) {
      if (i > 0) rows.push(opRow(day, i))
      const seg = day.segs[i]
      if (seg && (seg.hasDelta || seg.orders.length || seg.loose.length || seg.notes.length)) rows.push(segRow(day, i))
    }
  }
  return rows.reverse()
}

const LATE_DEDUCT_SECONDS = 120

function secondsBetween(from, to) {
  return (Date.parse(to.replace(' ', 'T') + 'Z') - Date.parse(from.replace(' ', 'T') + 'Z')) / 1000
}

// 库存为 0 时常常是先点单、收银员马上改总数、美团随后才扣。这种点单在设总数前一点点，
// 如果前一段订单比扣减多、后一段正好缺这么多，就归到后一段
function moveLateDeducts(day, segOf) {
  const ordered = seg => seg.lines.reduce((total, l) => total + (l.field === 'deduct' ? l.qty : 0), 0)
  day.ops.forEach((op, i) => {
    const before = day.segs[i]
    if (!before || !day.segs[i + 1]) return
    const after = segOf(day, i + 1)
    for (const l of before.lines.slice().reverse()) {
      if (l.field !== 'deduct' || secondsBetween(l.time, op.event_time) > LATE_DEDUCT_SECONDS) continue
      if (ordered(before) - before.deduct < l.qty || after.deduct - ordered(after) < l.qty) continue
      before.lines.splice(before.lines.indexOf(l), 1)
      after.lines.unshift(l)
    }
  })
}

// 同一单分几次点的合成一条
function groupOrders(seg) {
  const byNo = {}
  for (const { line, time, field, qty } of seg.lines) {
    let order = byNo[line.meituan_order_no]
    if (!order) {
      order = byNo[line.meituan_order_no] = { key: line.meituan_order_no, id: Number(line.order_id) || 0, code: line.order_code || '', table: line.table_name || '', time, deduct: 0, ret: 0 }
      ;(line.unlinked ? seg.loose : seg.orders).push(order)
    }
    if (time < order.time) order.time = time
    order[field] += qty
  }
}

// 没关联小程序订单的部分：按桌写明；对不上桌的只写份数
function restTextOf(seg, rest) {
  const tables = {}
  for (const o of seg.loose) {
    const t = tables[o.table || '未知桌台'] || (tables[o.table || '未知桌台'] = { deduct: 0, ret: 0 })
    t.deduct += o.deduct
    t.ret += o.ret
  }
  const tableText = Object.keys(tables).map(name => `${name} ${changeTextOf(tables[name].deduct, tables[name].ret)}`).join('；')
  const restChange = changeTextOf(rest('deduct'), rest('ret'))
  return [
    tableText ? `${tableText}，没有关联的小程序订单` : '',
    restChange ? (tableText ? `另有${restChange}，没查到是哪桌` : `${restChange}，没有关联的小程序订单`) : ''
  ].filter(Boolean).join('。')
}

function opRow(day, i) {
  const op = day.ops[i - 1]
  const isSet = op.event_type === 'op_set'
  return {
    key: `${day.date}_op${i}`,
    isOp: true,
    badgeText: isSet ? '设置总数' : '取消设置',
    badgeClass: isSet ? 'ev-badge-set' : 'ev-badge-cancel',
    dateText: `${day.date.slice(5)} ${clockOf(op.event_time, day.date)}`,
    changeText: [isSet ? `设为 ${formatQty(op.set_qty)}` : '不再跟踪库存', op.operator_name || ''].filter(Boolean).join(' · '),
    stockText: stockChangeText(op.stock_before, op.stock_after === undefined ? null : op.stock_after),
    orders: [],
    notes: [],
    restText: ''
  }
}

function segRow(day, i) {
  const seg = day.segs[i]
  const sum = field => seg.orders.concat(seg.loose).reduce((total, o) => total + o[field], 0)
  const rest = field => Math.max(0, Number((seg[field] - sum(field)).toFixed(3)))
  // 当天设过总数时标明是哪一段
  let suffix = ''
  if (i > 0) suffix = ` ${clockOf(day.ops[i - 1].event_time, day.date)} 后`
  else if (day.ops.length) suffix = ` ${clockOf(day.ops[0].event_time, day.date)} 前`
  let changeText = changeTextOf(seg.deduct, seg.ret) || '无扣减'
  if (!seg.hasDelta && (seg.orders.length || seg.loose.length) && day.ops.length) {
    const tracked = i > 0 ? day.ops[i - 1].event_type === 'op_set' : day.ops[0].stock_before !== null && day.ops[0].stock_before !== undefined
    if (!tracked) changeText = `卖出 ${formatQty(sum('deduct') - sum('ret'))}，还没设总数，不计扣减`
  }
  return {
    key: `${day.date}_${i}`,
    isOp: false,
    dateText: day.date.slice(5) + suffix,
    changeText,
    stockText: stockChangeText(seg.before, seg.after),
    notes: seg.notes,
    orders: seg.orders.slice().sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)).map(o => ({
      key: o.key,
      id: o.id,
      code: o.code,
      table: o.table,
      timeText: clockOf(o.time, day.date),
      qtyText: [o.deduct > 0 ? `点 ${formatQty(o.deduct)}` : '', o.ret > 0 ? `退 ${formatQty(o.ret)}` : ''].filter(Boolean).join('，')
    })),
    restText: restTextOf(seg, rest)
  }
}

module.exports = { formatQty, calcDiff, filterItems, summarizeItems, buildSavePayload, shiftDate, buildDailyHistory, prevDayText }
