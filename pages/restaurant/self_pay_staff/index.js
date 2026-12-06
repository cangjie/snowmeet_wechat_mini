const app = getApp()
const api = require('../self_pay_api.js')
const localQrImage = require('../../../utils/local_qr_image.js')
Page({
  data: { qr: '', loading: true, message: '正在生成二维码' },
  onLoad() { this._version = 0; this._timer = null },
  onShow() {
    if (!this._id || !this.data.qr) return this.create()
    const version = this._version
    this.poll(version)
    this._timer = setInterval(() => this.poll(version), 1500)
  },
  onHide() { this.stop() },
  onUnload() { this.stop() },
  stop() { this._version++; if (this._timer) clearInterval(this._timer); this._timer = null },
  async create() {
    this.stop(); const version = this._version
    this._id = null
    this.setData({ qr: '', loading: true, message: '正在生成二维码' })
    try {
      await app.loginPromiseNew
      const view = await api.create()
      if (version !== this._version) return
      this._id = view.id
      const url = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(view.qrText)
      const qr = localQrImage.isLocalUrl(url) ? await localQrImage.load(url) : url
      if (version !== this._version) return
      this.setData({ qr, loading: false, message: '请顾客用微信扫码' })
      this._timer = setInterval(() => this.poll(version), 1500)
    } catch (_) { if (version === this._version) this.setData({ loading: false, message: '出码失败，请重新生成' }) }
  },
  async poll(version) {
    try {
      const view = await api.staff(this._id)
      if (version !== this._version) return
      if (view.stage === 'expired') { this.create(); return }
      if (view.stage !== 'waiting_scan') {
        const id = this._id; this.stop()
        wx.redirectTo({ url: '/pages/restaurant/self_pay_tables/index?id=' + id,
          fail: () => { wx.showToast({ title: '打开桌号选择失败', icon: 'none' }); this.create() } })
      }
    } catch (_) {}
  },
  refresh() { this.create() },
  imageError() { this.setData({ qr: '', message: '二维码加载失败，请重新生成' }) }
})
