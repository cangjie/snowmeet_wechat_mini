const app = getApp()
const data = require('../../../utils/data.js')
const util = require('../../../utils/util.js')
const restaurantOrder = require('../../../utils/restaurant_order.js')
const localQrImage = require('../../../utils/local_qr_image.js')
const discountPanel = require('./discounts.js')

const emptyVoucherPopup = { show: false, lineId: 0, lineStr: '', code: '', name: '', holderName: '', holderCellTail: '', expireStr: '', memo: '', busy: false }
function dateTimeStr(value) {
  const date = value ? new Date(value) : null
  return date && !Number.isNaN(date.getTime()) ? util.formatDate(date) + ' ' + util.formatTimeStr(date).slice(0, 5) : '--'
}
function holderText(row) {
  return (row.holderName || '未留昵称') + (row.holderCellTail ? ' · 手机尾号 ' + row.holderCellTail : ' · 未验证手机号')
}

Page({
  ...discountPanel.methods(data, app),
  data: { ...discountPanel.initialData(), vouchers: null, voucherPopup: emptyVoucherPopup, voucherScanning: false, order: null, loading: false, restaurantLines: [], lineGroups: [], lineSummary: null, linesLoaded: false, meituanByLine: {}, meituanUnassigned: [], meituanCollapsed: {}, swipeLineId: null, swipeOffset: 0, swipeDragging: false, cancelPaymentBusy: false, paymentExpanded: false, memoEditing: false, memoDraft: '', memoSaving: false, memoHistoryVisible: false, memoHistoryLoading: false, memoHistory: [], oaConfirmBusy: false, oaConfirmPopup: { show: false, qrUrl: '', code: '' }, refundPopup: { show: false, multi: false, items: [], amount: '', totalStr: '¥0.00', suggestedStr: '', reason: '', refunding: false } },
  // 「营业 / 测试订单」开关改成功后，只改页面上的标记（不整页重载，免得丢掉编辑中的内容）
  onOrderTestChanged(e) { this.setData({ 'order.is_test': e.detail.isTest }) },

  async onLoad(options) {
    const id = Number(options.id)
    if (!Number.isSafeInteger(id) || id <= 0) { wx.showToast({ title: '订单编号无效', icon: 'none' }); return }
    this._orderId = id
    await app.loginPromiseNew
    return this.loadOrder()
  },
  onShow() { if (this._hasShown && this._orderId) this.loadOrder(); this._hasShown = true },
  onHide() { this._stopOaConfirmPolling() },
  onUnload() { this._stopOaConfirmPolling() },
  async loadOrder() {
    this.setData({ loading: true })
    try {
      const order = await data.getOrderByStaffPromise(this._orderId, app.globalData.sessionKey)
      if (!order || order.type !== '餐饮') throw new Error('订单不存在')
      const displayed = restaurantOrder.display(order)
      displayed.remainingPayStr = util.showAmount(Number(order.paying_amount) || 0)
      const netPaid = order.surplusAmount == null ? (Number(order.paidAmount) || 0) - (Number(order.refundAmount) || 0) : Number(order.surplusAmount) || 0
      displayed.refundableBalance = netPaid
      const excess = order.totalCharge == null ? 0 : Math.max(0, Math.round((netPaid - Number(order.totalCharge)) * 100) / 100)
      displayed.excessAmount = excess
      displayed.excessAmountStr = util.showAmount(excess)
      displayed.excessText = discountPanel.excessText(excess, [], util.showAmount)
      this.setData({ order: displayed })
      if (data.getRestaurantVouchersPromise) await this.loadVouchers()
      if (data.getRestaurantLinesPromise) {
        try {
          const lines = await data.getRestaurantLinesPromise(this._orderId, app.globalData.sessionKey)
          const restaurantLines = (lines || []).map(line => Object.assign({}, line, {
            amountStr: util.showAmount(line.amount), discountStr: util.showAmount(line.discount_amount),
            allocatedPaidStr: util.showAmount(Number(line.allocated_paid) || 0),
            checkoutStr: line.checkout_time ? String(line.checkout_time).replace('T', ' ').slice(0, 16) : '--' }))
          const paidStates = ['已支付', '部分支付']
          const paidLines = restaurantLines.filter(line => paidStates.includes(line.payment_state))
          const unpaidLines = restaurantLines.filter(line => line.payment_state === '未支付')
          const freeLines = restaurantLines.filter(line => line.payment_state === '无需支付')
          const unknownLines = restaurantLines.filter(line => ![...paidStates, '未支付', '无需支付'].includes(line.payment_state))
          const lineGroups = [
            { key: 'paid', title: paidLines.some(line => line.payment_state === '部分支付') ? '已支付（含部分支付）' : '已支付', lines: paidLines },
            { key: 'unpaid', title: '未支付', lines: unpaidLines },
            { key: 'free', title: '无需支付', lines: freeLines },
            { key: 'unknown', title: '支付状态待确认', lines: unknownLines }
          ].filter(group => group.key === 'paid' || group.key === 'unpaid' || group.lines.length)
          const lineSummary = restaurantOrder.lineSummary(restaurantLines, order)
          this.setData({ restaurantLines, lineGroups, lineSummary,
            linesLoaded: true, swipeLineId: null, swipeOffset: 0, swipeDragging: false })
          const meituanOrders = data.getRestaurantMeituanOrdersPromise ? await this.loadMeituanOrders(restaurantLines) : []
          const excessText = discountPanel.excessText(excess, meituanOrders, util.showAmount)
          if (excessText) this.setData({ 'order.excessText': excessText, 'lineSummary.notice': displayed.refundHasUnconfirmed ? lineSummary.notice : excessText })
          this.initDiscounts(restaurantLines, meituanOrders)
        } catch (err) { this.setData({ linesLoaded: false, meituanByLine: {}, meituanUnassigned: [], discountLineId: 0 }); wx.showToast({ title: '餐饮明细加载失败', icon: 'none' }) }
      } else if (data.getRestaurantMeituanOrdersPromise) {
        await this.loadMeituanOrders([])
      }
    } catch (err) { wx.showToast({ title: '订单加载失败，请重试', icon: 'none' }) }
    finally { this.setData({ loading: false }) }
  },
  // 美团账单默认展开；收起后只留标题和金额。按单号记，重新加载（比如改完优惠）后保持原样
  toggleMeituan(e) {
    const no = e.currentTarget.dataset.orderNo
    this.setData({ meituanCollapsed: { ...this.data.meituanCollapsed, [no]: !this.data.meituanCollapsed[no] } })
  },
  async loadMeituanOrders(lines) {
    try {
      const raw = await data.getRestaurantMeituanOrdersPromise(this._orderId, app.globalData.sessionKey)
      const list = (raw || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean)
        .map((mt, _, all) => discountPanel.withDifference(mt, (lines || []).find(l => l.id === Number(mt.restaurantOrderId)), this.data.order || {}, all.length))
      const lineSet = new Set((lines || []).map(l => l.id))
      const meituanByLine = {}
      const meituanUnassigned = []
      for (const mt of list) {
        const lid = Number(mt.restaurantOrderId) || 0
        if (lid && lineSet.has(lid)) (meituanByLine[lid] || (meituanByLine[lid] = [])).push(mt)
        else meituanUnassigned.push(mt)
      }
      this.setData({ meituanByLine, meituanUnassigned })
      return list
    } catch (_) { this.setData({ meituanByLine: {}, meituanUnassigned: [] }); return [] }
  },
  async loadVouchers() {
    try { this.applyVouchers(await data.getRestaurantVouchersPromise(this._orderId, app.globalData.sessionKey)) }
    catch (err) { this.setData({ vouchers: null }) }
  },
  applyVouchers(state) {
    if (!state) return this.setData({ vouchers: null })
    const redeemed = (state.redeemed || []).map(row => Object.assign({}, row, { holderStr: holderText(row), timeStr: dateTimeStr(row.time) }))
    const own = (state.memberVouchers || [])[0] || null
    // 券记在餐饮明细上，页面按明细分组显示；一条明细可以有多张
    const byLine = {}
    redeemed.forEach(row => { (byLine[row.lineId] || (byLine[row.lineId] = [])).push(row) })
    this.setData({ vouchers: { canRedeem: !!state.canRedeem, redeemed, byLine,
      ownCount: (state.memberVouchers || []).length,
      own: own ? Object.assign({}, own, { holderStr: holderText(own) }) : null } })
  },
  voucherTargetLine(e) {
    if (!this.data.vouchers || !this.data.vouchers.canRedeem) return null
    const id = Number(e.currentTarget.dataset.line)
    return this.data.restaurantLines.find(line => line.id === id) || null
  },
  openVoucherPopup(voucher, line) {
    const date = voucher.expireDate ? new Date(voucher.expireDate) : null
    this.setData({ voucherPopup: { show: true, lineId: line.id,
      lineStr: (line.is_original ? '原单' : '追加') + ' · ' + line.table_no + ' · ' + line.amountStr, code: voucher.code, name: voucher.name, holderName: voucher.holderName || '未留昵称',
      holderCellTail: voucher.holderCellTail || '', expireStr: date && !Number.isNaN(date.getTime()) ? util.formatDate(date) : '',
      memo: '', busy: false } })
  },
  onRedeemOwn(e) {
    const line = this.voucherTargetLine(e)
    if (line && this.data.vouchers.own) this.openVoucherPopup(this.data.vouchers.own, line)
  },
  async onScanVoucher(e) {
    const line = this.voucherTargetLine(e)
    if (this.data.voucherScanning || !line) return
    this.setData({ voucherScanning: true })
    try {
      const scanned = await new Promise(resolve => wx.scanCode({ success: r => resolve((r.result || '').trim()), fail: () => resolve('') }))
      if (!scanned) return
      // 能不能核销、持券人是谁由服务器判断；不能核销时请求层会弹出原因
      this.openVoucherPopup(await data.checkRestaurantVoucherPromise(this._orderId, line.id, scanned, app.globalData.sessionKey), line)
    } catch (err) {} finally { this.setData({ voucherScanning: false }) }
  },
  onVoucherMemo(e) { this.setData({ 'voucherPopup.memo': e.detail.value || '' }) },
  onCloseVoucher() { if (!this.data.voucherPopup.busy) this.setData({ 'voucherPopup.show': false }) },
  async onConfirmVoucher() {
    const popup = this.data.voucherPopup
    if (popup.busy || !popup.show) return
    this.setData({ 'voucherPopup.busy': true })
    try {
      this.applyVouchers(await data.redeemRestaurantVoucherPromise(this._orderId, popup.lineId, popup.code, popup.memo.trim(), app.globalData.sessionKey))
      this.setData({ 'voucherPopup.show': false })
      wx.showToast({ title: '已核销', icon: 'success' })
    } catch (err) {
      this.setData({ 'voucherPopup.show': false })
      await this.loadVouchers()
    } finally { this.setData({ 'voucherPopup.busy': false }) }
  },
  async onRevokeVoucher(e) {
    const id = Number(e.currentTarget.dataset.id)
    const row = this.data.vouchers && this.data.vouchers.redeemed.find(item => item.id === id)
    if (this._revokingVoucher || !row) return
    this._revokingVoucher = true
    try {
      const confirmed = await new Promise(resolve => wx.showModal({ title: '撤销核销',
        content: '撤销后券 ' + row.code + ' 恢复为未使用。确认撤销？', success: r => resolve(!!r.confirm), fail: () => resolve(false) }))
      if (!confirmed) return
      this.applyVouchers(await data.revokeRestaurantVoucherPromise(this._orderId, id, app.globalData.sessionKey))
      wx.showToast({ title: '已撤销', icon: 'success' })
    } catch (err) { await this.loadVouchers() }
    finally { this._revokingVoucher = false }
  },
  onAppend() { if (this.data.linesLoaded) wx.navigateTo({ url: '/pages/admin/reception/recept_new?appendOrderId=' + this._orderId }) },
  onEditLine(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (this.data.restaurantLines.some(line => line.id === id)) wx.navigateTo({ url: '/pages/admin/reception/recept_new?editOrderId=' + this._orderId + '&editLineId=' + id })
  },
  onLineTouchStart(e) {
    const id = Number(e.currentTarget.dataset.id)
    const line = this.data.restaurantLines.find(item => item.id === id && item.can_delete)
    const point = e.touches && e.touches[0]
    if (!line || !point) { this._lineTouch = null; return }
    const initial = this.data.swipeLineId === id ? this.data.swipeOffset : 0
    this._lineTouch = { id, x: point.clientX, y: point.clientY, initial, dx: 0, horizontal: false, vertical: false }
    if (this.data.swipeLineId !== id) this.setData({ swipeLineId: id, swipeOffset: 0, swipeDragging: false })
  },
  onLineTouchMove(e) {
    const gesture = this._lineTouch
    const point = e.touches && e.touches[0]
    if (!gesture || !point || Number(e.currentTarget.dataset.id) !== gesture.id) return
    const dx = point.clientX - gesture.x, dy = point.clientY - gesture.y
    if (!gesture.horizontal && !gesture.vertical && Math.max(Math.abs(dx), Math.abs(dy)) > 8) {
      gesture.horizontal = Math.abs(dx) > Math.abs(dy)
      gesture.vertical = !gesture.horizontal
    }
    if (!gesture.horizontal) return
    gesture.dx = dx
    this.setData({ swipeLineId: gesture.id, swipeOffset: Math.min(72, Math.max(0, gesture.initial + dx)), swipeDragging: true })
  },
  onLineTouchEnd() {
    const gesture = this._lineTouch
    this._lineTouch = null
    if (!gesture || !gesture.horizontal) return
    const open = gesture.dx > 20 || (gesture.initial > 0 && gesture.dx >= -16)
    this.setData({ swipeLineId: open ? gesture.id : null, swipeOffset: open ? 72 : 0, swipeDragging: false })
  },
  onLineTouchCancel() {
    this._lineTouch = null
    this.setData({ swipeLineId: null, swipeOffset: 0, swipeDragging: false })
  },
  async onDeleteLine(e) {
    const id = Number(e.currentTarget.dataset.id)
    const line = this.data.restaurantLines.find(item => item.id === id && item.can_delete)
    if (this._deletingLine || !line) return
    const expected = { tableNo: line.table_no, amount: line.amount, discount: line.discount_amount || 0,
      entertain: !!line.entertain, checkoutTime: line.checkout_time ? String(line.checkout_time).replace('T', ' ').slice(0, 16) : null, memo: line.memo || '' }
    this._deletingLine = true
    try {
      const confirmed = await new Promise(resolve => wx.showModal({ title: '删除餐饮明细', content: '确认删除这条未支付的餐饮明细？', success: r => resolve(!!r.confirm), fail: () => resolve(false) }))
      if (!confirmed) return
      await data.deleteRestaurantLinePromise(this._orderId, id, app.globalData.sessionKey, expected)
      await this.loadOrder()
      wx.showToast({ title: '已删除', icon: 'success' })
    } catch (err) { wx.showToast({ title: typeof err === 'string' && err ? err : '删除失败，请刷新重试', icon: 'none' }) }
    finally { this._deletingLine = false }
  },
  onGoPay() { if (this.data.order && Number(this.data.order.paying_amount) > 0) wx.navigateTo({ url: '/pages/payment/settle/index?orderId=' + this._orderId }) },
  async onShowOnAccountConfirmQr() {
    if (this.data.oaConfirmBusy || !this._orderId) return
    this.setData({ oaConfirmBusy: true })
    try {
      const res = await data.createRestaurantOnAccountConfirmPromise(this._orderId, app.globalData.sessionKey)
      const qrEndpoint = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(res.qrText)
      this.setData({ oaConfirmPopup: { show: true, qrUrl: localQrImage.isLocalUrl(qrEndpoint) ? '' : qrEndpoint, code: res.code } })
      if (localQrImage.isLocalUrl(qrEndpoint)) {
        localQrImage.load(qrEndpoint).then(img => {
          if (this.data.oaConfirmPopup.show) this.setData({ 'oaConfirmPopup.qrUrl': img })
        }).catch(() => {})
      }
      this._startOaConfirmPolling()
    } catch (err) {
      wx.showToast({ title: typeof err === 'string' && err ? err : '生成确认码失败', icon: 'none' })
    } finally { this.setData({ oaConfirmBusy: false }) }
  },
  onCloseOnAccountConfirmQr() {
    this._stopOaConfirmPolling()
    this.setData({ 'oaConfirmPopup.show': false })
  },
  _startOaConfirmPolling() {
    this._stopOaConfirmPolling()
    this._oaConfirmTimer = setInterval(() => {
      if (!this._orderId || !this.data.oaConfirmPopup.show) return
      data.getRestaurantOnAccountConfirmStatusPromise(this._orderId, app.globalData.sessionKey).then(st => {
        if (st && st.confirmStatus === 'confirmed') {
          this._stopOaConfirmPolling()
          this.setData({ 'oaConfirmPopup.show': false })
          wx.showToast({ title: '顾客已确认挂账', icon: 'success' })
          this.loadOrder()
        }
      }).catch(() => {})
    }, 2000)
  },
  _stopOaConfirmPolling() {
    if (this._oaConfirmTimer) { clearInterval(this._oaConfirmTimer); this._oaConfirmTimer = null }
  },
  onShareOnAccountConfirmQr() {
    const url = this.data.oaConfirmPopup.qrUrl
    if (!url) return
    wx.previewImage({ urls: [url] })
  },
  onTogglePayment() { this.setData({ paymentExpanded: !this.data.paymentExpanded }) },
  async onCancelPendingPayment() {
    if (this.data.cancelPaymentBusy || !this.data.order || !this.data.order.pendingPaymentId) return
    this.setData({ cancelPaymentBusy: true })
    try {
      await data.cancelPayingPromise(this._orderId, app.globalData.sessionKey, this.data.order.pendingPaymentId)
      await this.loadOrder()
      wx.showToast({ title: '已取消未完成收款', icon: 'success' })
    } catch (err) { wx.showToast({ title: '收款未能取消，请核查支付状态', icon: 'none' }) }
    finally { this.setData({ cancelPaymentBusy: false }) }
  },
  onStartMemoEdit() {
    if (!this.data.order || this.data.memoSaving) return
    this._memoExpected = this.data.order.memo || ''
    this.setData({ memoEditing: true, memoDraft: this._memoExpected })
  },
  onMemoInput(e) { this.setData({ memoDraft: e.detail.value || '' }) },
  onCancelMemoEdit() { if (!this.data.memoSaving) this.setData({ memoEditing: false }) },
  async onSaveMemo() {
    if (this.data.memoSaving || !this.data.order) return
    this.setData({ memoSaving: true })
    try {
      const result = await data.updateRestaurantMemoPromise(this._orderId, this.data.memoDraft, this._memoExpected, app.globalData.sessionKey)
      this.setData({ 'order.memo': result.memo, memoEditing: false })
      wx.showToast({ title: '备注已保存', icon: 'success' })
      if (this.data.memoHistoryVisible) await this.loadMemoHistory()
    } catch (err) {
      wx.showToast({ title: typeof err === 'string' && err ? err : '备注保存失败，请重试', icon: 'none' })
    } finally { this.setData({ memoSaving: false }) }
  },
  async onToggleMemoHistory() {
    if (this.data.memoHistoryVisible) { this.setData({ memoHistoryVisible: false }); return }
    this.setData({ memoHistoryVisible: true })
    await this.loadMemoHistory()
  },
  async loadMemoHistory() {
    this.setData({ memoHistoryLoading: true })
    try {
      const rows = await data.getRestaurantMemoHistoryPromise(this._orderId, app.globalData.sessionKey)
      const history = (rows || []).map(row => {
        const time = row.time ? new Date(row.time) : null
        return Object.assign({}, row, { timeStr: time && !Number.isNaN(time.getTime()) ? util.formatDate(time) + ' ' + util.formatTimeStr(time) : '--' })
      })
      this.setData({ memoHistory: history })
    } catch (err) {
      this.setData({ memoHistoryVisible: false })
      wx.showToast({ title: '修改历史加载失败，请重试', icon: 'none' })
    } finally { this.setData({ memoHistoryLoading: false }) }
  },
  onOpenRefund() {
    if (this.data.refundPopup.refunding) return
    const order = this.data.order
    const balance = order && (order.surplusAmount == null
      ? (Number(order.paidAmount) || 0) - (Number(order.refundAmount) || 0) : Number(order.surplusAmount))
    if (!order || order.refundHasUnconfirmed || !Number.isFinite(balance) || Math.round(balance * 100) <= 0) {
      wx.showToast({ title: order && order.refundHasUnconfirmed ? '退款结果尚未确认，请先核查' : '无可退款金额', icon: 'none' }); return
    }
    const payments = (order.availablePayments || []).filter(p => p && p.status === '支付成功')
    const items = payments.map(p => {
      const method = (p.pay_method || '').trim()
      const remaining = Number(p.unRefundedAmount)
      const remainCents = Number.isFinite(remaining) ? Math.max(0, Math.round(remaining * 100)) : 0
      const supported = restaurantOrder.REFUND_METHODS.includes(method)
      const date = p.paid_date || p.create_date ? new Date(p.paid_date || p.create_date) : null
      const validDate = date && !Number.isNaN(date.getTime())
      return { paymentId: p.id, method: method || '未知方式', remainCents, remainStr: util.showAmount(remainCents / 100),
        paidStr: p.amount == null ? '—' : util.showAmount(Number(p.amount) || 0),
        timeStr: validDate ? util.formatDate(date) + ' ' + util.formatTimeStr(date) : '时间未知',
        supported, available: supported && remainCents > 0, input: '' }
    })
    if (!items.some(item => item.available)) {
      wx.showToast({ title: '无可退款支付记录', icon: 'none' }); return
    }
    const multi = items.length > 1
    this.setData({ refundPopup: { show: true, multi, items, amount: !multi && order.excessAmount > 0 ? Math.min(order.excessAmount, items[0].remainCents / 100).toFixed(2) : '',
      suggestedStr: order.excessAmount > 0 ? util.showAmount(order.excessAmount) : '', totalStr: util.showAmount(0), reason: '', refunding: false } })
  },
  onCloseRefund() { if (!this.data.refundPopup.refunding) this.setData({ 'refundPopup.show': false }) },
  onRefundAmount(e) { if (!this.data.refundPopup.refunding) this.setData({ 'refundPopup.amount': e.detail.value || '' }) },
  onRefundItemInput(e) {
    const index = Number(e.currentTarget.dataset.index)
    const items = this.data.refundPopup.items.slice()
    if (this.data.refundPopup.refunding || !Number.isInteger(index) || index < 0 || index >= items.length || !items[index].available) return
    items[index] = Object.assign({}, items[index], { input: e.detail.value || '' })
    const cents = items.reduce((sum, item) => {
      const value = String(item.input || '').trim()
      return /^\d+(?:\.\d{1,2})?$/.test(value) && Number.isSafeInteger(Math.round(Number(value) * 100)) ? sum + Math.round(Number(value) * 100) : sum
    }, 0)
    this.setData({ 'refundPopup.items': items, 'refundPopup.totalStr': util.showAmount(cents / 100) })
  },
  onRefundReason(e) { if (!this.data.refundPopup.refunding) this.setData({ 'refundPopup.reason': e.detail.value || '' }) },
  async onConfirmRefund() {
    const popup = this.data.refundPopup
    const order = this.data.order
    if (popup.refunding || !order) return
    if (order.refundHasUnconfirmed) { wx.showToast({ title: '退款结果尚未确认，请先核查', icon: 'none' }); return }
    const reason = (popup.reason || '').trim()
    const refunds = []
    let totalCents = 0
    for (const item of popup.items || []) {
      const text = String(popup.multi ? item.input : popup.amount || '').trim()
      if (!text) continue
      if (!item.available || !/^\d+(?:\.\d{1,2})?$/.test(text)) {
        wx.showToast({ title: '请输入正确退款金额', icon: 'none' }); return
      }
      const cents = Math.round(Number(text) * 100)
      if (!Number.isSafeInteger(cents) || cents < 0 || cents > 1000000000) {
        wx.showToast({ title: '请输入正确退款金额', icon: 'none' }); return
      }
      if (cents > item.remainCents) { wx.showToast({ title: '退款金额超过该笔可退金额', icon: 'none' }); return }
      if (cents > 0) { refunds.push({ id: 0, payment_id: item.paymentId, amount: cents / 100, reason }); totalCents += cents }
    }
    if (!refunds.length) { wx.showToast({ title: '请输入退款金额', icon: 'none' }); return }
    if (!reason) { wx.showToast({ title: '请填写退款备注', icon: 'none' }); return }
    if (reason.length > 100) { wx.showToast({ title: '退款备注不能超过100字', icon: 'none' }); return }
    if (totalCents > Math.round(Number(order.refundableBalance) * 100)) { wx.showToast({ title: '退款金额超过可退余额', icon: 'none' }); return }
    const offline = refunds.some(r => {
      const payment = order.availablePayments.find(p => p.id === r.payment_id)
      const method = payment && (payment.pay_method || '').trim()
      return method && method !== '微信支付' && method !== '支付宝'
    })
    this.setData({ 'refundPopup.refunding': true })
    const confirmed = await new Promise(resolve => wx.showModal({ title: '确认退款',
      content: '退款合计 ' + util.showAmount(totalCents / 100) + '，涉及 ' + refunds.length + ' 笔支付。'
        + (offline ? '退款包含线下收款，请先完成线下退款，再确认登记。' : '确认按原支付方式发起退款？'),
      confirmText: '确认退款', success: r => resolve(!!r.confirm), fail: () => resolve(false) }))
    if (!confirmed) { this.setData({ 'refundPopup.refunding': false }); return }
    try {
      await data.refundPromise(this._orderId, refunds, app.globalData.sessionKey)
      this.setData({ 'refundPopup.show': false })
      wx.showToast({ title: '退款请求已处理，请核查', icon: 'none' })
      await this.loadOrder()
    } catch (err) {
      this.setData({ 'refundPopup.show': false })
      wx.showToast({ title: typeof err === 'string' && err ? err : '退款结果未确认，请核查', icon: 'none' })
      await this.loadOrder()
    }
    finally { this.setData({ 'refundPopup.refunding': false }) }
  }
})
