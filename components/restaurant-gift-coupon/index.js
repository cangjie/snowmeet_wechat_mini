// 餐饮订单赠券：一桌不止一个人，选一种券和张数，出二维码各自扫（每人一张），或者全部发给订单会员
const app = getApp()
const util = require('../../utils/util.js')
const localQrImage = require('../../utils/local_qr_image.js')
const MAX = 50
const POLL_MS = 3000
const person = p => (p.name || '未填姓名') + (p.cellTail ? '（尾号 ' + p.cellTail + '）' : '')
const toast = title => wx.showToast({ title, icon: 'none' })
function requestId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const n = Math.floor(Math.random() * 16)
    return (c === 'x' ? n : (n & 3) | 8).toString(16)
  })
}

Component({
  properties: { orderId: { type: Number, value: 0, observer() { this.load() } } },
  data: { ready: false, canGive: false, memberText: '', templates: [], gifts: [], show: false, templateId: 0, count: '1', way: 'qr', busy: false, qr: null },
  lifetimes: { detached() { this.stopPoll() } },
  pageLifetimes: { hide() { this.stopPoll() }, show() { if (this.data.qr) this.startPoll() } },
  methods: {
    request(action, query, body) {
      const g = app.globalData
      return util.performWebRequest(g.requestPrefix + 'RestaurantGiftCoupon/' + action + '?' + query + 'sessionKey=' + encodeURIComponent(g.sessionKey || ''), body)
    },
    async load() {
      const orderId = this.data.orderId
      if (!orderId) return
      try {
        const state = await this.request('State', 'orderId=' + orderId + '&')
        if (orderId === this.data.orderId) this.apply(state)
      } catch (_) {}
    },
    apply(state) {
      const m = state.member
      const gifts = (state.gifts || []).map(g => Object.assign({}, g, {
        tickets: (g.tickets || []).map(t => ({ code: t.code, who: person(t), time: t.time + ' 领取', used: t.status === '已使用',
          status: t.status + (t.usedTime ? ' ' + t.usedTime : ''), transferText: t.transferredTo ? '已转赠给 ' + person(t.transferredTo) : '' })),
        progress: g.way === 'member' ? '已发给会员' : '已领 ' + g.claimed + ' / ' + g.total + (g.stopped ? '，已停用' : '') }))
      // 停用了又没人领过的不显示；正开着的二维码仍按完整记录更新状态
      const patch = { ready: true, canGive: state.canGive, templates: state.templates || [], gifts: gifts.filter(g => !g.stopped || g.claimed > 0),
        memberText: m ? person(m) : '' }
      if (!m) patch.way = 'qr'
      const shown = this.data.qr && gifts.find(g => g.batchId === this.data.qr.batchId)
      if (shown) Object.assign(patch, { 'qr.progress': shown.progress, 'qr.open': shown.open })
      this.setData(patch)
      if (shown && !shown.open) this.stopPoll()
    },
    open() {
      this._requestId = requestId()
      this.setData({ show: true, templateId: 0, count: '1', way: 'qr' })
    },
    close() { if (!this.data.busy) this.setData({ show: false }) },
    pickTemplate(e) { this.setData({ templateId: Number(e.currentTarget.dataset.id) }) },
    pickWay(e) { this.setData({ way: e.currentTarget.dataset.way }) },
    countInput(e) { this.setData({ count: e.detail.value.trim() }) },
    step(e) {
      const n = (parseInt(this.data.count, 10) || 0) + Number(e.currentTarget.dataset.by)
      this.setData({ count: String(Math.min(MAX, Math.max(1, n))) })
    },
    async submit() {
      const { templateId, count, way, memberText, orderId } = this.data
      if (this.data.busy) return
      const tpl = this.data.templates.find(t => t.id === templateId)
      if (!tpl) return toast('请选择赠券')
      if (!/^\d+$/.test(count) || Number(count) < 1 || Number(count) > MAX) return toast('请填写 1～' + MAX + ' 张')
      this.setData({ busy: true })
      try {
        // 直接发的收不回来，先核对；出二维码的可以停用，不用问
        if (way === 'member' && !await new Promise(resolve => wx.showModal({ title: '确认发券', content: '给 ' + memberText + ' 发 ' + Number(count) + ' 张「' + tpl.name + '」？',
          confirmText: '发券', success: r => resolve(!!r.confirm), fail: () => resolve(false) }))) return
        const result = await this.request('Give', '', { orderId, templateId, count: Number(count), way, requestId: this._requestId })
        this.apply(result.state)
        this.setData({ show: false })
        if (way === 'qr') this.openQr(result.batchId)
        else wx.showToast({ title: '已发 ' + Number(count) + ' 张', icon: 'success' })
      } catch (_) {} finally { this.setData({ busy: false }) }
    },
    showQr(e) { this.openQr(Number(e.currentTarget.dataset.id)) },
    async openQr(batchId) {
      const gift = this.data.gifts.find(g => g.batchId === batchId)
      if (!gift) return
      const g = app.globalData
      const url = g.requestPrefix + 'RestaurantGiftCoupon/QrCode?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(g.sessionKey || '') + '&envVersion=' + encodeURIComponent(g.env || 'release')
      const local = localQrImage.isLocalUrl(url)
      this.setData({ qr: { batchId, name: gift.name, progress: gift.progress, open: gift.open, url: local ? '' : url, failed: false } })
      this.startPoll()
      if (!local) return
      try {
        const image = await localQrImage.load(url)
        if (this.data.qr && this.data.qr.batchId === batchId) this.setData({ 'qr.url': image })
      } catch (_) { if (this.data.qr && this.data.qr.batchId === batchId) this.qrError() }
    },
    qrError() { if (this.data.qr) this.setData({ 'qr.url': '', 'qr.failed': true }) },
    closeQr() { this.stopPoll(); this.setData({ qr: null }); this.load() },
    async stopQr() {
      const qr = this.data.qr
      if (!qr || this.data.busy) return
      this.setData({ busy: true })
      try {
        if (!await new Promise(resolve => wx.showModal({ title: '停用二维码', content: '停用后不能再领，已经领走的券不受影响。', confirmText: '停用',
          success: r => resolve(!!r.confirm), fail: () => resolve(false) }))) return
        this.apply((await this.request('Stop', 'batchId=' + qr.batchId + '&', {})).state)
        this.stopPoll()
        this.setData({ qr: null })
      } catch (_) {} finally { this.setData({ busy: false }) }
    },
    // 二维码开着时，领了几张自动更新
    startPoll() { this.stopPoll(); this._timer = setInterval(() => this.load(), POLL_MS) },
    stopPoll() { if (this._timer) { clearInterval(this._timer); this._timer = null } },
    noop() {}
  }
})
