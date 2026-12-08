const app = getApp()
const api = require('../self_pay_api.js')
const counts = { '厅': 8, '卡': 3, '包': 2, '吧': 2, '散': 3, '咖': 3 }
function money(s) { return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s) && Number(s) <= 10000000 }
function defaultAmounts(tables, total) { return tables.map((t, i) => ({ ...t, amount: i === 0 ? (total == null ? '' : String(total)) : '0' })) }
function isTesterStaff() {
  const member = app.globalData && app.globalData.member
  if (!member) return false
  return [member.cell].concat((member.memberSocialAccounts || []).filter(a => a && a.type === 'cell').map(a => a.num))
    .some(n => n != null && String(n).trim().endsWith('7897'))
}
Page({
  data: { id: 0, areas: Object.keys(counts).concat('自定义'), area: '', numbers: [], custom: '', tables: [], saved: false,
    stage: '', busy: false, totalAmount: null, free: false, paymentSucceeded: false, tablesApplied: false, orderReady: false, allocationError: '',
    isTest: false, testReady: false, testBusy: false, testLocked: false },
  onLoad(options) { this.setData({ id: Number(options.id) }); this._timer = null; this._editing = false; this._leaving = false; this._defaultAllocation = true; this._testRevision = 0 },
  onShow() { if (!this._leaving) { this.poll(); this._timer = setInterval(() => this.poll(), 2000) } },
  onHide() { this.stop() }, onUnload() { this.stop() },
  stop() { if (this._timer) clearInterval(this._timer); this._timer = null },
  async poll() {
    const revision = this._testRevision
    try { await app.loginPromiseNew; const v = await api.staff(this.data.id); this.apply(v, revision) } catch (_) {}
  },
  apply(v, revision) {
    if (!v || this._leaving) return
    const patch = { stage: v.stage, orderId: v.orderId, totalAmount: v.totalAmount,
      free: !!v.free, paymentSucceeded: !!v.paymentSucceeded, tablesApplied: !!v.tablesApplied,
      orderReady: !!v.orderReady, allocationError: v.allocationError || '' }
    if (revision === undefined || (revision === this._testRevision && !this.data.testBusy)) {
      if (typeof v.isTest === 'boolean') { patch.isTest = v.isTest; patch.testLocked = !!v.testLocked; patch.testReady = true }
    }
    if (!this._editing && v.tablesSelected) {
      patch.saved = true
      patch.tables = (v.tables || []).map(t => ({ tableNo: t.tableNo, amount: t.amount == null ? '' : String(t.amount) }))
      this._defaultAllocation = v.allocationMode === 'first'
    } else if (this._editing && this._defaultAllocation) {
      patch.tables = defaultAmounts(this.data.tables, v.totalAmount)
    }
    this.setData(patch)
    if (v.stage === 'expired') this.stop()
    if ((v.paymentSucceeded || v.free) && v.orderReady && v.tablesApplied && v.orderId && !this.data.testBusy && !this._testPrompt) this.orderDetail()
  },
  areaTap(e) { this._editing = true; const area = e.currentTarget.dataset.area; this.setData({ area, numbers: Array.from({ length: counts[area] || 0 }, (_, i) => i + 1), custom: '' }) },
  numberTap(e) { this.add(this.data.area + e.currentTarget.dataset.number) },
  customInput(e) { this._editing = true; this.setData({ custom: e.detail.value }) },
  addCustom() { this.add(this.data.custom.trim()) },
  add(tableNo) {
    if (!tableNo || tableNo.length > 30) return wx.showToast({ title: '请输入桌号', icon: 'none' })
    if (this.data.tables.some(x => x.tableNo === tableNo)) return wx.showToast({ title: '桌号已选择', icon: 'none' })
    if (this.data.tables.length >= 20) return wx.showToast({ title: '最多选择20桌', icon: 'none' })
    this._editing = true
    const tables = this.data.tables.concat({ tableNo, amount: '0' })
    this.setData({ tables: this._defaultAllocation ? defaultAmounts(tables, this.data.totalAmount) : tables, custom: '' })
  },
  remove(e) { const tables = this.data.tables.slice(); tables.splice(e.currentTarget.dataset.index, 1); this._editing = true; this.setData({ tables: this._defaultAllocation ? defaultAmounts(tables, this.data.totalAmount) : tables }) },
  amountInput(e) { this._editing = true; this._defaultAllocation = false; this.setData({ ['tables[' + e.currentTarget.dataset.index + '].amount']: e.detail.value }) },
  edit() { this._editing = true; this.setData({ saved: false }) },
  onTestChange(e) {
    if (this.data.testBusy || !this.data.testReady || this.data.testLocked) return
    const value = (e.detail.value || []).includes('test')
    if (value === this.data.isTest) return
    if (!value || isTesterStaff()) return this.saveTestOrder(value)
    this._testPrompt = true
    wx.showModal({ title: '确认测试订单', content: '确认这是一张测试订单吗？测试订单不计入营业数据。', confirmText: '确认', cancelText: '取消',
      success: res => { this._testPrompt = false; if (res && res.confirm) this.saveTestOrder(true); else this.setData({ isTest: false }) },
      fail: () => { this._testPrompt = false; this.setData({ isTest: false }) } })
  },
  async saveTestOrder(value) {
    const previous = this.data.isTest
    this._testRevision++
    this.setData({ testBusy: true, isTest: value })
    try { const v = await api.setTestOrder(this.data.id, value); this.apply(v) }
    catch (_) { this.setData({ isTest: previous }) }
    finally { this.setData({ testBusy: false }) }
  },
  async confirm() {
    if (this.data.busy || this.data.testBusy) return
    if (!this.data.tables.length) return wx.showToast({ title: '请选择桌号', icon: 'none' })
    if (this.data.tables.some(t => t.amount !== '' && !money(t.amount))) return wx.showToast({ title: '请填写正确金额', icon: 'none' })
    if (!this._defaultAllocation && this.data.tables.length > 1 && this.data.tables.some(t => t.amount === '')) return wx.showToast({ title: '多桌请填写每桌金额', icon: 'none' })
    if (!this._defaultAllocation && this.data.totalAmount != null && this.data.tables.every(t => t.amount !== '') &&
        this.data.tables.reduce((sum, t) => sum + Math.round(Number(t.amount) * 100), 0) !== Math.round(Number(this.data.totalAmount) * 100))
      return wx.showToast({ title: '各桌金额合计须等于顾客付款金额', icon: 'none' })
    this.setData({ busy: true })
    try {
      const v = await api.tables(this.data.id, this.data.tables.map(t => ({ tableNo: t.tableNo, amount: t.amount === '' ? null : Number(t.amount) })), this._defaultAllocation ? 'first' : 'manual')
      this._editing = false; this.setData({ saved: true }); this.apply(v)
    } catch (_) {} finally { this.setData({ busy: false }) }
  },
  // 本单 0 元（不是招待）：先把桌号存成“金额随总额”，再由后端按 0 元生成订单
  async freeOrder() {
    if (this.data.busy || this.data.testBusy || this.data.totalAmount != null) return
    if (!this.data.tables.length) return wx.showToast({ title: '请选择桌号', icon: 'none' })
    this.setData({ busy: true })
    try {
      const confirmed = await new Promise(resolve => wx.showModal({ title: '本单 0 元',
        content: '顾客无需付款，订单立即生效（不记为招待）。确认？', success: r => resolve(!!(r && r.confirm)), fail: () => resolve(false) }))
      if (!confirmed) return
      // 弹窗期间顾客可能已经提交了金额
      if (this.data.totalAmount != null) return wx.showToast({ title: '顾客已提交付款金额', icon: 'none' })
      if (!this.data.saved || this.data.tables.some(t => Number(t.amount) > 0)) {
        const saved = await api.tables(this.data.id, this.data.tables.map((t, i) => ({ tableNo: t.tableNo, amount: i === 0 ? null : 0 })), 'first')
        this._editing = false; this._defaultAllocation = true; this.setData({ saved: true }); this.apply(saved)
      }
      this.apply(await api.free(this.data.id))
    } catch (_) {} finally { this.setData({ busy: false }) }
  },
  orderDetail() {
    if (this._leaving || this.data.testBusy || this._testPrompt || !this.data.orderId || !(this.data.paymentSucceeded || this.data.free) || !this.data.tablesApplied || !this.data.orderReady) return
    this._leaving = true; this.stop()
    wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + this.data.orderId,
      fail: () => { this._leaving = false; wx.showToast({ title: '打开订单失败，请重试', icon: 'none' }); this._timer = setInterval(() => this.poll(), 2000) } })
  }
})
