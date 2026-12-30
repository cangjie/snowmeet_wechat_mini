function formatQty(v) {
  if (v === null || v === undefined || v === '') return '--'
  const n = Number(v)
  if (!Number.isFinite(n)) return '--'
  return String(Number(n.toFixed(3)))
}

const known = v => v !== null && v !== undefined

// 每个存放位置一格，和后端返回的 places 一一对应：now 是现在在这里的数（合计等于结余），str 是盘点填的数
function placeCells(it, places) {
  return (places || []).map((p, i) => ({
    id: p.id,
    now: it.place_qtys ? formatQty(it.place_qtys[i]) : '--',
    str: it.saved_place_qtys ? formatQty(it.saved_place_qtys[i]) : ''
  }))
}

// 差 = 各位置盘点数之和 − 结余，盘多了是正数、盘少了是负数。填了任何一格就算盘了，空着的格按 0 算；
// 一格都没填时显示期内已保存盘点的差（adjust_qty）。没有结余的不算差
function countRow(it) {
  const entered = it.cells.some(c => c.str)
  const actualNum = entered ? Number(it.cells.reduce((sum, c) => sum + Number(c.str || 0), 0).toFixed(3)) : null
  const diffNum = !known(it.theoretical_qty) ? null
    : Number((entered ? actualNum - Number(it.theoretical_qty) : Number(it.adjust_qty || 0)).toFixed(3))
  // 至少填一格才能点「确认」，和结余对不对得上、有没有卖过都可以
  return { actualNum, diffNum, diffText: formatQty(diffNum), confirmOff: !entered }
}

// 有简称显示简称，没有显示全称
const showNameOf = it => it.short_name || it.dish_name || ''
// 列表里商品名下面写的：可口可乐 300ml，没填的那一项不写。每件数量可能有几种，只在明细里写
const specShort = it => [it.product_name, it.bottle_ml ? it.bottle_ml + 'ml' : ''].filter(Boolean).join(' ')
const specText = it => [specShort(it), (it.pack_sizes || []).length ? `每件 ${it.pack_sizes.join('/')} 瓶` : ''].filter(Boolean).join(' · ')

// 商品设置：弹窗里填的内容和要保存的内容互相转换。packInput 是输入框里还没点「添加」的
const settingsForm = it => ({ shortName: it.short_name || '', productName: it.product_name || '', ml: String(it.bottle_ml || ''), packs: (it.pack_sizes || []).slice(), packInput: '' })
function addPack(form) {
  if (!form.packInput) return { problem: '', form }
  const n = Number(form.packInput)
  const problem = !n ? '每件数量不能填 0' : form.packs.includes(n) ? `每件 ${n} 瓶已经有了` : ''
  return problem ? { problem, form } : { problem, form: Object.assign({}, form, { packs: form.packs.concat(n).sort((a, b) => a - b), packInput: '' }) }
}
const settingsOf = form => ({ short_name: form.shortName.trim(), product_name: form.productName.trim(), bottle_ml: Number(form.ml) || null, pack_sizes: form.packs })
const matchDish = (it, kw) => [it.dish_name, it.short_name, it.product_name, it.dish_code].some(s => String(s || '').toLowerCase().includes(kw))

function filterItems(items, opts = {}) {
  const kw = String(opts.keyword || '').trim().toLowerCase()
  const onlyTracked = !!opts.onlyTracked
  const onlyDiff = !!opts.onlyDiff
  return (items || []).filter(item => {
    if (onlyTracked && !item.tracked) return false
    if (onlyDiff && (item.diffNum === null || item.diffNum === undefined || item.diffNum === 0)) return false
    if (kw && !matchDish(item, kw)) return false
    return true
  })
}

function summarizeItems(items) {
  let totalCount = 0
  let trackedCount = 0
  let balanceSum = 0
  let enteredCount = 0
  let diffCount = 0
  for (const it of items || []) {
    totalCount++
    if (it.tracked) trackedCount++
    balanceSum += Number(it.theoretical_qty || 0)
    if (known(it.actualNum)) enteredCount++
    if (it.diffNum) diffCount++
  }
  return {
    totalCount,
    trackedCount,
    balanceSumText: formatQty(balanceSum),
    enteredCount,
    diffCount
  }
}

// 草稿里各分类填了几项：「饮料 5 项、酒水 3 项」；只改了备注时写「备注」
function draftText(items, hasRemark) {
  const counts = {}
  items.forEach(x => { const cat = x.category_name || '未分类'; counts[cat] = (counts[cat] || 0) + 1 })
  return Object.keys(counts).map(cat => `${cat} ${counts[cat]} 项`).join('、') || (hasRemark ? '备注' : '')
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
      // 各位置的理论值写盘点异常记录用
      places: (it.cells || []).map((c, i) => ({ place_id: c.id, qty: Number(c.str || 0), theoretical_qty: it.place_qtys ? it.place_qtys[i] : null })),
      note: (it.note || '').trim() || null,
      count_time: it.count_time || null
    })
  }
  return {
    stocktake_date: date,
    as_of_time: asOfTime,
    categories: categories || '饮料,酒水',
    remark: (remark || '').trim() || null,
    lines,
    // 打开的盘点单里盘过、现在清空了的
    cleared: (items || []).filter(it => it.saved_place_qtys && !known(it.actualNum)).map(it => ({ dish_code: it.dish_code, dish_tag: it.dish_tag || '' }))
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

// 营业日从早上 6 点算到次日 6 点（和后端 BizStartHour 一致），半夜卖的算前一天
function bizDateOf(dateTime) {
  const s = String(dateTime || '')
  const date = s.slice(0, 10)
  return s.slice(11, 13) < '06' ? shiftDate(date, -1) : date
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

// 旧后端的盘点不改结余（没有 stock_after），列在当天那条下面；新后端盘点后从实盘数接着算，单独成条
const isCount = ev => ev.event_type === 'stocktake' && ev.stock_after !== undefined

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

// 现在属于哪个营业日：早上 6 点前算前一天
function currentBizDate(now) {
  const d = new Date((now || new Date()).getTime() - 6 * 3600 * 1000)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// 旧后端没有按时间段统计时返回空
function periodText(start, end) {
  return start && end ? `${String(start).slice(5, 16)} ~ ${String(end).slice(5, 16)}` : ''
}

// 只留数字（自然数，0 也算），去掉前面多余的 0
function naturalNumber(value) {
  return String(value === null || value === undefined ? '' : value).replace(/\D/g, '').replace(/^0+(?=\d)/, '')
}

// 逐条算入库、出库、退库、结余：总数调高算入库、调低算出库，退菜单独算退库，和盘点表一致；没设总数时的扣减不算；
// 取消后再设总数，和取消前的库存比
function stockFlow() {
  let stock = 0
  let tracked = false
  return ev => {
    let inQty = 0
    let outQty = 0
    let retQty = 0
    if (ev.event_type === 'op_set') {
      const known = ev.stock_before !== null && ev.stock_before !== undefined
      const change = Number(ev.set_qty) - (known ? Number(ev.stock_before) : stock)
      inQty = Math.max(change, 0)
      outQty = Math.max(-change, 0)
      stock = Number(ev.set_qty)
      tracked = true
    } else if (ev.event_type === 'op_cancel') {
      if (ev.stock_before !== null && ev.stock_before !== undefined) stock = Number(ev.stock_before)
      tracked = false
    } else if (isCount(ev)) {
      stock = Number(ev.stock_after)
      tracked = true
    } else if (ev.event_type !== 'stocktake') {
      tracked = ev.stock_after !== null && ev.stock_after !== undefined
      if (tracked) {
        retQty = Number(ev.return_qty || 0)
        outQty = Number(ev.deduct_qty || 0)
        stock = Number(ev.stock_after)
      }
    }
    return { inQty, outQty, retQty, balance: tracked ? stock : null }
  }
}

// 没设总数时几列都显示「--」
function flowTexts(inQty, outQty, retQty, balance) {
  const tracked = balance !== null && balance !== undefined
  return {
    inText: tracked ? formatQty(inQty || 0) : '--',
    outText: tracked ? formatQty(outQty || 0) : '--',
    retText: tracked ? formatQty(retQty || 0) : '--',
    balanceText: formatQty(balance)
  }
}

// 库存变化按营业日汇总，最近的在前。events 是接口返回的明细（最近的在前）；minDate 之前的不要。
// 设置总数、取消设置单独成条，并把当天分成前后几段，每段的扣减和订单分开算，库存数字才能前后接上。
// orderLines 是小程序订单关联的菜品明细，归到对应那段的 orders 里；没关联订单的写在 restText。
// unlinkedLines 是没关联小程序订单的美团单明细，只用来在 restText 里写明桌号；拿不到时只写份数
function buildDailyHistory(events, minDate, orderLines, unlinkedLines) {
  const days = {}
  const dayOf = date => days[date] || (days[date] = { date, ops: [], segs: {} })
  const segOf = (day, index) => day.segs[index] || (day.segs[index] = { deduct: 0, ret: 0, notes: [], lines: [], orders: [], loose: [] })

  const flowOf = stockFlow()
  for (const ev of (events || []).slice().reverse()) {
    if (!ev || !ev.event_time) continue
    const flow = flowOf(ev)
    const date = bizDateOf(ev.event_time)
    if (minDate && date < minDate) continue
    const day = dayOf(date)
    if (ev.event_type === 'op_set' || ev.event_type === 'op_cancel' || isCount(ev)) {
      day.ops.push(Object.assign({}, ev, flow))
      continue
    }
    const seg = segOf(day, day.ops.length)
    if (ev.event_type === 'stocktake') {
      seg.notes.push(formatStocktakeNote(ev, date))
      if (seg.balance === undefined) seg.balance = flow.balance
      continue
    }
    seg.hasDelta = true
    seg.deduct += Number(ev.deduct_qty || 0)
    seg.ret += Number(ev.return_qty || 0)
    seg.inQty = (seg.inQty || 0) + flow.inQty
    seg.outQty = (seg.outQty || 0) + flow.outQty
    seg.retQty = (seg.retQty || 0) + flow.retQty
    seg.balance = flow.balance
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
  })
  noteEarlierSales(days, minDate)
  Object.keys(days).forEach(date => {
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

// 这一段有没有在跟踪库存；没有扣减记录时看前面那次（或后面那次）设总数
function segTracked(day, i) {
  const seg = day.segs[i]
  if (seg && seg.balance !== undefined) return known(seg.balance)
  if (!day.ops.length) return false
  return i > 0 ? day.ops[i - 1].event_type !== 'op_cancel' : known(day.ops[0].stock_before)
}

// 卖出和退菜不在同一段时，退菜那行只有退库没有出库，写明是什么时候卖的、出库算没算
function noteEarlierSales(days, minDate) {
  const entries = []
  Object.keys(days).forEach(date => Object.keys(days[date].segs).forEach(i => {
    days[date].segs[i].lines.forEach(l => entries.push({ l, date, i: Number(i) }))
  }))
  const sales = new Map(entries.filter(e => e.l.field === 'deduct').map(e => [e.l.line, e]))
  for (const { l, date, i } of entries) {
    const time = l.line.item_time
    if (l.field !== 'ret' || !time || (minDate && bizDateOf(time) < minDate)) continue
    const sale = sales.get(l.line)
    if (sale && sale.date === date && sale.i === i) continue
    const counted = sale && segTracked(days[sale.date], sale.i)
    l.note = `${bizDateOf(time) === date ? clockOf(time, date) : time.slice(5, 16)} 卖出，${counted ? '出库记在前面那段' : '在设总数之前，未计出库'}`
  }
}

// 同一单分几次点的合成一条
function groupOrders(seg) {
  const byNo = {}
  for (const { line, time, field, qty, note } of seg.lines) {
    let order = byNo[line.meituan_order_no]
    if (!order) {
      order = byNo[line.meituan_order_no] = { key: line.meituan_order_no, id: Number(line.order_id) || 0, code: line.order_code || '', table: line.table_name || '', time, deduct: 0, ret: 0, saleNotes: [] }
      ;(line.unlinked ? seg.loose : seg.orders).push(order)
    }
    if (time < order.time) order.time = time
    order[field] += qty
    if (note && !order.saleNotes.includes(note)) order.saleNotes.push(note)
  }
}

// 没关联小程序订单的点单按桌合计
function looseTables(seg) {
  const tables = {}
  for (const o of seg.loose) {
    const t = tables[o.table || '未知桌台'] || (tables[o.table || '未知桌台'] = { deduct: 0, ret: 0 })
    t.deduct += o.deduct
    t.ret += o.ret
  }
  return tables
}

// 展开后逐单一行，按时间排，没关联小程序订单的也在内，查不到是哪单的合成最后一行「其余」。
// 结余从这一段开头的库存逐单往下算，最后一行等于这一段的结余；订单加起来比美团扣减还多、对不上时不写
function detailRowsOf(seg, rest, balance, date) {
  const rows = seg.orders.concat(seg.loose).sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0)).map(o => ({
    key: o.key,
    id: o.id,
    name: `${clockOf(o.time, date)} ${o.table || (o.id ? '' : '未知桌台')}`.trim(),
    code: o.code,
    sub: o.code ? '' : '没有关联的小程序订单',
    saleNote: o.saleNotes.join('；'),
    deduct: o.deduct,
    ret: o.ret
  }))
  const sum = field => rows.reduce((total, r) => total + r[field], 0)
  const matched = sum('deduct') <= (seg.deduct || 0) && sum('ret') <= (seg.ret || 0)
  if (rest('deduct') > 0 || rest('ret') > 0) {
    rows.push({ key: 'rest', id: 0, name: '其余', code: '', sub: seg.loose.length ? '没查到是哪桌' : '没有关联的小程序订单', deduct: rest('deduct'), ret: rest('ret') })
  }
  const known = matched && balance !== null && balance !== undefined
  let stock = known ? Number(balance) + seg.deduct - seg.ret : null
  return rows.map(r => {
    if (known) stock += r.ret - r.deduct
    return Object.assign(r, { outText: formatQty(r.deduct), retText: formatQty(r.ret), balanceText: formatQty(stock) })
  })
}

// 没有小程序订单可展开时，用一句话写明：按桌写；对不上桌的只写份数
function restTextOf(seg, rest) {
  const tables = looseTables(seg)
  const tableText = Object.keys(tables).map(name => `${name} ${changeTextOf(tables[name].deduct, tables[name].ret)}`).join('；')
  const restChange = changeTextOf(rest('deduct'), rest('ret'))
  return [
    tableText ? `${tableText}，没有关联的小程序订单` : '',
    restChange ? (tableText ? `另有${restChange}，没查到是哪桌` : `${restChange}，没有关联的小程序订单`) : ''
  ].filter(Boolean).join('。')
}

function countOpRow(day, i, op) {
  const note = formatStocktakeNote(op, day.date)
  const diff = known(op.diff_qty) ? `，差 ${formatQty(op.diff_qty)}` : ''
  const text = `实盘 ${formatQty(op.actual_qty)}${diff}`
  return Object.assign(flowTexts(0, 0, 0, op.balance), {
    subText: [text, note.subText].filter(Boolean).join(' · '),
    key: `${day.date}_op${i}`,
    isOp: true,
    badgeText: '盘点',
    badgeClass: note.badgeClass,
    dateText: `${day.date.slice(5)} ${note.time}`,
    changeText: text,
    stockText: stockChangeText(op.stock_before, op.stock_after),
    orders: [],
    notes: [],
    restText: ''
  })
}

function opRow(day, i) {
  const op = day.ops[i - 1]
  if (isCount(op)) return countOpRow(day, i, op)
  const isSet = op.event_type === 'op_set'
  return Object.assign(flowTexts(op.inQty, op.outQty, op.retQty, op.balance), {
    subText: [isSet ? '' : '不再跟踪库存', op.operator_name || ''].filter(Boolean).join(' · '),
    key: `${day.date}_op${i}`,
    isOp: true,
    setTime: isSet ? op.event_time : '', // 设到期日时用来对上是哪次设总数
    badgeText: isSet ? '设置总数' : '取消设置',
    badgeClass: isSet ? 'ev-badge-set' : 'ev-badge-cancel',
    dateText: `${day.date.slice(5)} ${clockOf(op.event_time, day.date)}`,
    changeText: [isSet ? `设为 ${formatQty(op.set_qty)}` : '不再跟踪库存', op.operator_name || ''].filter(Boolean).join(' · '),
    stockText: stockChangeText(op.stock_before, op.stock_after === undefined ? null : op.stock_after),
    orders: [],
    notes: [],
    restText: ''
  })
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
  let subText = ''
  if (!seg.hasDelta && (seg.orders.length || seg.loose.length) && day.ops.length) {
    const tracked = i > 0 ? day.ops[i - 1].event_type !== 'op_cancel' : day.ops[0].stock_before !== null && day.ops[0].stock_before !== undefined
    if (!tracked) changeText = subText = `卖出 ${formatQty(sum('deduct') - sum('ret'))}，还没设总数，不计扣减`
  }
  // 这一段没有扣减记录时，结余取前面那次设总数之后（或后面那次设总数之前）的库存
  let balance = seg.balance
  if (balance === undefined && day.ops.length) balance = i > 0 ? day.ops[i - 1].stock_after : day.ops[0].stock_before
  return Object.assign(flowTexts(seg.inQty, seg.outQty, seg.retQty, balance), {
    subText,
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
    rows: detailRowsOf(seg, rest, balance, day.date),
    restText: restTextOf(seg, rest)
  })
}

// 排序弹层：按分类取出各行；num 是店员填的新序号，没填时显示当前第几位；hit 是符不符合搜索，不符合的只是不显示，仍占位置
function sortRowsOf(items, category, nums, keyword) {
  const kw = String(keyword || '').trim().toLowerCase()
  return (items || [])
    .filter(it => !category || category === '全部' || it.category_name === category)
    .map(it => Object.assign({}, it, {
      num: (nums && nums[it.key]) || '',
      hit: !kw || matchDish(it, kw)
    }))
}

// 按某个存放位置自己的顺序排；这个位置没排过时原样返回（后端的默认顺序），新菜排在最后
function orderByPlace(items, placeId) {
  const at = it => (it.place_sorts || {})[placeId]
  if (!placeId || !(items || []).some(at)) return items || []
  return items.slice().sort((a, b) => (at(a) || 999999) - (at(b) || 999999))
}

// 只重排 rows 里的菜，它们仍占原来那些位置，别的分类不动
function mergeSortRows(items, rows) {
  const keys = new Set(rows.map(r => r.key))
  const byKey = {}
  items.forEach(it => { byKey[it.key] = it })
  let i = 0
  return items.map(it => (keys.has(it.key) ? byKey[rows[i++].key] : it))
}

// 填了序号的菜放到那一位，没填的按原顺序补空位；序号相同的挨着放，超过总数的放最后
function sortByNumbers(rows) {
  const numbered = rows.filter(r => Number(r.num) > 0).sort((a, b) => Number(a.num) - Number(b.num))
  const result = rows.filter(r => !(Number(r.num) > 0))
  let last = -1
  for (const r of numbered) {
    last = Math.min(Math.max(Number(r.num) - 1, last + 1), result.length)
    result.splice(last, 0, r)
  }
  return result
}

// 盘点异常按盘点单分组，一组一张表；仓位名用盘点当时的，同一张单里各商品仓位不全时留 --
function groupStocktakeDiffs(rows) {
  const groups = []
  for (const r of rows || []) {
    let g = groups.find(x => x.id === r.stocktake_id)
    if (!g) groups.push(g = { id: r.stocktake_id, timeText: String(r.as_of_time || '').slice(0, 16), staffName: r.staff_name || '店员', places: [], rows: [] })
    for (const p of r.places || []) if (!g.places.some(x => x.id === p.place_id)) g.places.push({ id: p.place_id, name: p.place_name })
    g.rows.push(r)
  }
  const pair = (id, x) => ({ id, theory: formatQty(x && x.theoretical_qty), actual: formatQty(x && x.actual_qty) })
  return groups.map(g => Object.assign(g, {
    rows: g.rows.map(r => ({
      id: r.id,
      name: showNameOf(r),
      spec: specShort(r),
      slots: g.places.map(p => pair(p.id, (r.places || []).find(x => x.place_id === p.id))).concat(pair('total', r)),
      diffNum: Number(r.actual_qty) - Number(r.theoretical_qty),
      diffText: formatQty(Number(r.actual_qty) - Number(r.theoretical_qty))
    }))
  }))
}

module.exports = { draftText, groupStocktakeDiffs, showNameOf, specText, specShort, settingsForm, addPack, settingsOf, formatQty, placeCells, countRow, filterItems, summarizeItems, buildSavePayload, shiftDate, buildDailyHistory, currentBizDate, periodText, naturalNumber, sortRowsOf, orderByPlace, mergeSortRows, sortByNumbers }
