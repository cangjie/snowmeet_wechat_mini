// 店员从订单详情页出的餐饮付款码：顾客可以自己改付款金额，多付、少付都行，挂账单也一样
function editable(order, payment, payMethod) {
  return !!order && String(order.type || '').trim() === '餐饮' && order.order_source === 'restaurant_reception'
    && !!payment && payment.status === '待支付' && payment.pay_method === payMethod && Number(order.paying_amount) > 0
}
function valid(text) {
  return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(text) && Number(text) > 0 && Number(text) <= 10000000
}
// 填的就是出码金额、也正好等于待收金额时返回 null，不传金额：这样待收金额中途变了，后端会拦下来
function toSend(text, order, payment) {
  const amount = Number(text)
  return amount === Number(payment.amount) && amount === Number(order.paying_amount) ? null : amount
}
module.exports = { editable, valid, toSend }
