// pages/order/care_proxy_pay.js
// 养护单「他人储值支付」的小程序卡片落地页。店员发给顾客或付款人，谁都可以再转发。
//   付款人：用自己的储值付，不够就扣光，别人可以接着付；送板顾客本人：转发给付款人，或自己微信付（差额也在这里付）。
const app = getApp()
const util = require('../../utils/util.js')
const proxy = require('../../utils/care_proxy_deposit.js')
const cover = require('../../utils/pay_card_image.js')

const coverOf = (card) => ({
  type: '养护', shop: card.shop, code: card.code, date: card.dateStr, amount: card.remaining,
  lines: (card.cares || []).map((c) => ({ name: c.equipment || '养护装备', note: c.services || '' })),
  notes: card.depositPaid > 0 ? ['订单 ' + card.totalStr, '已支付 ' + util.showAmount(card.depositPaid)] : []
})

Page({
  data: { card: null, error: '', busy: false },

  onLoad(options) { this._token = decodeURIComponent((options && options.token) || '') },

  // 从微信付款页返回也会走到这里，状态以后端为准
  onShow() { return this.load() },

  load() {
    if (!this._token) { this.setData({ error: '支付卡片无效' }); return Promise.resolve() }
    return app.loginPromiseNew
      .then(() => proxy.getCardPromise(this._token))
      .then((card) => this.render(card))
      .catch((err) => { this.setData({ error: (typeof err === 'string' && err) || '加载失败，请重新打开' }) })
  },

  render(card) {
    const money = util.showAmount
    const open = !card.settled && !card.closed
    const depositDone = card.depositPaid > 0
    const canDeposit = open && card.depositToPay > 0
    let tip = ''
    if (open) {
      if (card.isOrderMember) tip = (depositDone ? '剩下的可以转发给别人接着用储值付，也可以自己付。' : '把卡片转发给要付款的人，对方打开后用储值支付。') + '付清后才能取板。'
      else if (!canDeposit) tip = '你没有可用的储值，可以把卡片转发给别人接着付。'
      else if (card.depositToPay < card.remaining) tip = '你的储值不够全部付清，会先扣 ' + money(card.depositToPay)
        + '，差的 ' + money(card.remaining - card.depositToPay) + ' 可以由别人接着用储值付，或由送板顾客自己支付。'
    }
    this.setData({
      error: '',
      card: Object.assign({}, card, {
        open, canDeposit, tip, depositDone,
        canWepay: open && card.isOrderMember,
        dateStr: util.formatDate(new Date(card.bizDate)),
        totalStr: money(card.totalAmount), remainingStr: money(card.remaining),
        balanceStr: money(card.depositBalance), toPayStr: money(card.depositToPay),
        payerLines: (card.payers || []).map((p) => ({ name: p.isMe ? '你' : (p.text || '付款人'), amountStr: money(p.amount) }))
      })
    })
    if (open) cover.warm(this, coverOf(this.data.card))
  },

  onPayDeposit() {
    const card = this.data.card
    if (!card || !card.canDeposit || this.data.busy) return
    wx.showModal({
      title: '确认支付',
      content: '从你的储值里扣 ' + card.toPayStr + '，用来付' + (card.customerText || '这位顾客') + '的养护订单。',
      confirmText: '确认支付',
      success: (res) => {
        if (!res.confirm || this.data.busy) return
        this.setData({ busy: true })
        proxy.payPromise(this._token, card.depositToPay).then((next) => {
          this.render(next)
          wx.showToast({ title: '支付成功', icon: 'success' })
        }).catch(() => this.load()).finally(() => this.setData({ busy: false }))   // 失败原因已提示，刷新成最新金额
      }
    })
  },

  onWepay() {
    const card = this.data.card
    if (!card || !card.canWepay || this.data.busy) return
    if (card.depositDone) { this._wepay(); return }
    wx.showModal({
      title: '自己支付全部',
      content: '还没有人用储值支付。确定自己用微信付 ' + card.remainingStr + ' 吗？',
      confirmText: '自己支付',
      success: (res) => { if (res.confirm) this._wepay() }
    })
  },
  _wepay() {
    this.setData({ busy: true })
    proxy.payRemainderPromise(this._token)
      .then((paymentId) => wx.navigateTo({ url: '/pages/order/payment_entry?paymentId=' + paymentId }))
      .catch(() => this.load())
      .finally(() => this.setData({ busy: false }))
  },

  onShareAppMessage() {
    const card = this.data.card
    if (!card || !card.open) return proxy.shareHome()
    return cover.withCover(this, proxy.shareCard(this._token, card.remaining), coverOf(card))
  }
})
