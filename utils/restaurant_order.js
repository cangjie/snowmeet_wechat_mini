const util = require('./util.js')
const REFUND_METHODS = ['微信支付', '支付宝', '现金', 'POS机刷卡', '京东收银']

// 列表上订单状态的配色（用户 2027-01-02 定）：还有钱没收的用实色，已经了结的用浅色；没列到的保持原来的蓝灰
const STATUS_TONES = { 待支付: 'unpaid', 待生成: 'no-code', 部分支付: 'partial', 支付成功: 'done', 已下单: 'free',
  挂账: 'account', 挂账未结: 'account', 挂账部分结: 'account', 挂账已结: 'account-done', 已招待: 'entertain',
  部分退款: 'refund', 全额退款: 'refund', 订单关闭: 'closed' }

function display(order) {
  const result = Object.assign({}, order)
  result.statusTone = STATUS_TONES[order.orderStatus] || 'other'
  const payments = (order.availablePayments || []).filter(p => p && p.status === '支付成功' && p.paid_date)
    .map(p => new Date(p.paid_date)).filter(d => !Number.isNaN(d.getTime()))
    .sort((a, b) => b.getTime() - a.getTime())
  let latest = payments[0]
  // 招待单和 0 元单没有付款记录，用结账时间
  if (!latest && Number(order.dealed) === 1 && (order.haveEntertain || Number(order.totalCharge) === 0)) {
    const checkoutTime = order.restaurantInfo && order.restaurantInfo.checkout_time
    const time = checkoutTime || order.create_date
    const date = time ? new Date(time) : null
    if (date && !Number.isNaN(date.getTime())) latest = date
  }
  const paid = Number(order.paidAmount) || 0
  const refunded = Number(order.refundAmount) || 0
  const surplus = order.surplusAmount == null ? paid - refunded : Number(order.surplusAmount)
  const isOnAccount = String(order.pay_option || '').trim() === '挂账'
    || !!order.isRestaurantOnAccount
    || !!(order.restaurantInfo && order.restaurantInfo.is_on_account)
    || (order.restaurantLines || []).some(line => line && !line.deleted && line.is_on_account)
  const confirmedLine = (order.restaurantLines || []).find(l => l && l.on_account_confirm_status === 'confirmed')
    || (order.restaurantInfo && order.restaurantInfo.on_account_confirm_status === 'confirmed' ? order.restaurantInfo : null)
  const onAccountConfirmStatus = confirmedLine ? 'confirmed' : 'unconfirmed'
  const onAccountName = (order.restaurantLines || []).map(l => l && l.on_account_name).find(Boolean)
    || (order.restaurantInfo && order.restaurantInfo.on_account_name)
    || (order.meituanSummary && order.meituanSummary.onAccountName)
    || ''
  const onAccountRemaining = Number(order.paying_amount) || 0
  const confirmedMemberName = (order.member && (order.member.real_name || order.member.nick))
    || (order.contact_name || '')
  if (!latest && isOnAccount) {
    const time = (order.restaurantInfo && order.restaurantInfo.checkout_time) || order.biz_date || order.create_date
    const date = time ? new Date(time) : null
    if (date && !Number.isNaN(date.getTime())) latest = date
  }
  result.isOnAccount = isOnAccount
  result.onAccountConfirmStatus = onAccountConfirmStatus
  result.onAccountName = onAccountName
  result.onAccountRemaining = onAccountRemaining
  result.onAccountRemainingStr = util.showAmount(onAccountRemaining)
  result.onAccountConfirmedAtStr = confirmedLine && confirmedLine.on_account_confirmed_at
    ? String(confirmedLine.on_account_confirmed_at).replace('T', ' ').slice(0, 16) : ''
  result.onAccountSummaryText = onAccountConfirmStatus === 'confirmed'
    ? ('已确认' + (confirmedMemberName ? ' · ' + confirmedMemberName : ''))
    : ('未确认' + (onAccountName ? (order.onAccountStaff || order.contact_num ? ' · 挂账人: ' : ' · 美团挂账人: ') + onAccountName : ''))
  const tables = (order.restaurantLines || []).map(line => line && line.table_no).filter(Boolean)
  result.tableNoStr = tables.length ? [...new Set(tables)].join('、') : (order.restaurantInfo && order.restaurantInfo.table_no) || '--'
  result.paidDateStr = latest ? util.formatDate(latest) : '--'
  result.paidTimeStr = latest ? util.formatTimeStr(latest) : '--'
  result.paidAmountStr = util.showAmount(paid)
  result.refundAmountStr = util.showAmount(refunded)
  result.surplusAmountStr = util.showAmount(surplus)
  result.paymentRecords = (order.availablePayments || []).filter(p => p && p.status === '支付成功').map(payment => {
    const date = payment.paid_date || payment.create_date ? new Date(payment.paid_date || payment.create_date) : null
    const validDate = date && !Number.isNaN(date.getTime())
    const isProxy = payment.is_proxy_pay === true || payment.is_proxy_pay === 1
    return { id: payment.id, _time: validDate ? date.getTime() : null, method: payment.pay_method || '--', dateStr: validDate ? util.formatDate(date) : '--',
      timeStr: validDate ? util.formatTimeStr(date) : '--', amountStr: util.showAmount(Number(payment.amount) || 0),
      pay_method: payment.pay_method || '--', paid_dateDateStr: validDate ? util.formatDate(date) : '—',
      paid_dateTimeStr: validDate ? util.formatTimeStr(date) : '', _isProxy: isProxy, _isStaffPaid: isProxy && Number(payment.is_staff_paid) === 1,
      _proxyCellMasked: isProxy ? (payment.cell == null || String(payment.cell).trim() === '' ? '—' : String(payment.cell).trim()) : '' }
  })
  // 有一笔成功的付款是别人代付的，列表左侧显示「代」
  result.hasProxyPay = result.paymentRecords.some(p => p._isProxy)
  // 付款人：后端给好的「姓名 186****7897」，同一个人付几笔只写一次；旧后端没有就不显示这一行
  result.payerText = [...new Set((order.availablePayments || []).filter(p => p && p.status === '支付成功' && p.payer_text)
    .map(p => p.payer_text + (p.is_proxy_pay ? '（代付）' : '')))].join('、')
  const pendingPayment = (order.payments || []).find(p => p && Number(p.valid) === 1 && p.status === '待支付')
  result.pendingPaymentId = pendingPayment ? pendingPayment.id : null
  result.refundRecords = []
  for (const payment of (order.availablePayments || [])) {
    if (!payment) continue
    for (const refund of (payment.refunds || [])) {
      if (!refund) continue
      const pending = Number(refund.state) !== 1 && !!(refund.refund_id || '').trim()
      const date = refund.create_date ? new Date(refund.create_date) : null
      const validDate = date && !Number.isNaN(date.getTime())
      result.refundRecords.push({ id: refund.id, _time: validDate ? date.getTime() : null, amountStr: util.showAmount(Number(refund.amount) || 0),
        method: payment.pay_method || '--', pay_method: payment.pay_method || '--', dateStr: validDate ? util.formatDate(date) : '--',
        timeStr: validDate ? util.formatTimeStr(date) : '--',
        paid_dateDateStr: validDate ? util.formatDate(date) : '—', paid_dateTimeStr: validDate ? util.formatTimeStr(date) : '',
        statusText: Number(refund.state) === 1 ? '成功' : pending ? '处理中' : '未确认', reason: refund.reason || '', pending })
    }
  }
  // 付款、退款合在一起按时间从早到晚；没有时间的放最后。两张表的 id 会重，前面加字母区分
  result.paymentTimeline = [
    ...result.paymentRecords.map(p => Object.assign({}, p, { id: 'p' + p.id })),
    ...result.refundRecords.map(r => Object.assign({}, r, { id: 'r' + r.id, _isRefund: true }))
  ].sort((a, b) => (a._time == null) - (b._time == null) || a._time - b._time)
  result.refundHasPending = result.refundRecords.some(r => r.pending)
  result.refundHasUnconfirmed = result.refundRecords.some(r => r.statusText !== '成功')
  result.hasRefund = refunded > 0 || result.refundHasPending
  const ms = order.meituanSummary
  result.meituanLinked = !!(ms && ms.linkedCount > 0)
  result.meituanHasGift = !!(ms && ms.hasGift)
  result.meituanOrderNoStr = ms && ms.orderNos && ms.orderNos.length ? ms.orderNos.join('、') : ''
  result.meituanStatusStr = (ms && ms.firstStatusName) || ''
  // 小程序收讫、美团还没结账：黄色，和自助收款的桌台格子一个意思（用户 2027-01-02）
  if (result.statusTone === 'done' && result.meituanStatusStr === '待结账') result.statusTone = 'meituan-open'
  // 美团已经结账、小程序还没收到钱：另一种橙色，比部分支付的深
  if (['待支付', '待生成'].includes(order.orderStatus) && result.meituanStatusStr === '已结账') result.statusTone = 'meituan-settled'
  result.meituanReceivableStr = ms ? util.showAmount(Number(ms.totalReceivable) || 0) : ''
  result.meituanPayedStr = ms ? util.showAmount(Number(ms.totalPayed) || 0) : ''
  // 美团那一行的金额：还没结账的显示没结的，结过的显示实收
  result.meituanAmountStr = ms && result.meituanStatusStr === '待结账'
    ? util.showAmount(Math.max((Number(ms.totalReceivable) || 0) - (Number(ms.totalPayed) || 0), 0)) : result.meituanPayedStr
  result.meituanHasDiff = !!(ms && ms.hasAmountDiff)
  const mtDiff = ms ? Number(ms.totalAmountDiff) || 0 : 0
  result.meituanDiffStr = Math.abs(mtDiff) > 0.005 ? (mtDiff > 0 ? '+' : '-') + util.showAmount(Math.abs(mtDiff)) : ''
  result.discountRecords = (order.discounts || [])
    .filter(d => d && Number(d.valid) === 1 && String(d.biz_type || '').trim() !== '餐饮券')
    .map(d => ({
      id: d.id,
      type: String(d.biz_type || '优惠').trim(),
      amountStr: util.showAmount(Number(d.amount) || 0),
      memo: String(d.memo || '').trim(),
      sourceLabel: d.sub_biz_type === 'mini_selfpay' ? '小程序设置' : d.sub_biz_type === 'meituan_sync' ? '美团同步' : ''
    }))
  result.hasGift = result.meituanHasGift
    || (order.discounts || []).some(d => d && Number(d.valid) === 1 && String(d.biz_type || '').trim() === '餐饮赠菜')
  result.hasVoucher = order.hasRestaurantVoucher === true
    || (order.discounts || []).some(d => d && Number(d.valid) === 1 && String(d.biz_type || '').trim() === '餐饮券')
  result.hasDiscount = Number(order.restaurantManualDiscountAmount) > 0
    || (order.discounts || []).some(d => d && Number(d.valid) === 1 && Number(d.amount) > 0
      && String(d.biz_type || '').trim() !== '餐饮招待' && String(d.biz_type || '').trim() !== '餐饮券')
  const payStaffNames = []
  for (const p of (order.availablePayments || [])) {
    if (!p || p.status !== '支付成功') continue
    const name = p.staff && p.staff.name ? String(p.staff.name).trim() : ''
    if (name && !payStaffNames.includes(name)) payStaffNames.push(name)
  }
  const fallbackStaff = (order.staff && order.staff.name ? String(order.staff.name).trim() : '')
    || (order.staffName ? String(order.staffName).trim() : '')
  result.payeeNameStr = payStaffNames.length ? payStaffNames.join('、') : (fallbackStaff || (isOnAccount ? '未归属' : '--'))
  return result
}

function allocateRefund(order, amountCents, reason) {
  let remaining = amountCents
  const refunds = []
  for (const payment of (order.availablePayments || [])) {
    if (!payment || payment.status !== '支付成功' || remaining <= 0 || !REFUND_METHODS.includes((payment.pay_method || '').trim())) continue
    const available = Math.round((Number(payment.unRefundedAmount) || 0) * 100)
    const take = Math.min(available, remaining)
    if (take <= 0) continue
    refunds.push({ id: 0, payment_id: payment.id, amount: take / 100, reason })
    remaining -= take
  }
  return remaining === 0 ? refunds : null
}

function lineSummary(lines, order) {
  let dueCents = 0
  for (const line of lines) {
    if (line.amount == null || line.discount_amount == null) {
      return { dueStr: '待确认', receivedStr: '待确认', notice: '明细金额不完整，请核查' }
    }
    const amount = Number(line.amount), discount = Number(line.discount_amount)
    if (!Number.isFinite(amount) || !Number.isFinite(discount) || amount < 0 || discount < 0 || discount > amount) {
      return { dueStr: '待确认', receivedStr: '待确认', notice: '明细金额不完整，请核查' }
    }
    if (!line.entertain) dueCents += Math.round(amount * 100) - Math.round(discount * 100)
  }
  const dueStr = util.showAmount(dueCents / 100)
  const pending = (order.availablePayments || []).some(payment =>
    (payment.refunds || []).some(refund => Number(refund.state) !== 1))
  if (pending) return { dueStr, receivedStr: '待确认', notice: '退款结果未确认，差额待确认' }
  if (order.surplusAmount == null && (order.paidAmount == null || order.refundAmount == null)) {
    return { dueStr, receivedStr: '待确认', notice: '实收金额待确认' }
  }
  const paid = Number(order.paidAmount), refunded = Number(order.refundAmount)
  const received = order.surplusAmount == null ? paid - refunded : Number(order.surplusAmount)
  if (!Number.isFinite(received)) return { dueStr, receivedStr: '待确认', notice: '实收金额待确认' }
  const receivedCents = Math.round(received * 100)
  const difference = dueCents - receivedCents
  return { dueStr, receivedStr: util.showAmount(receivedCents / 100),
    notice: difference > 0 ? '还需收取 ' + util.showAmount(difference / 100)
      : difference < 0 ? '多收 ' + util.showAmount(-difference / 100) : '' }
}

function formatCount(count) {
  const n = Number(count)
  if (!Number.isFinite(n)) return '1'
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 100) / 100)
}

// 美团账单的分类顺序（2026-12-22 用户定），没列出的分类按首次出现的顺序排在后面
const CATEGORY_ORDER = ['凉菜', '炒菜', '烧烤', '酒水', '饮料', '咖啡', '特调饮品']
const categoryRank = name => { const i = CATEGORY_ORDER.indexOf(name); return i < 0 ? CATEGORY_ORDER.length : i }
// 同分类的菜排在一起（分类按上面的顺序），每组第一道带 categoryHead；idx 不变，赠菜靠它认菜。整单都没有分类时不显示组名
function groupByCategory(dishes) {
  if (!dishes.some(d => d.category)) return dishes
  const groups = new Map()
  dishes.forEach(d => { const k = d.category || '未分类'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(d) })
  return [...groups].sort((a, b) => categoryRank(a[0]) - categoryRank(b[0])).flatMap(([name, list]) => list.map((d, i) => i ? d : Object.assign({}, d, { categoryHead: name })))
}
// 美团有的菜单位写成「250ml/盒」，直接拼在数量后面会成「23250ml/盒」：容量挪到规格里，单位只留「盒」
function splitUnit(specs, unit) {
  specs = String(specs || '').trim(); unit = String(unit || '').trim()
  const m = unit.match(/^(\d[^/]*)\/([^/]+)$/)
  if (!m) return { specs, unit }
  return { specs: [specs, m[1].trim()].filter(Boolean).join(' '), unit: m[2].trim() }
}
function formatMeituanOrder(item) {
  if (!item) return null
  const amount = Number(item.amount) || 0
  const discount = Number(item.discount) || 0
  const receivable = Number(item.receivable) || 0
  const payed = Number(item.payed) || 0
  const diff = Number(item.amountDiff) || 0
  const hasDiff = Math.abs(diff) > 0.005
  const dishes = groupByCategory((item.dishes || []).map((d, idx) => {
    const { specs, unit } = splitUnit(d.specs, d.unit)
    const unitPrice = Number(d.unitPrice) || 0
    const totalPrice = Number(d.totalPrice) || 0
    const countStr = formatCount(d.count)
    return {
      idx,
      name: d.name || '',
      specs,
      unit,
      count: Number.isFinite(Number(d.count)) && d.count != null ? Number(d.count) : 1,
      metaStr: [specs, d.attrsText].filter(Boolean).join(' · '),
      qtyStr: '×' + countStr + unit,
      unitPriceStr: util.showAmount(unitPrice),
      totalPrice,
      totalPriceStr: util.showAmount(totalPrice),
      isGift: !!d.isGift,
      isReturned: !!d.isReturned,
      category: d.categoryName || '',
      noRateDiscount: !!d.noRateDiscount,
      noteStr: [d.reason ? '退菜：' + d.reason : '', d.comment || ''].filter(Boolean).join('；')
    }
  }))
  const discountsStr = (item.discounts || [])
    .filter(d => d && Number(d.amount))
    .map(d => (d.name || '优惠') + ' -' + util.showAmount(Number(d.amount)))
    .join('；')
  return {
    linkId: item.linkId || 0,
    meituanId: item.meituanId || 0,
    orderId: item.orderId || 0,
    orderCode: item.orderCode || '',
    orderState: item.orderState || '',
    restaurantOrderId: item.restaurantOrderId || 0,
    matchTier: item.matchTier || '',
    matchReason: item.matchReason || '',
    hasDiff,
    diffStr: hasDiff ? (diff > 0 ? '+' : '-') + util.showAmount(Math.abs(diff)) : '',
    orderNo: item.orderNo || '',
    businessDate: item.businessDate || '',
    status: Number(item.status) || 0,
    receivableNum: receivable,
    statusName: item.statusName || (Number(item.status) === 200 ? '未结账' : '已结账'),
    isUnpaid: Number(item.status) === 200,
    tableNo: item.tableNo || '',
    peopleCount: item.peopleCount || 0,
    amountStr: util.showAmount(amount),
    discountStr: util.showAmount(discount),
    hasDiscount: discount > 0.005,
    receivable,
    receivableStr: util.showAmount(receivable),
    receivableInputStr: String(Math.round(receivable * 100) / 100),
    isPreCreatedUnpaid: !!item.isPreCreatedUnpaid,
    miniDiscounts: Array.isArray(item.miniDiscounts) ? item.miniDiscounts : [],
    payedStr: util.showAmount(payed),
    payTypeNames: item.payTypeNames || '',
    comment: item.comment || '',
    orderTimeStr: item.orderTime || '--',
    checkoutTimeStr: item.checkoutTime || '--',
    // 操作日志：时间只留 月-日 时:分:秒；旧后端没有这个字段，卡片退回显示下单、结账两行
    operations: (item.operations || []).map((op, idx) => ({ idx, timeStr: String(op.time || '').slice(5), name: op.name || '', detail: op.detail || '' })),
    currentVersion: item.currentVersion || 1,
    normalDishCount: item.normalDishCount != null ? item.normalDishCount : dishes.filter(d => !d.isReturned).length,
    returnedDishCount: item.returnedDishCount != null ? item.returnedDishCount : dishes.filter(d => d.isReturned).length,
    dishes,
    discountsStr
  }
}

// 多张美团单的菜品按 分类 → 菜品（规格、单位不同分开）汇总数量和金额。退菜不算；赠菜算数量、不算金额；同一张美团单只算一次。
// 分类和菜品都按金额从高到低排，金额是打折前的菜价
function summarizeDishes(meituanOrders) {
  const seen = new Set(), groups = new Map()
  for (const mt of (meituanOrders || [])) {
    if (!mt || seen.has(mt.orderNo)) continue
    seen.add(mt.orderNo)
    for (const d of mt.dishes) {
      if (d.isReturned) continue
      const category = d.category || '未分类'
      if (!groups.has(category)) groups.set(category, new Map())
      const rows = groups.get(category), key = [d.name, d.specs, d.unit].join('|')
      if (!rows.has(key)) rows.set(key, { key, name: d.name, specs: d.specs, unit: d.unit, count: 0, gift: 0, cents: 0 })
      const row = rows.get(key)
      row.count += d.count
      if (d.isGift) row.gift += d.count
      else row.cents += Math.round(d.totalPrice * 100)
    }
  }
  const total = (list, field) => list.reduce((sum, x) => sum + x[field], 0)
  // 分类按美团账单同样的顺序；分类里的菜按份数从多到少，份数一样按金额
  const byCount = (a, b) => b.count - a.count || b.cents - a.cents
  const categories = [...groups].map(([name, rows]) => {
    const list = [...rows.values()].sort(byCount)
    return { name, count: total(list, 'count'), cents: total(list, 'cents'), rows: list }
  }).sort((a, b) => categoryRank(a.name) - categoryRank(b.name))
  const money = cents => util.showAmount(cents / 100)
  return {
    orderCount: seen.size, countStr: formatCount(total(categories, 'count')), amountStr: money(total(categories, 'cents')),
    categories: categories.map(c => ({ name: c.name, countStr: formatCount(c.count), amountStr: money(c.cents),
      rows: c.rows.map(r => ({ key: r.key, name: r.name, specs: r.specs, countStr: formatCount(r.count) + r.unit,
        giftStr: r.gift ? '赠' + formatCount(r.gift) : '', amountStr: money(r.cents) })) }))
  }
}

// 自助收款出码页自动填「美团账单金额」用：这桌美团未结账单的应收合计（元，最多两位小数）；没有未结账单返回空串
function meituanBillTotal(orders) {
  const unpaid = (orders || []).filter(o => o && o.isUnpaid)
  if (!unpaid.length) return ''
  const cents = unpaid.reduce((sum, o) => sum + Math.round((Number(o.receivableInputStr) || 0) * 100), 0)
  return String(cents / 100)
}

module.exports = { display, allocateRefund, lineSummary, formatMeituanOrder, summarizeDishes, meituanBillTotal, REFUND_METHODS }
