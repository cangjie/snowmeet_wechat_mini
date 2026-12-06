const app = getApp()
const api = require('../self_pay_api.js')
function money(s) { return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s) && Number(s) <= 10000000 }
Page({
  data: { code: '', stage: 'loading', tables: [], phonePrompt: false, busy: false },
  onLoad(options) { this.setData({ code: options.code || '' }); this._timer = null; this._phoneDecided = false; this._leaving = false },
  onShow() { if (!this._leaving) this.scan() },
  onHide() { this.stop() }, onUnload() { this.stop() },
  stop() { if (this._timer) clearInterval(this._timer); this._timer = null },
  start() { if (!this._timer) this._timer = setInterval(() => this.poll(), 2000) },
  async scan() {
    if (!this.data.code) return this.setData({ stage: 'error', message: '二维码参数缺失，请重新扫码' })
    try { await app.loginPromiseNew; const v = await api.scan(this.data.code); this.apply(v); if (!this._leaving && v.stage !== 'expired') this.start() }
    catch (_) { this.setData({ stage: 'error', message: '扫码失败，请让店员重新出码' }) }
  },
  async poll() { try { const v = await api.customer(this.data.code); this.apply(v) } catch (_) {} },
  apply(v) {
    if (!v || this._leaving) return
    if (v.stage === 'expired') { this.stop(); this.setData({ stage: 'expired' }); return }
    if (v.paymentId) { this.goPay(v.paymentId); return }
    let patch = { stage: v.stage }
    if (!this._phoneDecided) {
      if (v.hasPhone) this._phoneDecided = true
      else patch.phonePrompt = true
    }
    if (v.stage === 'ready' && (!this._tablesLoaded || (v.amounts && !this.data.locked))) {
      patch.tables = (v.tables || []).map((t, i) => ({ tableNo: t.tableNo, amount: v.amounts && v.amounts[i] != null ? String(v.amounts[i]) : t.amount == null ? '' : String(t.amount) }))
      patch.locked = !!v.amounts
      this._tablesLoaded = true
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
  amountInput(e) { this.setData({ ['tables[' + e.currentTarget.dataset.index + '].amount']: e.detail.value }) },
  async submit() {
    if (this.data.busy || this.data.phonePrompt) return
    const tables = this.data.tables
    if (!tables.length || tables.some(t => !money(t.amount)) || tables.reduce((n, t) => n + Number(t.amount), 0) <= 0)
      return wx.showToast({ title: '请填写每桌金额，总额须大于零', icon: 'none' })
    this.setData({ busy: true })
    try { const v = await api.submit(this.data.code, tables.map(t => Number(t.amount))); if (v.paymentId) this.goPay(v.paymentId) }
    catch (_) {} finally { this.setData({ busy: false }) }
  },
  goPay(id) {
    if (this._leaving) return
    this._leaving = true; this.stop()
    wx.redirectTo({ url: '/pages/order/payment_entry?paymentId=' + id, fail: () => { this._leaving = false; this.start() } })
  },
  retry() { this.setData({ stage: 'loading' }); this.scan() }
})
