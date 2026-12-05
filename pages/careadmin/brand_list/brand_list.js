// 养护品牌列表：店员能看和搜，系统管理员能改名、合并、隐藏（权限以后端返回的 canManage 为准，后端自己也拦）
// 请求失败时 util.performWebRequest 已经把原因弹出来了。这个页面不用 showLoading：
// 微信里 hideLoading 会连那条提示一起关掉。
const app = getApp()
const data = require('../../../utils/data.js')
const brandAdmin = require('../../../utils/brand_admin.js')

function decorate(row) {
  return Object.assign({}, row, { _counts: brandAdmin.countsText(row), _aliases: brandAdmin.aliasText(row) })
}

Page({
  data: {
    type: '单板',
    keyword: '',
    loading: true,
    canManage: false,
    all: [],
    rows: [],
    rename: { show: false, id: 0, brandName: '', chineseName: '', saving: false },
    merge: { show: false, fromId: 0, fromName: '', keyword: '', targets: [], busy: false }
  },

  noop() {},

  onLoad() {
    this._loadNo = 0
  },

  onShow() {
    return Promise.resolve(app.loginPromiseNew).then(() => this.load())
  },

  load() {
    const loadNo = ++this._loadNo
    const type = this.data.type
    this.setData({ loading: true })
    return data.getBrandAdminListPromise(type, app.globalData.sessionKey).then(result => {
      // 切过页签或又拉了一次：旧结果丢掉
      if (loadNo !== this._loadNo) return
      const all = ((result && result.brands) || []).map(decorate)
      this.setData({
        loading: false,
        canManage: !!(result && result.canManage),
        all,
        rows: brandAdmin.filterBrands(all, this.data.keyword)
      })
    }).catch(() => {
      if (loadNo === this._loadNo) this.setData({ loading: false })
    })
  },

  onTabTap(e) {
    const type = e.currentTarget.dataset.type
    if (!type || type === this.data.type) return
    this.setData({ type, all: [], rows: [] })
    this.load()
  },

  onSearchInput(e) {
    const keyword = e.detail.value
    this.setData({ keyword, rows: brandAdmin.filterBrands(this.data.all, keyword) })
  },

  onRowTap(e) {
    const id = Number(e.currentTarget.dataset.id)
    const row = this.data.all.find(r => r.id === id)
    if (!row) return
    if (this.data.canManage) {
      wx.showActionSheet({
        itemList: ['改名', '合并到…', row.hidden ? '取消隐藏' : '隐藏', '查看所有订单'],
        success: res => {
          if (res.tapIndex === 0) this.openRename(row)
          else if (res.tapIndex === 1) this.openMerge(row)
          else if (res.tapIndex === 2) this.setHidden(row, !row.hidden)
          else if (res.tapIndex === 3) this.openOrders(row)
        }
      })
      return
    }
    wx.showActionSheet({
      itemList: ['查看所有订单'],
      success: res => {
        if (res.tapIndex === 0) this.openOrders(row)
      }
    })
  },

  openOrders(row) {
    wx.navigateTo({
      url: '/pages/admin/care/care_order_list?brandId=' + row.id
        + '&brandName=' + encodeURIComponent(row.displayedName || row.brand_name || '')
        + '&brandType=' + encodeURIComponent(row.brand_type || this.data.type || '')
    })
  },

  /* ---------- 改名 ---------- */
  openRename(row) {
    this.setData({
      rename: { show: true, id: row.id, brandName: row.brand_name || '', chineseName: row.chinese_name || '', saving: false }
    })
  },

  onRenameInput(e) {
    this.setData({ ['rename.' + e.currentTarget.dataset.field]: e.detail.value })
  },

  onCloseRename() {
    if (this.data.rename.saving) return
    this.setData({ 'rename.show': false })
  },

  onConfirmRename() {
    const form = this.data.rename
    if (!form.show || form.saving) return
    this.setData({ 'rename.saving': true })
    data.renameBrandPromise(form.id, form.brandName, form.chineseName, app.globalData.sessionKey).then(() => {
      this.setData({ 'rename.saving': false, 'rename.show': false })
      wx.showToast({ title: '已改名', icon: 'success' })
      this.load()
    }).catch(() => {
      this.setData({ 'rename.saving': false })
    })
  },

  /* ---------- 隐藏 ---------- */
  setHidden(row, hidden) {
    if (this._hiding) return
    this._hiding = true
    data.setBrandHiddenPromise(row.id, hidden, app.globalData.sessionKey).then(() => {
      this._hiding = false
      wx.showToast({ title: hidden ? '已隐藏' : '已取消隐藏', icon: 'success' })
      this.load()
    }).catch(() => {
      this._hiding = false
    })
  },

  /* ---------- 合并 ---------- */
  openMerge(row) {
    this.setData({
      merge: { show: true, fromId: row.id, fromName: row.displayedName, keyword: '', targets: this._mergeTargets(row.id, ''), busy: false }
    })
  },

  // 目标从整个类型里挑（不受列表页搜索框影响），含隐藏品牌，不含自己
  _mergeTargets(fromId, keyword) {
    return brandAdmin.filterBrands(this.data.all.filter(r => r.id !== fromId), keyword)
  },

  onMergeSearchInput(e) {
    const keyword = e.detail.value
    this.setData({ 'merge.keyword': keyword, 'merge.targets': this._mergeTargets(this.data.merge.fromId, keyword) })
  },

  onCloseMerge() {
    if (this.data.merge.busy) return
    this.setData({ 'merge.show': false })
  },

  onPickMergeTarget(e) {
    const merge = this.data.merge
    const fromId = merge.fromId
    const toId = Number(e.currentTarget.dataset.id)
    if (!merge.show || merge.busy || !toId || toId === fromId) return
    this.setData({ 'merge.busy': true })
    const release = () => this.setData({ 'merge.busy': false })
    data.previewBrandMergePromise(fromId, toId, app.globalData.sessionKey).then(preview => {
      wx.showModal({
        title: '合并品牌',
        content: brandAdmin.mergeConfirmText(preview),
        cancelText: '取消',
        confirmText: '合并',
        success: res => {
          if (res.confirm) this._merge(fromId, toId)
          else release()
        },
        fail: release
      })
    }).catch(release)
  },

  _merge(fromId, toId) {
    data.mergeBrandPromise(fromId, toId, app.globalData.sessionKey).then(() => {
      this.setData({ 'merge.show': false, 'merge.busy': false })
      wx.showToast({ title: '已合并', icon: 'success' })
      this.load()
    }).catch(() => {
      this.setData({ 'merge.busy': false })
    })
  }
})
