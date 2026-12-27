// 微信收款的小程序卡片（2026-12-27 用户定）：代替原来的「转发二维码」，打开的就是扫码打开的那个付款页，
// 按业务显示不同内容，只能微信付。养护要用别人的储值付，走 care_proxy_deposit.js 的卡片。
const util = require('./util.js')

const NAMES = { '租赁': '租赁订单', '养护': '养护订单', '零售': '零售订单', '餐饮': '餐饮账单' }

// 一定要带图：不带图微信会截当前页面，店员页面上的内容就发出去了
const logo = () => 'https://' + getApp().globalData.domainName + '/images/snowmeet_logo.png'

// 餐饮给 code（收款码的编号），其他业务给 paymentId
const payCard = ({ type, amount, paymentId, code }) => ({
  title: (NAMES[String(type || '').trim()] || '订单') + '待支付' + (Number(amount) > 0 ? ' ' + util.showAmount(amount) : '') + '，点开付款',
  path: code ? '/pages/restaurant/self_pay_customer/index?code=' + encodeURIComponent(code)
    : '/pages/order/payment_entry?paymentId=' + encodeURIComponent(paymentId),
  imageUrl: logo()
})

// 没有可付的订单时（右上角菜单转发、已经付完）：只发首页
const homeCard = () => ({ path: '/pages/index/index', imageUrl: logo() })

module.exports = { payCard, homeCard, logo }
