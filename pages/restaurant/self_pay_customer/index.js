const app = getApp()
const api = require('../self_pay_api.js')
function money(s) { return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s) && Number(s) <= 10000000 }
Page({
  data: { code: '', stage: 'loading', amount: '', locked: false, phonePrompt: false, busy: false },
  onLoad(options) { this.setData({ code: options.code || '' }); this._timer = null; this._phoneDecided = false; this._leaving = false },
  onShow() { if (!this._leaving) this.scan() },
  onHide() { this.stop() }, onUnload() { this.stop() },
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
    if (v.paymentId) { this.goPay(v.paymentId); return }
    // 店员确认本单 0 元：顾客不用填金额和付款
    if (v.free) { this.stop(); this.setData({ stage: 'free', phonePrompt: false }); return }
    let patch = { stage: 'ready' }
    if (!this._phoneDecided) {
      if (v.hasPhone) this._phoneDecided = true
      else patch.phonePrompt = true
    }
    if (v.totalAmount != null && !this.data.locked) {
      patch.amount = String(v.totalAmount)
      patch.locked = true
    }
    this.setData(patch)
  },
  skipPhone() { this._phoneDecided = true; this.setData({ phonePrompt: false }) },
  async phone(e) {
    if (this.data.busy) return
    if (!e.detail || e.detail.errMsg !== 'getPhoneNumber:ok') return wx.showToast({ title: '可以重试或跳过', icon: 'none' })
    this.setData({ busy: true })
    try { const v = await api.phone(this.data.code, e.detail); this._phoneDecided = true; this.setData({ phonePrompt: false }); this.apply(v) }
    catch (_) {} finally { this.setData({ busy: false }) }
  },
  amountInput(e) { this.setData({ amount: e.detail.value }) },
  async submit() {
    if (this.data.busy || this.data.phonePrompt) return
    const amount = this.data.amount
    if (!money(amount) || Number(amount) <= 0)
      return wx.showToast({ title: '请填写正确的付款金额', icon: 'none' })
    this.setData({ busy: true })
    try { const v = await api.submit(this.data.code, Number(amount)); if (v.paymentId) this.goPay(v.paymentId) }
    catch (_) {} finally { this.setData({ busy: false }) }
  },
  goPay(id) {
    if (this._leaving) return
    this._leaving = true; this.stop()
    wx.redirectTo({ url: '/pages/order/payment_entry?paymentId=' + id + '&autoPay=1', fail: () => { this._leaving = false; this.start() } })
  },
  retry() { this.setData({ stage: 'loading' }); this.scan() }
})
