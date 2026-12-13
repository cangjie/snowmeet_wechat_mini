// 分销商「发放优惠券」（2026-12-13）：按管理员释放的优惠券模板批次发单张券。
// 每次点击「分享二维码」或「分享小程序卡片」占 1 个名额（不提前生成 ticket），顾客点开领取时才真正生成优惠券。
// 还没人领取的分享可再次分享（不额外占名额）或撤回（退回 1 个名额给批次）。
const api = require('../common/api.js')
const base = require('../common/page-base.js')
const view = require('../common/coach-view.js')
const shareCover = require('../common/share-cover.js')

const BROKEN_PATH = '/pages/coach/coupon_claim/coupon_claim'
const NO_QR = { show: false, url: '', name: '', shareId: null, loading: false, error: '' }

function decorateBatch(b) {
  let statusText = '可发放'
  let tone = 'ok'
  if (b.status === 'revoked') { statusText = '已停用'; tone = 'muted' }
  else if (!b.templateValid) { statusText = '模板已停用'; tone = 'muted' }
  else if (b.templateExpired) { statusText = '模板已过期'; tone = 'muted' }
  else if (b.remaining <= 0) { statusText = '已发完'; tone = 'warn' }

  const shares = (b.shares || []).map(s => Object.assign({}, s, {
    nickName: s.nickName || s.name || '顾客',
    initial: (s.nickName || s.name || '客').slice(0, 1),
    codeTail: s.ticketCode ? String(s.ticketCode).slice(-4) : '',
    createdText: view.dateText(s.createDate),
    claimedText: view.dateText(s.claimedAt)
  }))

  return Object.assign({}, b, {
    created: view.dateText(b.createDate),
    statusText,
    tone,
    statsText: '已领 ' + b.claimed + ' · 待领 ' + b.pending + ' · 剩余 ' + b.remaining,
    shares
  })
}

Page({
  data: {
    blocked: '', loading: true, canIssue: false, reason: '', name: '',
    batches: [], expanded: {}, fallbackCover: shareCover.FALLBACK, qr: NO_QR, sharingQr: false
  },

  onLoad() {
    if (wx.hideShareMenu) wx.hideShareMenu({ menus: ['shareAppMessage', 'shareTimeline'] })
    base.boot(this, 'coach').then(() => this.load()).catch(() => {})
  },
  onShow() { if (this.loadedOnce) this.load() },
  onReady() { this._membershipCanvasReady = true; shareCover.prepareList(this, 'batches', '优惠券') },
  onUnload() { this._membershipCanvasClosed = true },
  onPullDownRefresh() { this.load().then(() => wx.stopPullDownRefresh(), () => wx.stopPullDownRefresh()) },

  apply(d) {
    this.loadedOnce = true
    const rows = (d.batches || []).map(decorateBatch)
    this.setData({
      loading: false, blocked: '', canIssue: !!d.canIssue, reason: d.reason || '', name: d.name || '',
      batches: shareCover.decorate(this, rows, '优惠券')
    })
    shareCover.prepareList(this, 'batches', '优惠券')
  },

  load() {
    return api.listMyCouponQuota().then(d => this.apply(d)).catch(err => {
      this.setData({ loading: false })
      if (err && err.code === 3) this.setData({ blocked: '你还不是教练或机构' })
      else base.fail(err)
    })
  },

  onToggleShares(e) {
    const id = e.currentTarget.dataset.id
    this.setData({ ['expanded.b' + id]: !this.data.expanded['b' + id] })
  },

  onShareQr(e) {
    if (this.data.sharingQr) return
    const d = e.currentTarget.dataset
    const batchId = Number(d.id)
    if (!batchId) return
    this.setData({ sharingQr: true })
    return api.createCouponShare(batchId, 'qr').then(res => {
      this.setData({
        sharingQr: false,
        qr: { show: true, url: this.qrUrl(res.shareId), name: res.name || d.name || '优惠券', shareId: res.shareId, loading: true, error: '' }
      })
      return this.load()
    }).catch(err => { this.setData({ sharingQr: false }); base.fail(err) })
  },

  onViewQr(e) {
    const d = e.currentTarget.dataset
    if (!d.id) return
    this.setData({ qr: { show: true, url: this.qrUrl(d.id), name: d.name || '优惠券', shareId: Number(d.id), loading: true, error: '' } })
  },

  qrUrl(shareId) {
    const env = (getApp().globalData && getApp().globalData.env) || 'release'
    return api.couponShareQrUrl(shareId, env) + '&_=' + Date.now()
  },
  onQrLoad() { this.setData({ 'qr.loading': false, 'qr.error': '' }) },
  onQrError() { this.setData({ 'qr.loading': false, 'qr.error': '二维码没生成出来，请点「重试」。' }) },
  onQrRetry() { if (this.data.qr.shareId) this.setData({ 'qr.url': this.qrUrl(this.data.qr.shareId), 'qr.loading': true, 'qr.error': '' }) },
  onQrClose() { this.setData({ qr: NO_QR }) },
  onQrSave() {
    if (!this.data.qr.url) return
    wx.downloadFile({
      url: this.data.qr.url,
      success: res => {
        if (res.statusCode !== 200) { wx.showToast({ title: '保存失败，请重试', icon: 'none' }); return }
        wx.saveImageToPhotosAlbum({
          filePath: res.tempFilePath,
          success: () => wx.showToast({ title: '已保存到相册', icon: 'none' }),
          fail: () => wx.showToast({ title: '没有保存成功，可长按二维码保存', icon: 'none' })
        })
      },
      fail: () => wx.showToast({ title: '保存失败，请重试', icon: 'none' })
    })
  },

  onRevokeShare(e) {
    const shareId = Number(e.currentTarget.dataset.id)
    if (!shareId) return
    return base.confirm('撤回这条分享', '撤回后，对方扫码或点开都不能再领取，名额会退回对应批次。', '撤回').then(ok => {
      if (!ok) return
      return api.revokeCouponShare(shareId).then(() => {
        base.done('已撤回，名额已退回批次')
        return this.load()
      }).catch(err => { base.fail(err); return this.load() })
    })
  },

  onRetryCover(e) { shareCover.retry(this, 'batches', e.currentTarget.dataset.name, '优惠券') },

  onShareAppMessage(e) {
    const d = (e && e.target && e.target.dataset) || {}
    const name = d.name || '优惠券'
    const title = '送你一张' + name
    const imageUrl = d.cover || shareCover.FALLBACK
    if (d.path) return { title, path: d.path, imageUrl }
    const batchId = Number(d.batchId)
    if (!batchId) return { title, path: BROKEN_PATH, imageUrl }
    const promise = api.createCouponShare(batchId, 'card').then(res => {
      this.load()
      return { title: '送你一张' + (res.name || name), path: res.sharePath, imageUrl }
    }).catch(err => {
      base.fail(err)
      return { title, path: BROKEN_PATH, imageUrl }
    })
    return { title, path: BROKEN_PATH, imageUrl, promise }
  },

  onGoCoupons() { wx.navigateTo({ url: '../home/home?tab=coupons' }) }
})
