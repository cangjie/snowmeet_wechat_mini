// 顾客填的付款金额比店员记的美团账单少时，返回要提醒的三个数字，否则 null。
// 0 元单是店员自己确认的，不算少付。
module.exports = function shortfall(view) {
  if (!view || view.free || view.billAmount == null || view.totalAmount == null) return null
  const bill = Math.round(Number(view.billAmount) * 100), amount = Math.round(Number(view.totalAmount) * 100)
  if (!(amount < bill)) return null
  const yuan = cents => (cents / 100).toFixed(2)
  return { bill: yuan(bill), amount: yuan(amount), diff: yuan(bill - amount) }
}
