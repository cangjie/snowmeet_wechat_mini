const app = getApp()
const api = require('../self_pay_api.js')
const counts = { '厅': 8, '卡': 3, '包': 2, '吧': 2, '散': 3, '咖': 3 }
function money(s) { return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s) && Number(s) <= 10000000 }
Page({
  data: { id: 0, areas: Object.keys(counts).concat('自定义'), area: '', numbers: [], custom: '', tables: [], saved: false, stage: '', busy: false },
  onLoad(options) { this.setData({ id: Number(options.id) }); this._timer = null },
  onShow() { this.poll(); this._timer = setInterval(() => this.poll(), 2000) },
  onHide() { this.stop() }, onUnload() { this.stop() },
  stop() { if (this._timer) clearInterval(this._timer); this._timer = null },
  async poll() {
    try { await app.loginPromiseNew; const v = await api.staff(this.data.id)
      const patch = { stage: v.stage, orderId: v.orderId }
      if (v.stage === 'ready' || v.stage === 'payment' || v.stage === 'paid') {
        patch.saved = true
        patch.tables = (v.tables || []).map((t, i) => ({ tableNo: t.tableNo, amount: v.amounts && v.amounts[i] != null ? String(v.amounts[i]) : t.amount == null ? '' : String(t.amount) }))
      }
      this.setData(patch)
      if (v.stage === 'expired' || v.stage === 'paid') this.stop()
    } catch (_) {}
  },
  areaTap(e) { const area = e.currentTarget.dataset.area; this.setData({ area, numbers: Array.from({ length: counts[area] || 0 }, (_, i) => i + 1), custom: '' }) },
  numberTap(e) { this.add(this.data.area + e.currentTarget.dataset.number) },
  customInput(e) { this.setData({ custom: e.detail.value }) },
  addCustom() { this.add(this.data.custom.trim()) },
  add(tableNo) {
    if (!tableNo || tableNo.length > 30) return wx.showToast({ title: '请输入桌号', icon: 'none' })
    if (this.data.tables.some(x => x.tableNo === tableNo)) return wx.showToast({ title: '桌号已选择', icon: 'none' })
    if (this.data.tables.length >= 20) return wx.showToast({ title: '最多选择20桌', icon: 'none' })
    this.setData({ tables: this.data.tables.concat({ tableNo, amount: '' }), custom: '' })
  },
  remove(e) { const tables = this.data.tables.slice(); tables.splice(e.currentTarget.dataset.index, 1); this.setData({ tables }) },
  amountInput(e) { this.setData({ ['tables[' + e.currentTarget.dataset.index + '].amount']: e.detail.value }) },
  async confirm() {
    if (this.data.busy || !this.data.tables.length) return wx.showToast({ title: '请选择桌号', icon: 'none' })
    if (this.data.tables.some(t => t.amount !== '' && !money(t.amount))) return wx.showToast({ title: '请填写正确金额', icon: 'none' })
    this.setData({ busy: true })
    try { await api.tables(this.data.id, this.data.tables.map(t => ({ tableNo: t.tableNo, amount: t.amount === '' ? null : Number(t.amount) }))); this.setData({ saved: true, stage: 'ready' }) }
    catch (_) {} finally { this.setData({ busy: false }) }
  },
  orderDetail() { if (this.data.orderId) wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + this.data.orderId }) }
})
