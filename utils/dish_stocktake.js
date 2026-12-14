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

function formatHistoryEvent(ev) {
  if (!ev) return null
  const type = ev.event_type || ''
  const shortTime = String(ev.event_time || '').slice(5, 16)
  if (type === 'op_set') {
    const before = ev.stock_before !== null && ev.stock_before !== undefined ? `原 ${formatQty(ev.stock_before)} → ` : ''
    return {
      badgeText: '设置总数',
      badgeClass: 'ev-badge-set',
      timeLabel: shortTime,
      changeText: `设为 ${formatQty(ev.set_qty)}`,
      stockChangeText: `${before}理论 ${formatQty(ev.stock_after)}`,
      subText: ev.operator_name ? `操作人：${ev.operator_name}` : ''
    }
  }
  if (type === 'op_cancel') {
    return {
      badgeText: '取消设置',
      badgeClass: 'ev-badge-cancel',
      timeLabel: shortTime,
      changeText: ev.title || '取消-按总数设置',
      stockChangeText: ev.stock_before !== null && ev.stock_before !== undefined ? `原 ${formatQty(ev.stock_before)} → 未跟踪` : '未跟踪',
      subText: ev.operator_name ? `操作人：${ev.operator_name}` : ''
    }
  }
  if (type === 'stocktake') {
    const diff = ev.diff_qty !== null && ev.diff_qty !== undefined
      ? (Number(ev.diff_qty) > 0 ? '+' + formatQty(ev.diff_qty) : formatQty(ev.diff_qty))
      : '--'
    return {
      badgeText: '小程序盘点',
      badgeClass: 'ev-badge-st',
      timeLabel: shortTime,
      changeText: `实盘 ${formatQty(ev.actual_qty)}（理论 ${formatQty(ev.theoretical_qty)}）`,
      stockChangeText: `差异 ${diff}`,
      subText: [ev.operator_name ? `盘点人：${ev.operator_name}` : '', ev.note ? `备注：${ev.note}` : ''].filter(Boolean).join(' · ')
    }
  }
  const endShort = ev.window_end ? String(ev.window_end).slice(11, 16) : ''
  const parts = []
  if (Number(ev.deduct_qty || 0) > 0) parts.push(`扣减 ${formatQty(ev.deduct_qty)}`)
  if (Number(ev.return_qty || 0) > 0) parts.push(`退库 ${formatQty(ev.return_qty)}`)
  const beforeStr = ev.stock_before !== null && ev.stock_before !== undefined ? formatQty(ev.stock_before) : '--'
  const afterStr = ev.stock_after !== null && ev.stock_after !== undefined ? formatQty(ev.stock_after) : '--'
  return {
    badgeText: Number(ev.net_change || 0) >= 0 ? '退库' : '销售扣减',
    badgeClass: Number(ev.net_change || 0) >= 0 ? 'ev-badge-ret' : 'ev-badge-deduct',
    timeLabel: endShort ? `${shortTime} ~ ${endShort}` : shortTime,
    changeText: parts.join('，') || '无变化',
    stockChangeText: `${beforeStr} → ${afterStr}`,
    subText: ''
  }
}

module.exports = { formatQty, calcDiff, filterItems, summarizeItems, buildSavePayload, shiftDate, formatHistoryEvent }
