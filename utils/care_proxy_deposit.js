// 养护单「他人储值支付」（2026-12-26）：店员选了之后养护先开工，把小程序卡片发给顾客或付款人，
// 付款人打开卡片用自己的储值付；不够的差额由送板顾客自己付；付清才能取板。规则在后端 CareProxyDepositService。
const util = require('./util.js')

const PENDING_STATUS = '待他人支付'

const _url = (action, query) => getApp().globalData.requestPrefix + 'CareProxyDeposit/' + action
  + '?sessionKey=' + encodeURIComponent(getApp().globalData.sessionKey || '') + (query || '')

const startPromise = (orderId) => util.performWebRequest(_url('Start/' + orderId), {})
const getCardPromise = (token) => util.performWebRequest(_url('GetCard', '&token=' + encodeURIComponent(token)))
const payPromise = (token, amount) => util.performWebRequest(_url('Pay'), { token, amount })
const payRemainderPromise = (token) => util.performWebRequest(_url('PayRemainder'), { token })

// 选了他人储值支付、还没付清
const isPending = (order) => !!(order && order.careProxyDeposit && !order.careProxyDeposit.settled && order.closed != 1)

// 结算页要不要给「他人储值支付」这个选项（能不能真的选，后端还会再查）
const canStart = (order) => !!order && order.type === '养护' && order.dealed != 1 && order.closed != 1
  && Number(order.paying_amount) > 0 && !(Number(order.paidAmount) > 0) && !order.careProxyDeposit && !order.careCardSale

// 用了券、卡又没核验本人：开工就会核销，先扫码核验（和后端 OrderVerifiedRules 同口径）
const needVerify = (order) => !order.wechat_unverified
  && (order.cares || []).some((c) => c && c.valid != 0 && (c.use_card || c.coach_card_id || String(c.ticket_code || '').trim()))

// 这件装备动工了没有：安全检查和发板不算
const workStarted = (tasks) => (tasks || []).some((t) => t && t.task_name !== '安全检查' && t.task_name !== '发板'
  && (t.status !== '未开始' || t.start_time || t.end_time))

const _logo = () => 'https://' + getApp().globalData.domainName + '/images/snowmeet_logo.png'
// 发出去的小程序卡片。一定要带图：不带图微信会截当前页面，店员页面上的内容就发出去了
const shareCard = (token, remaining) => ({
  title: '养护订单待支付 ' + util.showAmount(remaining) + '，点开用储值支付',
  path: '/pages/order/care_proxy_pay?token=' + encodeURIComponent(token),
  imageUrl: _logo()
})
// 店员页面右上角菜单转发、或订单已经不用付了：只发首页，不带订单
const shareHome = () => ({ path: '/pages/index/index', imageUrl: _logo() })

module.exports = { PENDING_STATUS, startPromise, getCardPromise, payPromise, payRemainderPromise, isPending, canStart, needVerify, workStarted, shareCard, shareHome }
