const app = getApp()
const api = require('../self_pay_api.js')
const picker = require('../self_pay_table_picker.js')
const shortfall = require('../self_pay_shortfall.js')
const localQrImage = require('../../../utils/local_qr_image.js')
const restaurantOrder = require('../../../utils/restaurant_order.js')
const selectionOf = tableNo => [{ tableNo, amount: null }]
Page({
  // 本页只选一桌（data.tables 最多一项），桌号和账单金额都有了立即出码；一单多桌在扫码后的页面加。
  // bill 是美团账单金额，只做记录、不参与收款；issued 是当前这个码记下的金额，空串表示没有码
  // 选好桌号后自动填入这桌美团未结账单的应收（_autoBill 记着自动填的值，店员自己填过、改过就不再覆盖），autoBillNote 是提示
  data: { ...picker.initialData(), bill: '', billError: false, issued: '', payChannel: 'wechat', qr: '', loading: false, message: '', meituanLoading: false, meituanRefreshing: false, meituanOrders: [], meituanMeta: null, autoBillNote: '' },
  ...picker.methods,
  onLoad() { this._version = 0; this._meituanReqId = 0; this._timer = null; this._id = null; this._defaultAllocation = true; this._autoBill = '' },
  onShow() {
    if (!this.data.tables.length) return
    this.loadMeituanUnpaid(this.data.tables[0].tableNo, false)
    if (!this._id || !this.data.qr) return this.create()
    this.watch()
  },
  onHide() { this.stop() },
  onUnload() { this.stop() },
  stop() { this._version++; if (this._timer) clearInterval(this._timer); this._timer = null },
  watch() {
    const version = this._version
    this.poll(version)
    this._timer = setInterval(() => this.poll(version), 1500)
  },
  areaTap(e) {
    const area = e.currentTarget.dataset.area
    if (area === this.data.area) return
    // 换了区域、还没点号码时撤掉原来的码，免得屏幕上的码和所选区域对不上
    if (area !== picker.WALK_IN && this.data.tables.length) this.choose('')
    return picker.methods.areaTap.call(this, e)
  },
  add(tableNo) {
    if (!tableNo || tableNo.length > 30) return wx.showToast({ title: '请输入桌号', icon: 'none' })
    const current = this.data.tables[0]
    if (current && current.tableNo === tableNo && (this.data.loading || this.data.qr)) return
    return this.choose(tableNo)
  },
  billInput(e) { this.setData({ bill: e.detail.value.trim(), billError: false, autoBillNote: '' }) },
  // 金额填完（键盘“完成”、失去焦点或点“确定”）：和当前码记的不一样就换码
  billDone() {
    const table = this.data.tables[0]
    if (!table || this.data.bill === this.data.issued) return
    return this.choose(table.tableNo)
  },
  async channelTap(e) {
    const channel = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.channel) || 'wechat'
    if (channel === this.data.payChannel) return
    const table = this.data.tables[0]
    if (!table || !picker.money(this.data.bill)) {
      this.setData({ payChannel: channel })
      return
    }
    const id = this._id
    this.stop(); const version = this._version
    this._id = null
    this.setData({ payChannel: channel, qr: '', loading: true, message: '正在生成二维码' })
    if (id) {
      try {
        const view = await api.staff(id)
        if (view.stage === 'on_account_confirmed' && view.orderId) {
          wx.showToast({ title: '顾客已确认挂账，正在打开订单详情', icon: 'none' })
          this.stop()
          wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + view.orderId })
          return
        }
        if (view.payChannel === 'on_account' && view.stage === 'scanned') {
          wx.showToast({ title: '顾客已扫码等待确认挂账', icon: 'none' })
          this.setData({ payChannel: 'on_account', message: '顾客已扫码，等待确认挂账…' })
          this.watch()
          return
        }
        if (view.stage !== 'waiting_scan' && view.stage !== 'expired') {
          wx.showToast({ title: '顾客已扫旧码，进入等待页', icon: 'none' })
          return this.leave(id, table.tableNo, view)
        }
      } catch (_) {}
      if (version !== this._version) return
    }
    return this.create()
  },
  // 换桌号或金额（空桌号＝清掉）。顾客如果刚好已经扫了旧码，按已扫码处理，不丢这一笔
  async choose(tableNo) {
    const id = this._id, previous = this.data.tables[0]
    const tableChanged = !previous || previous.tableNo !== tableNo
    this.stop(); const version = this._version
    this._id = null
    // 上一桌自动填的金额不能拿来给新桌出码：清掉，等新桌的美团未结账单查回来再填
    const dropAuto = tableChanged && !!this.data.bill && this.data.bill === this._autoBill
    const bill = dropAuto ? '' : this.data.bill
    if (dropAuto) this._autoBill = ''
    const issued = tableNo && picker.money(bill) ? bill : ''
    const nextData = { tables: tableNo ? [{ tableNo }] : [], billError: !!bill && !picker.money(bill),
      issued, qr: '', loading: !!issued, message: issued ? '正在生成二维码' : '' }
    if (dropAuto) Object.assign(nextData, { bill: '', autoBillNote: '' })
    if (!tableNo) {
      this._meituanReqId++
      Object.assign(nextData, { meituanLoading: false, meituanRefreshing: false, meituanOrders: [], meituanMeta: null })
    }
    this.setData(nextData)
    if (tableNo && tableChanged) this.loadMeituanUnpaid(tableNo, false)
    if (id) {
      try {
        const view = await api.staff(id)
        if (view.stage === 'on_account_confirmed' && view.orderId) {
          wx.showToast({ title: '顾客已确认挂账，正在打开订单详情', icon: 'none' })
          wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + view.orderId })
          return
        }
        if (view.stage !== 'waiting_scan' && view.stage !== 'expired' && view.payChannel !== 'on_account') {
          wx.showToast({ title: previous.tableNo === tableNo ? '顾客已扫旧码，账单金额没改成' : '顾客已扫旧码，要换桌请在下一页改', icon: 'none' })
          return this.leave(id, previous.tableNo, view)
        }
      } catch (_) {}
      if (version !== this._version) return
    }
    if (tableNo) return this.create()
  },
  async loadMeituanUnpaid(tableNo, refresh) {
    if (!tableNo || typeof api.meituanUnpaid !== 'function') return
    const reqId = ++this._meituanReqId
    this.setData({ meituanLoading: !refresh, meituanRefreshing: !!refresh })
    try {
      await app.loginPromiseNew
      const res = await api.meituanUnpaid(tableNo, !!refresh)
      if (reqId !== this._meituanReqId) return
      const orders = ((res && res.orders) || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean)
      const meituanMeta = {
        collectorOnline: !res || res.collectorOnline !== false,
        waitingLogin: !!(res && res.waitingLogin),
        roundRunning: !!(res && res.roundRunning),
        lastRoundAt: (res && res.lastRoundAt) || '',
        message: (res && res.message) || '',
        refreshWarning: (res && res.refreshWarning) || ''
      }
      this.setData({ meituanOrders: orders, meituanMeta, meituanLoading: false, meituanRefreshing: false })
      return this.applyAutoBill(orders)
    } catch (_) {
      if (reqId === this._meituanReqId) {
        this.setData({ meituanLoading: false, meituanRefreshing: false, meituanMeta: { collectorOnline: false, message: '暂未获取到美团账单' } })
      }
    }
  },
  // 把这桌美团未结账单的应收默认填进账单金额（多张填合计），填了就和手动填一样立即出码。
  // 店员自己填过或改过的金额（和上次自动填的不一样）不覆盖；还是自动填的就跟着最新应收走。
  applyAutoBill(orders) {
    const bill = this.data.bill
    if (bill && bill !== this._autoBill) return
    const unpaid = (orders || []).filter(o => o && o.isUnpaid)
    const amount = restaurantOrder.meituanBillTotal(unpaid)
    this._autoBill = amount
    const autoBillNote = unpaid.length > 1 ? `已按这桌 ${unpaid.length} 张美团未结账单的应收合计填入`
      : unpaid.length === 1 ? '已按美团未结账单的应收填入' : ''
    this.setData({ bill: amount, billError: false, autoBillNote })
    if (amount === bill) return
    return this.billDone()
  },
  refreshMeituan() {
    const table = this.data.tables[0]
    if (!table || this.data.meituanRefreshing) return
    return this.loadMeituanUnpaid(table.tableNo, true)
  },
  fillMeituanBill(e) {
    const amount = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.amount) || '').trim()
    if (!picker.money(amount)) return
    this.setData({ bill: amount, billError: false })
    return this.billDone()
  },
  async create() {
    const table = this.data.tables[0]
    if (!table) return
    this.stop(); const version = this._version
    this._id = null
    const bill = this.data.bill
    if (!picker.money(bill)) { this.setData({ issued: '', qr: '', loading: false, message: '' }); return }
    if (this.data.payChannel === 'on_account' && !(Number(bill) > 0)) {
      this.setData({ issued: '', qr: '', loading: false, message: '挂账金额需大于0' }); return
    }
    this.setData({ issued: bill, qr: '', loading: true, message: '正在生成二维码' })
    try {
      await app.loginPromiseNew
      const view = await api.create(selectionOf(table.tableNo), 'first', Number(bill), this.data.payChannel)
      if (version !== this._version) return
      this._id = view.id
      const url = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(view.qrText)
      const qr = localQrImage.isLocalUrl(url) ? await localQrImage.load(url) : url
      if (version !== this._version) return
      const msg = this.data.payChannel === 'alipay'
        ? '请顾客用支付宝扫码，支付成功后自动打开订单详情'
        : this.data.payChannel === 'on_account'
          ? '请顾客用微信扫码，确认挂账后自动打开订单详情'
          : '请顾客用微信扫码，支付成功后自动打开订单详情'
      this.setData({ qr, loading: false, message: msg })
      this._timer = setInterval(() => this.poll(version), 1500)
    } catch (_) { if (version === this._version) this.setData({ loading: false, message: '出码失败，请重新生成' }) }
  },
  async poll(version) {
    try {
      const view = await api.staff(this._id)
      if (version !== this._version) return
      if (view.stage === 'expired') { this.create(); return }
      if (view.payChannel === 'on_account' || this.data.payChannel === 'on_account') {
        if (view.stage === 'scanned') {
          this.setData({ message: '顾客已扫码，等待确认挂账…' })
          return
        }
        if (view.stage === 'on_account_confirmed' && view.orderId) {
          this.stop()
          wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + view.orderId })
          return
        }
        return
      }
      if (view.stage !== 'waiting_scan') await this.leave(this._id, this.data.tables[0].tableNo, view)
    } catch (_) {}
  },
  // 顾客扫码后离开出码页：已付完直接进订单详情，否则进等待支付页（付少了也进等待页，那里有提醒）
  async leave(id, tableNo, view) {
    this.stop()
    this._id = id
    // 后端还是旧版时会忽略出码请求里的桌号，扫码后补存一次
    if (!view.tablesSelected) {
      try { view = await api.tables(id, selectionOf(tableNo), 'first') } catch (_) {}
    }
    const done = (view.paymentSucceeded || view.free) && view.orderReady && view.tablesApplied && view.orderId && !shortfall(view)
    wx.redirectTo({ url: done ? '/pages/restaurant/order_detail/index?id=' + view.orderId : '/pages/restaurant/self_pay_tables/index?id=' + id,
      fail: () => {
        wx.showToast({ title: '页面打开失败，正在重试', icon: 'none' })
        this.setData({ tables: [{ tableNo }], loading: false })
        this.watch()
      } })
  },
  refresh() { this.create() },
  imageError() { this.setData({ qr: '', message: '二维码加载失败，请重新生成' }) }
})
