// pages/payment/settle/index.js
// 通用结算页：根据 orderId 渲染订单卡片 + 支付组件，
// 租赁 / 养护 / 零售等业务通用，调用方带 orderId 跳入即可。
const careCards = require('../../../utils/careCardSale.js')
const shortfall = require('../../../utils/restaurant_shortfall.js')
const careProxy = require('../../../utils/care_proxy_deposit.js')
const { payCard } = require('../../../utils/pay_card.js')
const cover = require('../../../utils/pay_card_image.js')
Page({
  data: {
    orderId: 0,
    careOrderId: 0,
    isRestaurant: false,
    short: null,        // 餐饮顾客填的金额少于应付：{ bill, amount, diff }
    shortPaid: false,   // 已经按少的金额付完，停在本页等店员处理
    cardPreview: null,
    cardCompletionBusy: false,
    cardCompletionError: ''
  },
  // 养护「他人储值支付」：收款组件里的「发送支付卡片」按钮由页面出卡片
  onProxyChange(e) {
    this._proxy = e.detail
    cover.warm(this, this._coverOf(e.detail, e.detail.remaining))
  },
  _coverOf(detail, amount) { return detail.order ? cover.fromOrder(detail.order, amount) : null },
  // 微信收款：二维码下面的「发送支付卡片」
  onPayCard(e) {
    this._payCard = e.detail
    cover.warm(this, this._coverOf(e.detail, e.detail.amount))
  },
  onShareAppMessage(res) {
    const kind = res && res.from === 'button' && res.target && res.target.dataset && res.target.dataset.card
    if (kind === 'pay' && this._payCard) return cover.withCover(this, payCard(this._payCard), this._coverOf(this._payCard, this._payCard.amount))
    const p = this._proxy
    return p && p.pending ? cover.withCover(this, careProxy.shareCard(p.token, p.remaining), this._coverOf(p, p.remaining)) : careProxy.shareHome()
  },
  onOrderLoaded(e) { this.setData({ isRestaurant: (e.detail && e.detail.type) === '餐饮' }) },
  onRestaurantAppend() { if (this.data.isRestaurant && this.data.orderId) wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + this.data.orderId }) },
  onLoad(query) {
    var orderId = parseInt(query && query.orderId, 10) || 0
    var careOrderId = parseInt(query && query.careOrderId, 10) || 0
    this.setData({ orderId: orderId, careOrderId: careOrderId })
    if (careOrderId) getApp().loginPromiseNew.then(() => this.loadCardPreview())
  },
  // 餐饮顾客扫码后的状态：填少了马上提醒，和自助收款一样
  onSelfPay(e) {
    if (this.data.shortPaid) return
    var short = shortfall(e.detail && e.detail.view)
    if (!short) {
      this._shortKey = ''
      if (this.data.short) this.setData({ short: null })
      return
    }
    var key = short.bill + ':' + short.amount
    if (this._shortKey === key) return
    this._shortKey = key
    this.setData({ short: short })
    if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0 })
    if (wx.vibrateLong) wx.vibrateLong()
    wx.showModal({ title: '顾客金额少于应付', showCancel: false, confirmText: '知道了', confirmColor: '#b83b32',
      content: '应付 ¥' + short.bill + '，顾客只填了 ¥' + short.amount + '，少 ¥' + short.diff + '。请当面核对。' })
  },
  onShortOrderDetail() { wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + this.data.orderId }) },
  onPaid(e) {
    var detail = e.detail || {}
    var linked = detail.order && detail.order.careCardSale
    var careOrderId = this.data.careOrderId || (linked && linked.careOrderId)
    if (careOrderId) {
      this.setData({ careOrderId: careOrderId })
      this._cardPaidEvent = e
      return this.onCardCompletionRetry()
    }
    this._showPaidResult(e)
  },
  async loadCardPreview() {
    try {
      var draft = await careCards.request('GetDraft', null, this.data.careOrderId)
      this.setData({ cardPreview: careCards.displayPreview(draft.preview, []) })
    } catch (e) { console.warn('load card summary failed', e) }
  },
  async onCardCompletionRetry() {
    if (this.data.cardCompletionBusy || this._cardCompletedShown) return
    this.setData({ cardCompletionBusy: true, cardCompletionError: '' })
    try {
      await careCards.request('RetryCompletion', {}, this.data.careOrderId)
      this._cardCompletedShown = true
      await this.loadCardPreview()
      var detail = (this._cardPaidEvent && this._cardPaidEvent.detail) || {}
      this._showPaidResult({ detail: Object.assign({}, detail, { orderId: this.data.careOrderId,
        order: Object.assign({}, detail.order || {}, { type: '养护' }) }) })
    } catch (e) {
      this.setData({ cardCompletionError: '款已收到，发卡或养护核销尚未完成，请重试处理。请勿再次收款。' })
    } finally { this.setData({ cardCompletionBusy: false }) }
  },
  _showPaidResult(e) {
    // 顾客支付成功后，提示店员选择下一步：查看订单详情 / 继续开下一单。
    // paid 事件 detail = { orderId, payMethod, order }
    var that = this
    var detail = e.detail || {}
    var orderId = detail.orderId || that.data.orderId
    var payMethod = detail.payMethod || ''
    var orderType = ((detail.order && detail.order.type) || '').trim()
    console.log('settle paid', detail)
    // 餐饮顾客付少了：不弹「收款成功」、不跳走，顶部红色提示一直留着，店员看清后自己点「查看订单」
    var remaining = orderType === '餐饮' ? Number(detail.order && detail.order.paying_amount) || 0 : 0
    if (remaining > 0) {
      that.setData({ shortPaid: true, short: Object.assign({}, that.data.short, { diff: remaining.toFixed(2) }) })
      if (wx.pageScrollTo) wx.pageScrollTo({ scrollTop: 0 })
      return
    }
    wx.showModal({
      title: '收款成功',
      content: that.data.careOrderId ? '购卡及养护收款完成，卡已发放，本次养护已生效。'
        : (payMethod ? ('已通过「' + payMethod + '」完成收款') : '订单已完成收款'),
      confirmText: '查看订单',   // wx.showModal 按钮文案上限 4 字
      cancelText: '继续开单',
      success: function (res) {
        if (res.confirm) {
          // 查看订单详情：按 order.type 路由（养护 / 零售各自的详情页，其余默认租赁详情页）
          var detailUrl = '/pages/admin/rent/rent_order_detail/rent_order_detail?id=' + orderId
          if (orderType === '养护') {
            detailUrl = '/pages/admin/care/care_order_detail/care_order_detail?id=' + orderId
          } else if (orderType === '零售') {
            detailUrl = '/pages/admin/retail/retail_order_detail?id=' + orderId
          } else if (orderType === '餐饮') {
            detailUrl = '/pages/restaurant/order_detail/index?id=' + orderId
          }
          wx.redirectTo({ url: detailUrl })
        } else if (res.cancel) {
          // 继续开下一单：reLaunch 回开单入口，重置整条栈（与 reception-tabbar「开单」一致）
          wx.reLaunch({ url: '/pages/admin/reception/recept_scan' })
        }
      }
    })
  },
  onBack() {
    wx.navigateBack({ delta: 1 })
  }
})
