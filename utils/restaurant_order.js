const util = require('./util.js')
const REFUND_METHODS = ['微信支付', '支付宝', '现金', 'POS机刷卡', '京东收银']

function display(order) {
  const result = Object.assign({}, order)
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
    return { id: payment.id, method: payment.pay_method || '--', dateStr: validDate ? util.formatDate(date) : '--',
      timeStr: validDate ? util.formatTimeStr(date) : '--', amountStr: util.showAmount(Number(payment.amount) || 0),
      pay_method: payment.pay_method || '--', paid_dateDateStr: validDate ? util.formatDate(date) : '—',
      paid_dateTimeStr: validDate ? util.formatTimeStr(date) : '', _isProxy: isProxy,
      _proxyCellMasked: isProxy ? (payment.cell == null || String(payment.cell).trim() === '' ? '—' : String(payment.cell).trim()) : '' }
  })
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
      result.refundRecords.push({ id: refund.id, amountStr: util.showAmount(Number(refund.amount) || 0),
        method: payment.pay_method || '--', pay_method: payment.pay_method || '--', dateStr: validDate ? util.formatDate(date) : '--',
        timeStr: validDate ? util.formatTimeStr(date) : '--',
        paid_dateDateStr: validDate ? util.formatDate(date) : '—', paid_dateTimeStr: validDate ? util.formatTimeStr(date) : '',
        statusText: Number(refund.state) === 1 ? '成功' : pending ? '处理中' : '未确认', reason: refund.reason || '', pending })
    }
  }
  result.refundHasPending = result.refundRecords.some(r => r.pending)
  result.refundHasUnconfirmed = result.refundRecords.some(r => r.statusText !== '成功')
  result.hasRefund = refunded > 0 || result.refundHasPending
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

module.exports = { display, allocateRefund, lineSummary, REFUND_METHODS }
