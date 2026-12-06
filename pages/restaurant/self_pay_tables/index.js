const app = getApp()
const api = require('../self_pay_api.js')
const counts = { '厅': 8, '卡': 3, '包': 2, '吧': 2, '散': 3, '咖': 3 }
function money(s) { return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s) && Number(s) <= 10000000 }
Page({
  data: { id: 0, areas: Object.keys(counts).concat('自定义'), area: '', numbers: [], custom: '', tables: [], saved: false,
    stage: '', busy: false, totalAmount: null, paymentSucceeded: false, tablesApplied: false, orderReady: false, allocationError: '' },
  onLoad(options) { this.setData({ id: Number(options.id) }); this._timer = null; this._editing = false; this._leaving = false },
  onShow() { if (!this._leaving) { this.poll(); this._timer = setInterval(() => this.poll(), 2000) } },
  onHide() { this.stop() }, onUnload() { this.stop() },
  stop() { if (this._timer) clearInterval(this._timer); this._timer = null },
  async poll() {
    try { await app.loginPromiseNew; const v = await api.staff(this.data.id); this.apply(v) } catch (_) {}
  },
  apply(v) {
    if (!v || this._leaving) return
    const patch = { stage: v.stage, orderId: v.orderId, totalAmount: v.totalAmount,
      paymentSucceeded: !!v.paymentSucceeded, tablesApplied: !!v.tablesApplied,
      orderReady: !!v.orderReady, allocationError: v.allocationError || '' }
    if (!this._editing && v.tablesSelected) {
      patch.saved = true
      patch.tables = (v.tables || []).map(t => ({ tableNo: t.tableNo, amount: t.amount == null ? '' : String(t.amount) }))
    }
    this.setData(patch)
    if (v.stage === 'expired') this.stop()
    if (v.paymentSucceeded && v.orderReady && v.tablesApplied && v.orderId) this.orderDetail()
  },
  areaTap(e) { this._editing = true; const area = e.currentTarget.dataset.area; this.setData({ area, numbers: Array.from({ length: counts[area] || 0 }, (_, i) => i + 1), custom: '' }) },
  numberTap(e) { this.add(this.data.area + e.currentTarget.dataset.number) },
  customInput(e) { this._editing = true; this.setData({ custom: e.detail.value }) },
  addCustom() { this.add(this.data.custom.trim()) },
  add(tableNo) {
    if (!tableNo || tableNo.length > 30) return wx.showToast({ title: '请输入桌号', icon: 'none' })
    if (this.data.tables.some(x => x.tableNo === tableNo)) return wx.showToast({ title: '桌号已选择', icon: 'none' })
    if (this.data.tables.length >= 20) return wx.showToast({ title: '最多选择20桌', icon: 'none' })
    this._editing = true; this.setData({ tables: this.data.tables.concat({ tableNo, amount: '' }), custom: '' })
  },
  remove(e) { const tables = this.data.tables.slice(); tables.splice(e.currentTarget.dataset.index, 1); this._editing = true; this.setData({ tables }) },
  amountInput(e) { this._editing = true; this.setData({ ['tables[' + e.currentTarget.dataset.index + '].amount']: e.detail.value }) },
  edit() { this._editing = true; this.setData({ saved: false }) },
  async confirm() {
    if (this.data.busy) return
    if (!this.data.tables.length) return wx.showToast({ title: '请选择桌号', icon: 'none' })
    if (this.data.tables.some(t => t.amount !== '' && !money(t.amount))) return wx.showToast({ title: '请填写正确金额', icon: 'none' })
    if (this.data.tables.length > 1 && this.data.tables.some(t => t.amount === '')) return wx.showToast({ title: '多桌请填写每桌金额', icon: 'none' })
    this.setData({ busy: true })
    try {
      const v = await api.tables(this.data.id, this.data.tables.map(t => ({ tableNo: t.tableNo, amount: t.amount === '' ? null : Number(t.amount) })))
      this._editing = false; this.setData({ saved: true }); this.apply(v)
    } catch (_) {} finally { this.setData({ busy: false }) }
  },
  orderDetail() {
    if (this._leaving || !this.data.orderId || !this.data.paymentSucceeded || !this.data.tablesApplied || !this.data.orderReady) return
    this._leaving = true; this.stop()
    wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + this.data.orderId,
      fail: () => { this._leaving = false; wx.showToast({ title: '打开订单失败，请重试', icon: 'none' }); this._timer = setInterval(() => this.poll(), 2000) } })
  }
})
