const app = getApp()
const api = require('../self_pay_api.js')
const { payCard, homeCard } = require('../../../utils/pay_card.js')
const cover = require('../../../utils/pay_card_image.js')
function money(s) { return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s) && Number(s) <= 10000000 }
Page({
  data: { code: '', stage: 'loading', amount: '', bill: null, hasSubmitted: false, phonePrompt: false, busy: false },
  onLoad(options) { this.setData({ code: options.code || '' }); this._timer = null; this._phoneDecided = false; this._leaving = false; this._paymentId = null; this._submittedAmount = null; this._amountEdited = false; this._paying = false; this._waitDelay = 500 },
  onShow() { if (!this._leaving && !this._paying) this.scan() },
  onHide() { this.stop() }, onUnload() { this.stop() },
  // 还没付的可以转发给别人付
  onShareAppMessage() {
    if (this.data.stage !== 'ready') return homeCard()
    return cover.withCover(this, payCard({ type: '餐饮', code: this.data.code }), this.data.bill ? cover.fromBill(this.data.bill) : null)
  },
  stop() { if (this._timer) clearInterval(this._timer); this._timer = null },
  start() { if (!this._timer) this._timer = setInterval(() => this.poll(), 2000) },
  async scan() {
    if (!this.data.code) return this.setData({ stage: 'error', message: '二维码参数缺失，请重新扫码' })
    try { await app.loginPromiseNew; const v = await api.scan(this.data.code); this.apply(v); if (!this._leaving && v.stage !== 'expired' && !v.free) this.start() }
    catch (err) { this.setData({ stage: 'error', message: typeof err === 'string' && err ? err : '扫码失败，请让店员重新出码' }) }
  },
  async poll() { try { const v = await api.customer(this.data.code); this.apply(v) } catch (_) {} },
  apply(v) {
    if (!v || this._leaving) return
    if (v.stage === 'expired') { this.stop(); this.setData({ stage: 'expired' }); return }
    if ((v.paymentSucceeded || v.stage === 'paid') && v.paymentId) { this.goResult(v.paymentId); return }
    // 店员确认本单 0 元：顾客不用填金额和付款
    if (v.free) { this.stop(); this.setData({ stage: 'free', phonePrompt: false }); return }
    let patch = { stage: 'ready', payForText: v.payForPhone || '' }
    // 订单明细：每 2 秒轮询一次，没变就不重画
    if (JSON.stringify(v.bill || null) !== JSON.stringify(this.data.bill)) patch.bill = v.bill || null
    // 店员代付：付款的是店员，直接带出应付金额，还可以改
    if (v.payForPhone && v.totalAmount == null && v.billAmount > 0 && !this._amountEdited && !this.data.amount) patch.amount = String(v.billAmount)
    if (v.paymentId) {
      this._paymentId = v.paymentId
      this._phoneDecided = true
      patch.phonePrompt = false
    } else if (!this._phoneDecided) {
      if (v.hasPhone) this._phoneDecided = true
      else patch.phonePrompt = true
    }
    if (v.totalAmount != null) {
      this._submittedAmount = Number(v.totalAmount)
      patch.hasSubmitted = true
      if (!this._amountEdited && !this.data.amount) patch.amount = String(v.totalAmount)
    }
    this.setData(patch)
    if (patch.bill) cover.warm(this, cover.fromBill(patch.bill))
  },
  skipPhone() { this._phoneDecided = true; this.setData({ phonePrompt: false }) },
  async phone(e) {
    if (this.data.busy) return
    if (!e.detail || e.detail.errMsg !== 'getPhoneNumber:ok') return wx.showToast({ title: '可以重试或跳过', icon: 'none' })
    this.setData({ busy: true })
    try { const v = await api.phone(this.data.code, e.detail); this._phoneDecided = true; this.setData({ phonePrompt: false }); this.apply(v) }
    catch (_) {} finally { this.setData({ busy: false }) }
  },
  amountInput(e) { this._amountEdited = true; this.setData({ amount: e.detail.value }) },
  async submit() {
    if (this.data.busy || this.data.phonePrompt || this._leaving) return
    const amount = this.data.amount
    if (!money(amount) || Number(amount) <= 0)
      return wx.showToast({ title: '请填写正确的付款金额', icon: 'none' })
    this._paying = true
    this.setData({ busy: true })
    this.stop()
    try {
      const targetAmount = Number(amount)
      let paymentId = (this._paymentId && this._submittedAmount != null && targetAmount === this._submittedAmount) ? this._paymentId : null
      if (!paymentId) {
        const v = await api.submit(this.data.code, targetAmount)
        if (!v || !v.paymentId) return
        paymentId = v.paymentId
        this._paymentId = paymentId
        this._submittedAmount = v.totalAmount != null ? Number(v.totalAmount) : targetAmount
        this._amountEdited = false
        this._phoneDecided = true
        this.setData({ amount: String(v.totalAmount != null ? v.totalAmount : amount), hasSubmitted: true, phonePrompt: false })
        if (v.paymentSucceeded || v.stage === 'paid') { this.goResult(paymentId); return }
      }
      const payParams = await api.wechatPay(paymentId)
      if (!payParams || !payParams.prepay_id) {
        wx.showToast({ title: '支付参数为空，请重试', icon: 'none' })
        return
      }
      const paid = await this._requestPayment(payParams)
      if (!paid) return
      await this._waitPaid()
      this.goResult(paymentId)
    } catch (_) {} finally {
      this._paying = false
      this.setData({ busy: false })
      if (!this._leaving && this.data.stage !== 'expired' && this.data.stage !== 'free') this.start()
    }
  },
  _requestPayment(payParams) {
    return new Promise(resolve => {
      wx.requestPayment({
        nonceStr: payParams.nonce,
        package: 'prepay_id=' + payParams.prepay_id,
        paySign: payParams.sign,
        timeStamp: payParams.timestamp,
        signType: 'MD5',
        success: () => resolve(true),
        fail: err => {
          const msg = (err && err.errMsg) || ''
          if (msg.indexOf('cancel') < 0) wx.showToast({ title: '支付未完成，请重试', icon: 'none' })
          resolve(false)
        }
      })
    })
  },
  async _waitPaid() {
    wx.showLoading({ title: '确认支付结果...', mask: true })
    try {
      for (let i = 0; i < 12; i++) {
        try {
          const v = await api.customer(this.data.code)
          if (v && (v.paymentSucceeded || v.stage === 'paid')) return true
        } catch (_) {}
        if (this._waitDelay > 0) await new Promise(r => setTimeout(r, this._waitDelay))
      }
      return false
    } finally { wx.hideLoading() }
  },
  goResult(id) {
    if (this._leaving) return
    this._leaving = true; this.stop()
    wx.redirectTo({ url: '/pages/order/payment_entry?paymentId=' + id, fail: () => { this._leaving = false; this.start() } })
  },
  retry() { this.setData({ stage: 'loading' }); this.scan() }
})
