// 养护混合支付（2026-12-19）：储值先抵扣一部分，其余走微信 / 支付宝 / 现金等原有收款。
//
// 流程：开单勾选「使用储值」→ 结算页（订单会员本人微信核验后）点「储值抵扣」→
//   储值够付整单：和以前一样，一次扣完并生效（PayWithDeposit / WriteoffCareOrder）；
//   储值不够：先扣储值余额（PayCareDepositPart），订单应付变成剩下的金额，再按原有方式收款，收齐后订单才生效；
//   顾客不付剩下的钱：店员点「撤销储值抵扣」（UndoCareDepositPart），储值退回、订单回到全额待付。
// 这里只放纯函数和接口封装，页面和组件里不再各写一份金额判断。
const util = require('./util.js')

const DEPOSIT_METHOD = '储值支付'

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100
// 储值抵扣金额只能是分的整数倍，且不能超过余额：向下取到分
const floor2 = (n) => Math.floor(((Number(n) || 0) + 1e-9) * 100) / 100

// 储值怎么用：{ mode: 'none' | 'full' | 'part', deposit: 储值出多少, rest: 另付多少 }
//   full：余额够付整单；part：余额不够，先扣光能扣的，其余另付；none：没有余额或没有应付。
const splitDeposit = (balance, due) => {
  const total = round2(due)
  const have = floor2(balance)
  if (!(total > 0) || !(have > 0)) return { mode: 'none', deposit: 0, rest: total > 0 ? total : 0 }
  if (have >= total) return { mode: 'full', deposit: total, rest: 0 }
  return { mode: 'part', deposit: have, rest: round2(total - have) }
}

// 开单页勾选「使用储值」后，余额不够整单时给店员看的提示；够付或没勾选返回空串
const depositHint = (useDeposit, balance, due) => {
  if (!useDeposit) return ''
  const s = splitDeposit(balance, due)
  if (s.mode !== 'part') return ''
  return '储值余额不足整单，储值抵扣 ¥' + s.deposit.toFixed(2) + '，其余 ¥' + s.rest.toFixed(2) + ' 另付'
}

const _isDepositPayment = (p) => !!p && String(p.pay_method || '').trim() === DEPOSIT_METHOD

// 订单上已抵扣的储值（支付成功的储值付款合计）。优先用后端算好的 depositPaidAmount。
const depositPaid = (order) => {
  if (!order) return 0
  if (order.depositPaidAmount != null && !Number.isNaN(Number(order.depositPaidAmount))) return round2(order.depositPaidAmount)
  return round2((order.availablePayments || [])
    .filter((p) => _isDepositPayment(p) && p.status === '支付成功')
    .reduce((sum, p) => sum + (Number(p.amount) || 0), 0))
}

// 订单已收的钱里，除储值以外的部分（微信 / 支付宝 / 现金等已成功的收款）
const otherPaid = (order) => round2((order && order.availablePayments || [])
  .filter((p) => p && !_isDepositPayment(p) && p.status === '支付成功' && p.is_debt != 1)
  .reduce((sum, p) => sum + (Number(p.amount) || 0), 0))

// 订单是否处在「已抵扣储值、还差一部分没收」的状态。
//   deducted：已抵扣储值且订单还没生效、没关闭；
//   canUndo：还能撤销（除储值外没有别的收款）；
//   deposit / rest：已抵扣多少、还要收多少。
const depositPartState = (order) => {
  const none = { deducted: false, canUndo: false, deposit: 0, rest: 0 }
  if (!order || order.type !== '养护' || order.careCardSale) return none
  if (order.valid != 1 || order.dealed == 1 || order.closed == 1) return none
  const deposit = depositPaid(order)
  if (!(deposit > 0)) return none
  const hasEffectedCare = (order.cares || []).some((c) => c && c.task_flow_code)
  return {
    deducted: true,
    canUndo: otherPaid(order) === 0 && !hasEffectedCare,
    deposit,
    rest: round2(order.paying_amount || 0),
  }
}

// 退款时按什么顺序分摊到各笔付款：储值放最后（先退微信 / 支付宝 / 现金，剩下的才退储值）；其余保持原顺序。
const orderPaymentsForRefund = (payments) => {
  const list = (payments || []).slice()
  const rank = (p) => (_isDepositPayment(p) ? 1 : 0)
  return list.map((p, i) => ({ p, i })).sort((a, b) => rank(a.p) - rank(b.p) || a.i - b.i).map((x) => x.p)
}

const _prefix = () => getApp().globalData.requestPrefix

// 储值抵扣一部分（订单会员本人已微信核验后才能调）。成功返回更新后的订单；失败时 performWebRequest 已提示原因。
const payPartPromise = (orderId, amount, sessionKey) => util.performWebRequest(
  _prefix() + 'Order/PayCareDepositPart/' + orderId + '?amount=' + encodeURIComponent(round2(amount).toFixed(2))
  + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)

// 撤销储值抵扣：储值退回会员，订单回到全额待付。
const undoPartPromise = (orderId, sessionKey) => util.performWebRequest(
  _prefix() + 'Order/UndoCareDepositPart/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || ''), null)

module.exports = {
  DEPOSIT_METHOD,
  round2,
  splitDeposit,
  depositHint,
  depositPaid,
  otherPaid,
  depositPartState,
  orderPaymentsForRefund,
  payPartPromise,
  undoPartPromise,
}
