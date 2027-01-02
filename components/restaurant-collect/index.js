// 餐饮店员当场收款：京东收银、现金、店员代付、挂账。自助收款页传 sessionId（收款码），订单收款页传 orderId。
// done：已收到或已挂账；unpaid：店员代付没付成；busy：正在提交或付款，页面这时不要重新出码
const app = getApp()
const util = require('../../utils/util.js')
const localQrImage = require('../../utils/local_qr_image.js')
const PAY_METHOD = { jd: '京东收银', cash: '现金' }
const PHONE = /^1[3-9]\d{9}$/
const round2 = n => Math.round(Number(n) * 100) / 100
const toast = title => wx.showToast({ title, icon: 'none' })

Component({
  properties: {
    method: { type: String, value: '', observer() { this.reset() } }, // jd、cash、staff、account
    due: { type: Number, value: 0, observer() { this.reset() } },
    sessionId: { type: Number, value: 0 },
    orderId: { type: Number, value: 0 },
    contactName: { type: String, value: '', observer() { this.fillContact() } },
    contactPhone: { type: String, value: '', observer() { this.fillContact() } },
    loading: { type: Boolean, value: false }
  },
  data: { amount: '', name: '', phone: '', memo: '', memberText: '', jdQr: '', jdQrFailed: false, busy: false },
  lifetimes: { attached() { this.reset(); this.fillContact() } },
  methods: {
    // 换了收款方式或应付变了：金额重新填成应付
    reset() {
      const due = round2(this.data.due)
      this.setData({ amount: due > 0 ? String(due) : '' })
      if (this.data.method === 'jd') this.loadJdQr()
    },
    fillContact() {
      if (!this.data.name && this.data.contactName) this.setData({ name: this.data.contactName })
      if (!this.data.phone && PHONE.test(this.data.contactPhone)) this.setData({ phone: this.data.contactPhone })
    },
    // 店里京东收银的固定二维码，放在服务器 wwwroot/images/jd_cashier_qr.png
    async loadJdQr() {
      if (this.data.jdQr) return
      const url = app.globalData.requestPrefix.replace(/api\/$/, '') + 'images/jd_cashier_qr.png'
      this.setData({ jdQrFailed: false })
      try { this.setData({ jdQr: localQrImage.isLocalUrl(url) ? await localQrImage.load(url) : url }) } catch (_) { this.jdQrError() }
    },
    jdQrError() { this.setData({ jdQr: '', jdQrFailed: true }) },
    previewJdQr() { if (this.data.jdQr) wx.previewImage({ urls: [this.data.jdQr] }) },
    // 输入框的处理函数不能有返回值，否则会被当成新内容显示
    amountInput(e) { this.setData({ amount: e.detail.value.trim() }) },
    nameInput(e) { this.setData({ name: e.detail.value }); this._nameFilled = '' },
    memoInput(e) { this.setData({ memo: e.detail.value }) },
    phoneInput(e) {
      const phone = e.detail.value.trim()
      this._seq = (this._seq || 0) + 1
      this.setData({ phone, memberText: '' })
      if (PHONE.test(phone)) this.findMember(phone)
    },
    // 手机号填满后查会员，没填姓名的带出来；换了号码，上次带出来的姓名跟着换
    async findMember(phone) {
      const seq = this._seq
      try {
        const found = await this.request('FindPayFor', { phone })
        if (seq !== this._seq) return
        const patch = { memberText: found.memberId ? '会员：' + (found.name || '未填姓名') : '没有这个手机号的会员，会自动新建' }
        if (!this.data.name.trim() || this.data.name === this._nameFilled) {
          patch.name = this._nameFilled = found.name || ''
        }
        this.setData(patch)
      } catch (_) {}
    },
    request(action, body, query) {
      return util.performWebRequest(app.globalData.requestPrefix + 'RestaurantSelfPay/' + action
        + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey) + (query || ''), body)
    },
    target() {
      const { orderId, sessionId, due } = this.data
      return Object.assign(orderId ? { orderId } : { id: sessionId }, { due: round2(due) })
    },
    async submit() {
      const { method, orderId, sessionId, loading } = this.data
      if (this._busy || loading || !(orderId || sessionId)) return
      this._busy = true
      this.setData({ busy: true })
      this.triggerEvent('busy', { busy: true })
      try {
        await (method === 'account' ? this.onAccount() : method === 'staff' ? this.staffPay() : this.collect())
      } catch (err) {
        // 后端的提示和断网提示，请求时已经弹过
      } finally {
        this._busy = false
        this.setData({ busy: false })
        this.triggerEvent('busy', { busy: false })
      }
    },
    checkAmount() {
      const { amount } = this.data
      if (/^\d{1,8}(\.\d{1,2})?$/.test(amount) && Number(amount) > 0) return Number(amount)
      toast('请填写正确的金额')
      return 0
    },
    // 和应付不一样时问一下，防止填错；一样的点确认就算收讫
    confirmDiff(amount, verb) {
      const diff = round2(amount - this.data.due)
      if (!diff) return true
      return new Promise(resolve => wx.showModal({
        title: diff < 0 ? '比应付少 ¥' + -diff : '比应付多 ¥' + diff,
        content: '应付 ¥' + round2(this.data.due) + '，' + verb + ' ¥' + amount + '。' + (diff < 0 ? '剩下的 ¥' + -diff + ' 还要再收。' : '多出的算预付余额。'),
        confirmText: '确定', success: r => resolve(!!r.confirm), fail: () => resolve(false)
      }))
    },
    async collect() {
      const payMethod = PAY_METHOD[this.data.method], amount = this.checkAmount()
      if (!amount || !await this.confirmDiff(amount, '收到')) return
      const res = await this.request('Collect', Object.assign(this.target(), { payMethod, amount }))
      if (res.settled) return this.settled(res)
      this.triggerEvent('done', { orderId: res.orderId, payMethod, amount, remaining: res.remaining })
    },
    async staffPay() {
      const amount = this.checkAmount()
      if (!amount) return
      if (!await this.confirmDiff(amount, '代付')) return
      const res = await this.request('StaffPay', Object.assign(this.target(), { amount }))
      if (res.settled) return this.settled(res)
      let paid = false
      try {
        const params = await util.performWebRequest(app.globalData.requestPrefix + 'Order/WechatPayByOrderPayment/' + res.paymentId
          + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey), null)
        if (params && params.prepay_id) paid = await this.requestPayment(params)
        else toast('支付参数为空，请重试')
      } catch (_) {}
      if (!paid) return this.triggerEvent('unpaid', { orderId: res.orderId })
      await this.waitPaid(res.sessionId)
      this.triggerEvent('done', { orderId: res.orderId, payMethod: '店员代付', amount })
    },
    // 上一笔微信其实付成了，后端刚核实补记：这次没有再收，页面按最新的应付刷新
    async settled(res) {
      await new Promise(resolve => wx.showModal({ title: '上一笔已经付成功', showCancel: false, confirmText: '知道了',
        content: '微信支付 ¥' + res.settled + ' 已到账，刚刚补记上。这次没有再收款' + (res.remaining > 0 ? '，还差 ¥' + res.remaining + '。' : '。'), complete: resolve }))
      this.triggerEvent('done', { orderId: res.orderId, payMethod: '微信支付', amount: res.settled, remaining: res.remaining })
    },
    requestPayment(p) {
      return new Promise(resolve => wx.requestPayment({
        nonceStr: p.nonce, package: 'prepay_id=' + p.prepay_id, paySign: p.sign, timeStamp: p.timestamp, signType: 'MD5',
        success: () => resolve(true),
        fail: err => {
          toast(((err && err.errMsg) || '').indexOf('cancel') >= 0 ? '已取消支付' : '支付未完成，请重试')
          resolve(false)
        }
      }))
    },
    // 微信说付好了，等后端也收到通知，最多 12 秒
    async waitPaid(sessionId) {
      wx.showLoading({ title: '确认支付结果…', mask: true })
      try {
        for (let i = 0; i < 12; i++) {
          try {
            const v = await this.request('StaffStatus', undefined, '&id=' + sessionId)
            if (v && v.paymentSucceeded && v.orderReady) return
          } catch (_) {}
          await new Promise(r => setTimeout(r, this._waitDelay == null ? 1000 : this._waitDelay))
        }
      } finally { wx.hideLoading() }
    },
    async onAccount() {
      const name = this.data.name.trim(), phone = this.data.phone
      if (!name) return toast('请填写顾客姓名')
      if (!PHONE.test(phone)) return toast('请填写正确的顾客手机号')
      const t = this.target()
      const body = { onAccountName: name, phone, memo: this.data.memo.trim() }
      const res = t.orderId ? await this.request('MarkOrderOnAccount', Object.assign({ orderId: t.orderId }, body))
        : await this.request('MarkOnAccount', Object.assign({ id: t.id }, body))
      this.triggerEvent('done', { orderId: res.orderId, payMethod: '挂账' })
    }
  }
})
