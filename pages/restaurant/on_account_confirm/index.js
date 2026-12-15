const app = getApp()
const data = require('../../../utils/data.js')
const util = require('../../../utils/util.js')

Page({
  data: { code: '', loading: true, busy: false, error: '', view: null },
  async onLoad(options) {
    let code = (options && options.code) || ''
    if (!code && options && options.q) {
      const url = decodeURIComponent(options.q)
      const m = url.match(/code=([^&]+)/)
      if (m) code = m[1]
    }
    this.setData({ code })
    await app.loginPromiseNew
    return this.loadView()
  },
  async loadView() {
    if (!this.data.code) {
      this.setData({ loading: false, error: '确认参数缺失' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const view = await data.getRestaurantOnAccountConfirmByCustomerPromise(this.data.code, app.globalData.sessionKey)
      view.totalAmountStr = util.showAmount(Number(view.totalAmount) || 0)
      this.setData({ view, loading: false })
    } catch (err) {
      this.setData({ loading: false, error: typeof err === 'string' && err ? err : '加载失败，请重试' })
    }
  },
  async onPhoneAndConfirm(e) {
    if (this.data.busy) return
    const detail = (e && e.detail) || {}
    if (!detail.encryptedData || !detail.iv) {
      wx.showToast({ title: '请先授权手机号', icon: 'none' })
      return
    }
    this.setData({ busy: true })
    try {
      await data.updateWechatMemberCellPromise(detail.encryptedData, detail.iv, app.globalData.sessionKey)
      await this._doConfirm()
    } catch (err) {
      wx.showToast({ title: typeof err === 'string' && err ? err : '授权失败，请重试', icon: 'none' })
    } finally { this.setData({ busy: false }) }
  },
  async onConfirm() {
    if (this.data.busy) return
    this.setData({ busy: true })
    try { await this._doConfirm() }
    catch (err) { wx.showToast({ title: typeof err === 'string' && err ? err : '确认失败，请重试', icon: 'none' }) }
    finally { this.setData({ busy: false }) }
  },
  async _doConfirm() {
    const view = await data.confirmRestaurantOnAccountByCustomerPromise(this.data.code, app.globalData.sessionKey)
    view.totalAmountStr = util.showAmount(Number(view.totalAmount) || 0)
    this.setData({ view })
    wx.showToast({ title: '已确认挂账', icon: 'success' })
  }
})
