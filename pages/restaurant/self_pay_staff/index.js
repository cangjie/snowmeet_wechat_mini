const app = getApp()
const api = require('../self_pay_api.js')
const picker = require('../self_pay_table_picker.js')
const tableLayout = require('../../../utils/restaurant_tables.js')
const shortfall = require('../../../utils/restaurant_shortfall.js')
const localQrImage = require('../../../utils/local_qr_image.js')
const { payCard, homeCard } = require('../../../utils/pay_card.js')
const util = require('../../../utils/util.js')
const confirmProxyPay = require('../../../utils/proxy_pay_confirm.js')
const cover = require('../../../utils/pay_card_image.js')
const restaurantOrder = require('../../../utils/restaurant_order.js')
const selectionOf = tableNo => [{ tableNo, amount: null }]
const tools = require('../discount_tools.js')
const { round2, giftedKeys: buildGiftedDishKeys, serialize: serializeDiscounts } = tools
const normalizeTableNo = s => String(s || '').trim().replace(/[\s【】\[\]()（）]/g, '')
// 出码即建单，本页刚生成、还没付款的订单再查时会归到“已关联”。它就是屏幕上这个码，放回可匹配列表最前面，
// 否则刷新或看完明细返回会清掉金额和二维码。优惠以页面上的为准，不从后端恢复。
function keepOwnOrder(orders, linkedOrders, ownOrderId) {
  const own = ownOrderId ? linkedOrders.find(o => o.orderId === ownOrderId && o.isPreCreatedUnpaid) : null
  if (!own) return { orders, linkedOrders }
  return { orders: [{ ...own, miniDiscounts: [] }, ...orders], linkedOrders: linkedOrders.filter(o => o !== own) }
}
// 前天及更早、一直没结账的单：标出开单日期，店员点了才填金额。已付款、挂账等了结的小程序订单不能再收，只能看明细
function formatOlderOrder(item) {
  const order = restaurantOrder.formatMeituanOrder(item)
  if (!order) return null
  return { ...order, openedDay: String(item.orderTime || item.businessDate || '').slice(5, 10), collectable: !order.orderId || order.isPreCreatedUnpaid }
}
// 桌台列表的顺序和下面「选择区域」一样：先区域、再号码，名单里没有的桌放后面；更早没结的单始终在最后（用户 2026-12-31 定按桌号排）
function sortByTable(rows, layout) {
  const rank = r => {
    const at = tableLayout.locate(layout, r.tableNo)
    return at ? [layout.areas.indexOf(at.area), at.number === null ? 0 : layout.numbers[at.area].indexOf(at.number)] : [layout.areas.length, 0]
  }
  return rows.map(r => ({ r, k: [r.older ? 1 : 0, ...rank(r)] }))
    .sort((a, b) => a.k[0] - b.k[0] || a.k[1] - b.k[1] || a.k[2] - b.k[2] || (a.r.tableNo < b.r.tableNo ? -1 : a.r.tableNo > b.r.tableNo ? 1 : a.r.at < b.r.at ? 1 : -1))
    .map(x => x.r)
}
// 桌台格子（用户 2026-12-31 定，照收银机的桌台页）：红色未收款，橙色美团已结账、小程序还没收到钱（翻台前一直显示），黄色小程序已收款、美团还没结账，白色没有未结账单。
// 同一桌有几张单时，只要有没收的就是红色；名单里没有、但有账单的桌补在最后
function buildTiles(pending, settled, layout) {
  const names = []
  for (const area of layout.areas) {
    if (area === '自定义') continue
    if (layout.numbers[area]) layout.numbers[area].forEach(n => names.push(area + n))
    else names.push(area)
  }
  const rows = pending.concat(settled)
  for (const r of rows) { const name = normalizeTableNo(r.tableNo); if (name && !names.includes(name)) names.push(name) }
  const count = { empty: 0, unpaid: 0, mtSettled: 0, paid: 0 }
  const tiles = names.map(name => {
    const mine = r => normalizeTableNo(r.tableNo) === name
    const waiting = pending.filter(mine), unpaid = waiting.filter(r => !r.mtSettled)
    const list = unpaid.length ? unpaid : waiting.length ? waiting : settled.filter(mine)
    const state = unpaid.length ? 'unpaid' : waiting.length ? 'mtSettled' : list.length ? 'paid' : 'empty'
    count[state]++
    return { name, state, orderNos: list.map(r => r.orderNo), amountStr: list.length ? util.showAmount(round2(list.reduce((s, r) => s + r.amount, 0))) : '',
      tag: list.length > 1 ? list.length + ' 张单' : list.length ? list[0].tag : '' }
  })
  return { tiles, tileCount: count }
}
// 美团上还没结账的桌台：没收钱的在前；小程序已经收过、只差在收银机结账的单独一组，免得重复收
const SETTLED = ['已支付', '已挂账', '已招待', '已完成']
function buildTableList(recent, older, today, layout, mtSettled = []) {
  const row = (item, isOlder) => {
    const order = restaurantOrder.formatMeituanOrder(item)
    const at = String(item.orderTime || item.businessDate || '')
    const opened = isOlder ? `${at.slice(5, 10)} 开单，一直未结` : at.slice(0, 10) === today && at.length > 10 ? `${at.slice(11, 16)} 开单` : `${at.slice(5, 10)} 开单`
    const state = order.orderState, settled = SETTLED.includes(state), paid = Number(item.orderPaid) > 0 ? ' ' + util.showAmount(Number(item.orderPaid)) : '款' // 旧后端不返回金额
    const extra = state === '已支付' ? `小程序已收${paid}` : state === '部分支付' ? `小程序已收${paid}，还没收齐` : settled ? state : state === '已关闭' ? '小程序订单已关闭' : ''
    return { orderNo: order.orderNo, tableNo: order.tableNo, amount: Number(order.receivable) || 0, amountStr: order.receivableStr, note: [opened, extra].filter(Boolean).join(' · '),
      tag: state === '已挂账' || state === '已招待' ? state : settled ? '已收款' : state === '部分支付' ? '没收齐' : '未收款',
      older: isOlder, at, settled, orderId: order.orderId, detailOnly: settled || state === '部分支付' || state === '已关闭' }
  }
  // 美团已结账的不能再按美团单匹配出码，点开订单详情去收
  const unpaidRow = o => { const r = row(o, false); return { ...r, mtSettled: true, detailOnly: true, note: r.note + ' · 美团已结账', tag: '美团已结账' } }
  const rows = sortByTable(recent.map(o => row(o, false)).concat(mtSettled.map(unpaidRow), older.map(o => row(o, true))), layout)
  return { pendingTables: rows.filter(r => !r.settled), settledTables: rows.filter(r => r.settled) }
}
// 要出二维码的收款方式；其余（jd 京东收银、cash 现金、staff 店员代付、account 挂账）由 restaurant-collect 组件收
const CHANNELS = [['wechat', '微信收款'], ['alipay', '支付宝收款'], ['jd', '京东收银'], ['cash', '现金'], ['staff', '店员代付'], ['account', '挂账']].map(([key, name]) => ({ key, name }))
const isQr = channel => channel === 'wechat' || channel === 'alipay'
// 码失效后自动换新的次数上限：活不到 RENEW_WINDOW 就又失效的，连续换这么多次就停，等店员手动重新生成
const MAX_RENEW = 3, RENEW_WINDOW = 60000
// 几张单里最早的抓取时间；有一张没有时间就返回空
function capturedAt(rows) {
  const times = rows.map(o => o.capturedAt || '').sort()
  return times[0] || ''
}

Page({
  // 本页只选一桌（data.tables 最多一项），桌号和应付金额都有了立即出码；一单多桌在扫码后的页面加。
  // bill 是顾客应付金额（美团应收减去优惠，店员可改）；issued 是当前这个码记下的金额，空串表示没有码
  // 选好桌号后自动填入这桌美团未结账单的应收（_autoBill 记着自动填的值，店员自己填过、改过就不再覆盖），autoBillNote 是提示
  data: { ...picker.initialData(), pendingTables: [], settledTables: [], tiles: [], tileCount: { empty: 0, unpaid: 0, mtSettled: 0, paid: 0 }, listOpen: true, listLoaded: false, waiting: '', waitSeconds: 0, listSyncedAt: '', listWarning: '', bill: '', billError: false, issued: '', channels: CHANNELS, proxyPay: false, proxyBusy: false, payChannel: 'wechat', sessionId: 0, qr: '', sharing: false, loading: false, message: '', meituanLoading: false, meituanRefreshing: false, meituanOrders: [], meituanLinkedOrders: [], meituanOlderOrders: [], selectedMeituanOrderNo: '', meituanMeta: null, autoBillNote: '', discountExpanded: false, discountType: '', discountAmountInput: '', discountReasonInput: '', discounts: [], originalBill: '', discountTotalStr: '', activeOrderTool: '', giftedDishKeys: {}, toolAmountInput: '', toolReasonInput: '', preOrderId: null, preOrderCode: ''},
  ...picker.methods,
  onLoad() {
    this._version = 0; this._meituanReqId = 0; this._timer = null; this._id = null; this._defaultAllocation = true; this._autoBill = ''; this._meituanOrderNo = ''; this._issuedMeituanOrderNo = ''; this._meituanReceivable = null; this._unpaidAllCache = null; this._preloadInFlight = null; this._olderOrders = []; this._pickedOlder = ''
    this.preloadMeituanUnpaid()
    this.loadTableList()
  },
  onShow() {
    // 从别的页面回来：可能刚收过款，桌台列表重新查
    if (this._hidden) this._unpaidAllCache = null
    this._hidden = false
    // 微信支付弹出、收起也会走到这里：店员正在付款，不能重新出码
    if (this._collecting) return this.keepListFresh()
    this.preloadMeituanUnpaid()
    this.keepListFresh()
    if (!this.data.tables.length) return
    this.loadMeituanUnpaid(this.data.tables[0].tableNo, false, false)
    if (!this._id || (isQr(this.data.payChannel) && !this.data.qr)) return this.create()
    if (isQr(this.data.payChannel)) this.watch()
  },
  onHide() { this.pause() },
  onUnload() { this.pause() },
  // 离开本页后不再出码：没返回的美团查询作废，免得回来后在后台又开始出码，把别的页面刚出的码顶掉
  pause() { this._hidden = true; this._meituanReqId++; this.stop(); this.stopWait(); clearInterval(this._freshTimer); this._freshTimer = null },
  // 页面开着时每分钟更新一次桌台状态，只读采集机已经抓好的数据，不触发抓取
  keepListFresh() {
    clearInterval(this._freshTimer)
    this._freshTimer = setInterval(() => { if (!this.data.waiting) this.preloadMeituanUnpaid() }, 60000)
  },
  // 刷新要等美团抓完（一般半分钟到一分多钟）：界面变灰不能点，按钮从 1 秒开始读秒，完成才恢复（用户 2026-12-31）。
  // which 是点的哪个按钮：list 桌台列表、table 这桌的美团账单
  startWait(which) {
    this.stopWait()
    const start = this._waitStart = Date.now()
    this.setData({ waiting: which, waitSeconds: 1 })
    this._waitTimer = setInterval(() => this.setData({ waitSeconds: Math.floor((Date.now() - start) / 1000) + 1 }), 1000)
    return this._waitToken = {}
  },
  noop() {},
  stopWait() {
    clearInterval(this._waitTimer)
    clearTimeout(this._waitSleep)
    this._waitToken = null
    if (this.data.waiting) this.setData({ waiting: '', waitSeconds: 0 })
  },
  // 后端只等 25 秒。没抓完时每 3 秒查一次：点刷新时正在抓的那一轮，加上自己这一轮，两轮都完成才算刷新好；最多等 90 秒。
  // 单桌刷新传 fresh：这桌的单是点刷新之后抓的就够了，不等别的桌（用户 2027-01-01）
  async waitRounds(token, before, fresh) {
    let last = this.data.listSyncedAt, rounds = last !== before ? 1 : 0
    while (rounds < 2) {
      if (Date.now() - this._waitStart > 90000) {
        this.setData({ listWarning: '美团还没抓完，抓完会自动更新' })
        return
      }
      await this.waitPause()
      if (token !== this._waitToken) return
      this._unpaidAllCache = null
      await this.preloadMeituanUnpaid()
      if (token !== this._waitToken || (fresh && fresh())) return
      if (this.data.listSyncedAt !== last) { last = this.data.listSyncedAt; rounds++ }
    }
  },
  waitPause() { return new Promise(r => { this._waitSleep = setTimeout(r, 3000) }) },
  // 这桌的单是什么时候从美团抓的（几张单取最早的）；没有单，或后端还没给时间，返回空
  tableCapturedAt(tableNo) {
    const norm = normalizeTableNo(tableNo)
    return capturedAt((this._captures || []).filter(o => normalizeTableNo(o.tableNo) === norm && (!o.older || o.orderNo === this._pickedOlder)))
  },
  // 刷新前先记下美团数据当时更新到哪一轮，后面才知道又抓完了几轮
  async syncedNow() {
    if (this._preloadInFlight) await this._preloadInFlight
    this._unpaidAllCache = null
    await this.preloadMeituanUnpaid()
    return this.data.listSyncedAt
  },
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
    if (!this.isSingleTable(area) && this.data.tables.length) this.choose('')
    return picker.methods.areaTap.call(this, e)
  },
  add(tableNo) {
    if (!tableNo || tableNo.length > 30) return wx.showToast({ title: '请输入桌号', icon: 'none' })
    const current = this.data.tables[0]
    if (current && current.tableNo === tableNo && (this.data.loading || this.data.qr)) return
    return this.choose(tableNo)
  },
  billInput(e) {
    const val = e.detail.value.trim()
    this.setData({ bill: val, originalBill: val, discounts: [], discountTotalStr: '', billError: false, autoBillNote: '' })
  },
  // 金额填完（键盘“完成”、失去焦点或点“确定”）：和当前码记的不一样就换码
  billDone() {
    const table = this.data.tables[0]
    if (!table || this.data.bill === this.data.issued) return
    this._renewCount = 0
    return this.choose(table.tableNo)
  },
  toggleDiscountPanel() {
    const next = !this.data.discountExpanded
    if (!next) {
      this.setData({ discountExpanded: false, discountType: '', discountAmountInput: '', discountReasonInput: '' })
    } else {
      this.setData({ discountExpanded: true })
    }
  },
  discountTypeTap(e) {
    const type = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.type
    if (type) this.setData({ discountType: this.data.discountType === type ? '' : type })
  },
  discountAmountInput(e) {
    this.setData({ discountAmountInput: e.detail.value.trim() })
  },
  discountReasonInput(e) {
    this.setData({ discountReasonInput: e.detail.value })
  },
  addDiscount() {
    const type = this.data.discountType
    if (!type) {
      wx.showToast({ title: '请先选择优惠类型', icon: 'none' })
      return
    }
    const amt = Number(this.data.discountAmountInput)
    if (!Number.isFinite(amt) || amt <= 0) {
      wx.showToast({ title: '请输入大于0的优惠金额', icon: 'none' })
      return
    }
    const reason = (this.data.discountReasonInput || '').trim()
    const next = (this.data.discounts || []).concat([{ type, amount: Math.round(amt * 100) / 100, reason }])
    this._applyDiscounts(next)
  },
  removeDiscount(e) {
    const idx = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index)
    const next = (this.data.discounts || []).filter((_, i) => i !== idx)
    this._applyDiscounts(next)
  },
  _applyDiscounts(list) {
    const base = this._discountBase()
    const discounts = tools.rebalance(list, base, this._matchedOrders())
    const discountSum = discounts.reduce((s, d) => s + Number(d.amount || 0), 0)
    const nextBill = Math.max(0, round2(base - discountSum))
    const nextBillStr = Number.isFinite(nextBill) ? String(nextBill) : ''
    const discountTotalStr = discountSum > 0 ? String(round2(discountSum)) : ''
    this.setData({
      originalBill: this.data.originalBill !== undefined && this.data.originalBill !== '' ? this.data.originalBill : String(base),
      discounts,
      giftedDishKeys: buildGiftedDishKeys(discounts),
      discountTotalStr,
      discountType: '',
      discountAmountInput: '',
      discountReasonInput: '',
      activeOrderTool: '',
      toolAmountInput: '',
      toolReasonInput: '',
      bill: nextBillStr,
      billError: false
    })
    const table = this.data.tables[0]
    if (table && nextBillStr !== '') this.choose(table.tableNo)
  },
  toggleDishGift(e) {
    const ds = (e && e.detail) || {}
    const orderNo = String(ds.orderNo || '')
    const idx = ds.idx
    const name = String(ds.name || '').trim()
    const price = Number(ds.price || 0)
    if (!orderNo || orderNo !== this.data.selectedMeituanOrderNo || !Number.isFinite(price) || price <= 0) return
    const key = `dish:${orderNo}:${idx}`
    const current = this.data.discounts || []
    const exists = current.some(d => d && d._key === key)
    const next = exists
      ? current.filter(d => !d || d._key !== key)
      : current.concat([{ type: '餐饮赠菜', amount: round2(price), reason: name, _key: key }])
    this._applyDiscounts(next)
  },
  orderToolTap(e) {
    const tool = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.tool) || ''
    const nextTool = this.data.activeOrderTool === tool ? '' : tool
    this.setData({ activeOrderTool: nextTool, toolAmountInput: '', toolReasonInput: '' })
  },
  toolAmountInput(e) { this.setData({ toolAmountInput: e.detail.value.trim() }) },
  toolReasonInput(e) { this.setData({ toolReasonInput: e.detail.value }) },
  // 打折表格选了一档，或手动改了实减
  rateTableChange(e) {
    const { percent, actual } = e.detail
    let next
    try { next = tools.setRate(this.data.discounts, this._discountBase(), percent, actual, this._matchedOrders()) } catch (err) {
      if (typeof err !== 'string') throw err
      wx.showToast({ title: err, icon: 'none' })
      return
    }
    this._applyDiscounts(next)
  },
  _discountBase() { return this.data.originalBill !== undefined && this.data.originalBill !== '' ? Number(this.data.originalBill) : Number(this.data.bill || 0) },
  _matchedOrders() { return (this.data.meituanOrders || []).filter(o => o.orderNo === this.data.selectedMeituanOrderNo) },
  confirmFullEntertain() {
    const base = this.data.originalBill !== '' ? Number(this.data.originalBill) : Number(this.data.bill || 0)
    const otherSum = (this.data.discounts || []).filter(d => d && d._key !== 'entertain').reduce((s, d) => s + Number(d.amount || 0), 0)
    const remaining = Math.max(0, round2(base - otherSum))
    if (remaining <= 0) {
      wx.showToast({ title: '当前应收已为0', icon: 'none' })
      return
    }
    const reason = (this.data.toolReasonInput || '').trim() || '整单招待'
    const next = (this.data.discounts || []).filter(d => !d || d._key !== 'entertain')
      .concat([{ type: '餐饮招待', amount: remaining, reason, _key: 'entertain' }])
    this._applyDiscounts(next)
  },
  openPreOrderDetail() {
    if (this.data.preOrderId && typeof wx.navigateTo === 'function') {
      wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + this.data.preOrderId })
    }
  },
  confirmPartialEntertain() {
    const amt = Number(this.data.toolAmountInput)
    if (!Number.isFinite(amt) || amt <= 0) {
      wx.showToast({ title: '请输入大于0的招待金额', icon: 'none' })
      return
    }
    const reason = (this.data.toolReasonInput || '').trim()
    const next = (this.data.discounts || []).concat([{ type: '餐饮招待', amount: round2(amt), reason }])
    this._applyDiscounts(next)
  },
  async channelTap(e) {
    const channel = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.channel) || 'wechat'
    if (channel === this.data.payChannel) return
    const table = this.data.tables[0]
    if (!table || !picker.money(this.data.bill)) {
      this.setData({ payChannel: channel })
      return
    }
    // 京东收银、现金、店员代付、挂账不用二维码：收起来，不再盯着顾客扫没扫
    if (!isQr(channel)) {
      this.stop()
      this.setData({ payChannel: channel, qr: '', message: '' })
      return this._id ? this.setData({ loading: false }) : this.create()
    }
    return this.reissue({ payChannel: channel })
  },
  // 他人代付：只在这笔付款上记一下，不换码、不影响订单归谁。店员没动过的按码上原来的显示
  async proxyTap() {
    if (this.data.proxyBusy || this.data.loading || !this._id) return
    const id = this._id, proxyPay = !this.data.proxyPay
    this.setData({ proxyBusy: true })
    try {
      // 问的时候顾客扫了码、或换了码，就不改了
      if (!await confirmProxyPay(proxyPay) || this._id !== id) return
      await api.setProxyPay(id, proxyPay)
      this._proxyTouched = true
      this.setData({ proxyPay })
    } catch (_) {} finally { this.setData({ proxyBusy: false }) }
  },
  // 京东收银、现金、店员代付：收到了，进订单详情（没收齐的那里继续收）；挂账也一样
  collectDone(e) {
    const { orderId, payMethod, remaining } = e.detail
    this._unpaidAllCache = null
    this.stop()
    wx.showToast({ title: payMethod === '挂账' ? '已挂账' : remaining > 0 ? '已收，还差 ¥' + remaining : '已收款', icon: remaining > 0 ? 'none' : 'success' })
    wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + orderId })
  },
  // 店员代付没付成：手填金额的刚建了订单，到这张订单的收款页接着收，免得再建一张；匹配了美团单的留在本页
  collectUnpaid(e) {
    this._unpaidAllCache = null
    if (!this._meituanOrderNo) return wx.redirectTo({ url: '/pages/payment/settle/index?orderId=' + e.detail.orderId })
    return this.create()
  },
  collectBusy(e) { this._collecting = e.detail.busy },
  // 收款方式变了，换一个码。顾客如果刚好已经扫了旧码，按已扫码处理
  async reissue(patch) {
    const table = this.data.tables[0]
    const id = this._id
    this.stop(); const version = this._version
    this._id = null
    this.setData({ ...patch, qr: '', loading: true, message: '正在生成二维码' })
    if (id) {
      try {
        const view = await api.staff(id)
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
    if (tableChanged) {
      this._renewCount = 0
      this._proxyTouched = false
      this._meituanOrderNo = ''
      this._issuedMeituanOrderNo = ''
      this._meituanReceivable = null
      this._olderOrders = []
      this._pickedOlder = ''
    }
    const issued = tableNo && picker.money(bill) ? bill : ''
    const nextData = { tables: tableNo ? [{ tableNo }] : [], ...(tableChanged ? { listOpen: !tableNo } : {}), billError: !!bill && !picker.money(bill),
      issued, qr: '', loading: !!issued, message: issued ? '正在生成二维码' : '' }
    if (dropAuto) Object.assign(nextData, { bill: '', autoBillNote: '' })
    if (tableChanged) Object.assign(nextData, { proxyPay: false, selectedMeituanOrderNo: '', meituanLinkedOrders: [], meituanOlderOrders: [], discountExpanded: false, discountType: '', discounts: [], giftedDishKeys: {}, discountAmountInput: '', discountReasonInput: '', originalBill: '', discountTotalStr: '', activeOrderTool: '', toolAmountInput: '', toolReasonInput: '', preOrderId: null, preOrderCode: '' })
    if (!tableNo) {
      this._meituanReqId++
      Object.assign(nextData, { meituanLoading: false, meituanRefreshing: false, meituanOrders: [], meituanLinkedOrders: [], selectedMeituanOrderNo: '', meituanMeta: null })
    }
    this.setData(nextData)
    if (tableNo && tableChanged) this.loadMeituanUnpaid(tableNo, false, true)
    if (id) {
      try {
        const view = await api.staff(id)
        if (view.stage !== 'waiting_scan' && view.stage !== 'expired') {
          wx.showToast({ title: previous.tableNo === tableNo ? '顾客已扫旧码，应付金额没改成' : '顾客已扫旧码，要换桌请在下一页改', icon: 'none' })
          return this.leave(id, previous.tableNo, view)
        }
      } catch (_) {}
      if (version !== this._version) return
    }
    // 查美团时已经填好金额并出了码的，不再出第二次
    if (tableNo && version === this._version) return this.create()
  },
  tableLayout() { return { areas: this.data.areas, numbers: this.data.tableNumbers } },
  // 桌台名单取到最新的以后，列表按新名单重排
  applyTableList(list) {
    picker.methods.applyTableList.call(this, list)
    if (list) this.setData({ pendingTables: sortByTable(this.data.pendingTables, this.tableLayout()), settledTables: sortByTable(this.data.settledTables, this.tableLayout()) })
    this.showTiles()
  },
  showTiles() { this.setData(buildTiles(this.data.pendingTables, this.data.settledTables, this.tableLayout())) },
  // 点格子：有一张单的和点列表里那一行一样；没账单、或有几张单的，选中这桌再匹配
  tileTap(e) {
    const tile = this.data.tiles.find(t => t.name === e.currentTarget.dataset.name)
    if (!tile) return
    if (tile.orderNos.length === 1) return this.listRowTap({ currentTarget: { dataset: { orderNo: tile.orderNos[0] } } })
    this.setData({ area: '', numbers: [], custom: '' })
    const picked = this.add(tile.name)
    this.scrollToPicked()
    return picked
  },
  // 格子占了大半屏，选好桌后滚到下面的账单和收款码
  scrollToPicked() {
    if (typeof wx.pageScrollTo === 'function') setTimeout(() => wx.pageScrollTo({ selector: '#picked', duration: 300, fail() {} }), 100)
  },
  toggleTableList() { this.setData({ listOpen: !this.data.listOpen }) },
  // 刷新要等比较久，先问一下（用户 2026-12-31）；连点只弹一个
  askRefresh(run) {
    if (this._asking) return
    this._asking = true
    wx.showModal({ title: '确定刷新吗？', content: '要重新从美团抓取，一般要半分钟到一分多钟，完成前不能操作页面。', confirmText: '刷新', cancelText: '取消',
      success: res => { if (res.confirm && !this._hidden) run() }, complete: () => { this._asking = false } })
  },
  askRefreshList() { if (!this.data.waiting) this.askRefresh(() => this.refreshTableList()) },
  askRefreshMeituan() { if (!this.data.waiting) this.askRefresh(() => this.refreshMeituan()) },
  async refreshTableList() {
    if (this.data.waiting) return
    const token = this.startWait('list')
    try {
      const before = await this.syncedNow()
      if (token !== this._waitToken) return
      await this.preloadMeituanUnpaid(true)
      if (token === this._waitToken && this._refreshPending) await this.waitRounds(token, before)
    } finally { if (token === this._waitToken) this.stopWait() }
  },
  // 点列表里的桌：没收钱的选中这桌（后面和点桌号一样），已收的打开订单明细
  listRowTap(e) {
    const { orderNo } = e.currentTarget.dataset
    const row = this.data.pendingTables.concat(this.data.settledTables).find(r => r.orderNo === orderNo)
    if (!row) return
    if (row.detailOnly) return wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + row.orderId })
    if (!row.tableNo) return wx.showToast({ title: '这张美团单没有桌号', icon: 'none' })
    this.setData({ area: '', numbers: [], custom: '' })
    this.scrollToPicked()
    const current = this.data.tables[0]
    if (!current || current.tableNo !== row.tableNo) return this.add(row.tableNo)
    // 已经选着这桌：更早的单直接收，今天的单重新匹配
    this.setData({ listOpen: false })
    if (row.older) return this.pickOlderOrder(e)
    if (this.data.selectedMeituanOrderNo !== orderNo) return this.loadMeituanUnpaid(row.tableNo, false, true)
  },
  async preloadMeituanUnpaid(refresh) {
    if (typeof api.meituanUnpaidAll !== 'function') return
    if (this._preloadInFlight) return this._preloadInFlight
    if (!refresh && this._unpaidAllCache && (Date.now() - this._unpaidAllCache.fetchedAt) < 15000) return
    if (refresh) this._refreshPending = false
    this._preloadInFlight = (async () => {
      try {
        await app.loginPromiseNew
        const res = await api.meituanUnpaidAll(!!refresh)
        if (refresh) this._refreshPending = !!(res && res.refreshPending)
        // 查不到时留着上次的列表，写明没更新
        if (!res || res.collectorOnline === false) {
          this.setData({ listLoaded: true, listWarning: '暂时查不到美团账单' })
          return
        }
        this.setData({ ...buildTableList((res.orders || []).concat(res.linkedOrders || []), res.olderOrders || [], util.formatDate(new Date()), this.tableLayout(), res.settledUnpaidOrders || []),
          listLoaded: true, listSyncedAt: res.lastRoundAt || '', listWarning: res.message || (res.refreshPending ? '' : res.refreshWarning) || '' })
        this.showTiles()
        this._serverNow = res.serverNow || ''
        const capture = older => o => ({ tableNo: o.tableNo, orderNo: o.orderNo, capturedAt: o.capturedAt, older })
        this._captures = [...(res.orders || []).concat(res.linkedOrders || []).map(capture(false)), ...(res.olderOrders || []).map(capture(true))]
        const orders = ((res && res.orders) || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean)
        const linkedOrders = ((res && res.linkedOrders) || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean)
        const meta = {
          collectorOnline: !res || res.collectorOnline !== false,
          waitingLogin: !!(res && res.waitingLogin),
          roundRunning: !!(res && res.roundRunning),
          lastRoundAt: (res && res.lastRoundAt) || '',
          message: (res && res.message) || '',
          refreshWarning: (res && res.refreshWarning) || ''
        }
        this._unpaidAllCache = { fetchedAt: Date.now(), orders, linkedOrders, meta }
      } catch (_) { this.setData({ listLoaded: true, listWarning: '暂时查不到美团账单' }) }
      finally { this._preloadInFlight = null }
    })()
    return this._preloadInFlight
  },
  async loadMeituanUnpaid(tableNo, refresh, promptOnNoMatch) {
    if (!tableNo || typeof api.meituanUnpaid !== 'function') return
    const reqId = ++this._meituanReqId
    let usedCache = false
    // 缓存里没有更早的单，店员选了更早的单时直接查，免得又跳回今天的单
    if (!refresh && !this._pickedOlder && this._unpaidAllCache && (Date.now() - this._unpaidAllCache.fetchedAt) <= 20000 &&
        this._unpaidAllCache.meta && this._unpaidAllCache.meta.collectorOnline) {
      const norm = normalizeTableNo(tableNo)
      const cachedOrders = this._unpaidAllCache.orders.filter(o => normalizeTableNo(o.tableNo) === norm)
      const cachedLinked = this._unpaidAllCache.linkedOrders.filter(o => normalizeTableNo(o.tableNo) === norm)
      if (cachedOrders.length > 0) {
        usedCache = true
        const meta = this._unpaidAllCache.meta
        this.setData({
          meituanOrders: cachedOrders,
          meituanLinkedOrders: cachedLinked,
          meituanMeta: { ...meta, lastRoundAt: this.tableCapturedAt(tableNo) || meta.lastRoundAt },
          meituanLoading: false,
          meituanRefreshing: false
        })
        await this.applyAutoBill(cachedOrders, cachedLinked, null, tableNo, false, meta)
      }
    }
    if (!usedCache) {
      this.setData({ meituanLoading: !refresh, meituanRefreshing: !!refresh })
    }
    try {
      await app.loginPromiseNew
      const res = await api.meituanUnpaid(tableNo, !!refresh)
      if (reqId !== this._meituanReqId) return
      // 美团还没抓完：先不更新这桌，由 refreshMeituan 等抓完再查
      if (refresh) {
        this._refreshPending = !!(res && res.refreshPending)
        if (this._refreshPending) return
        this.stopWait()
      }
      this._olderOrders = ((res && res.olderOrders) || []).map(formatOlderOrder).filter(Boolean)
      const { orders: recentOrders, linkedOrders } = keepOwnOrder(
        ((res && res.orders) || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean),
        ((res && res.linkedOrders) || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean),
        this.data.preOrderId)
      // 店员选中的更早的单接着用；优惠以页面上的为准，不从后端恢复
      const picked = this._olderOrders.find(o => o.orderNo === this._pickedOlder && o.collectable)
      if (!picked) this._pickedOlder = ''
      const orders = picked ? [{ ...picked, miniDiscounts: [] }, ...recentOrders] : recentOrders
      const recentLinkedOrder = res && res.recentLinkedOrder ? restaurantOrder.formatMeituanOrder(res.recentLinkedOrder) : null
      const own = ((res && res.orders) || []).concat((res && res.linkedOrders) || [], picked ? res.olderOrders.filter(o => o.orderNo === picked.orderNo) : [])
      const meituanMeta = {
        collectorOnline: !res || res.collectorOnline !== false,
        waitingLogin: !!(res && res.waitingLogin),
        roundRunning: !!(res && res.roundRunning),
        lastRoundAt: capturedAt(own) || (res && res.lastRoundAt) || '',
        message: (res && res.message) || '',
        refreshWarning: (res && res.refreshWarning) || ''
      }
      this.setData({ meituanOrders: orders, meituanLinkedOrders: linkedOrders, meituanOlderOrders: this._olderOrders.filter(o => o !== picked), meituanMeta, meituanLoading: false, meituanRefreshing: false })
      return this.applyAutoBill(orders, linkedOrders, recentLinkedOrder, tableNo, !!promptOnNoMatch, meituanMeta)
    } catch (_) {
      if (reqId === this._meituanReqId) {
        if (refresh) this.stopWait()
        this.setData({ meituanLoading: false, meituanRefreshing: false, meituanMeta: { collectorOnline: false, message: '暂未获取到美团账单' } })
      }
    }
  },
  // 优先匹配该桌最新 1 张未结账且未关联小程序订单的美团账单。
  applyAutoBill(orders, linkedOrders, recentLinkedOrder, tableNo, promptOnNoMatch, meituanMeta) {
    const bill = this.data.bill
    const unpaid = (orders || []).filter(o => o && o.isUnpaid)
    if (unpaid.length > 0) {
      const latest = unpaid[0]
      this._meituanOrderNo = latest.orderNo
      this._meituanReceivable = typeof latest.receivable === 'number' ? latest.receivable : null
      if ((!bill || bill === this._autoBill) && !(this.data.discounts && this.data.discounts.length)) {
        const restored = (latest.isPreCreatedUnpaid && Array.isArray(latest.miniDiscounts)) ? tools.withKeys(latest.miniDiscounts, [latest]) : []
        const discSum = restored.reduce((s, d) => s + Number(d.amount || 0), 0)
        const amount = discSum > 0 ? String(Math.max(0, round2(Number(latest.receivableInputStr) - discSum))) : latest.receivableInputStr
        this._autoBill = amount
        const autoBillNote = latest.orderNo === this._pickedOlder
          ? `已选 ${latest.openedDay} 开单的美团单 ${latest.orderNo}，已填入应收`
          : unpaid.length > 1
          ? `已优先匹配最新美团未结账单 ${latest.orderNo}（共 ${unpaid.length} 张未匹配）`
          : `已匹配美团未结账单 ${latest.orderNo}，已填入应收`
        this.setData({ bill: amount, originalBill: latest.receivableInputStr, discounts: restored, giftedDishKeys: buildGiftedDishKeys(restored), discountTotalStr: discSum > 0 ? String(round2(discSum)) : '', billError: false, autoBillNote, selectedMeituanOrderNo: latest.orderNo, preOrderId: latest.orderId || null, preOrderCode: latest.orderCode || '' })
        if (amount !== bill || (this.data.issued && this._issuedMeituanOrderNo !== latest.orderNo)) {
          return this.choose(tableNo || (this.data.tables[0] && this.data.tables[0].tableNo) || '')
        }
        return
      }
      this.setData({ selectedMeituanOrderNo: latest.orderNo })
      if (this.data.issued && this._issuedMeituanOrderNo !== latest.orderNo) {
        return this.choose(tableNo || (this.data.tables[0] && this.data.tables[0].tableNo) || '')
      }
      return
    }
    this._meituanOrderNo = ''
    const patch = { selectedMeituanOrderNo: '' }
    if (!bill || bill === this._autoBill) {
      this._autoBill = ''
      Object.assign(patch, { bill: '', originalBill: '', discountExpanded: false, discountType: '', discounts: [], discountTotalStr: '', billError: false, autoBillNote: '' })
    }
    this.setData(patch)
    if (bill && bill === this.data.issued && patch.bill === '') {
      this.choose(tableNo || (this.data.tables[0] && this.data.tables[0].tableNo) || '')
    }
    if (promptOnNoMatch && meituanMeta && meituanMeta.collectorOnline && !meituanMeta.waitingLogin) {
      this.promptNoMatch(tableNo || (this.data.tables[0] && this.data.tables[0].tableNo) || '', linkedOrders, recentLinkedOrder)
    }
  },
  // 点了一张更早的未结单：当成这桌要收的单，填金额、出码（已建过小程序订单的沿用原单和原优惠）
  pickOlderOrder(e) {
    const orderNo = String((e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.orderNo) || '')
    const order = this._olderOrders.find(o => o.orderNo === orderNo && o.collectable)
    const table = this.data.tables[0]
    if (!order || !table) return
    const recent = this.data.meituanOrders.filter(o => o.orderNo !== this._pickedOlder)
    this._pickedOlder = orderNo
    this._autoBill = ''
    const orders = [order, ...recent]
    this.setData({ meituanOrders: orders, meituanOlderOrders: this._olderOrders.filter(o => o !== order), bill: '', originalBill: '', discounts: [], giftedDishKeys: {}, discountTotalStr: '', activeOrderTool: '', toolAmountInput: '', toolReasonInput: '' })
    return this.applyAutoBill(orders, this.data.meituanLinkedOrders, null, table.tableNo, false, this.data.meituanMeta)
  },
  promptNoMatch(tableNo, linkedOrders, recentLinkedOrder) {
    // 更早的未结单已经列在页面上；只有一张时直接问要不要收
    const older = this._olderOrders
    if (older.length && !(linkedOrders && linkedOrders.length)) {
      if (older.length > 1 || !older[0].collectable || typeof wx.showModal !== 'function') return
      const order = older[0]
      wx.showModal({
        title: '这桌有以前未结的单',
        content: `美团单 ${order.orderNo} 是 ${order.openedDay} 开的，一直没有结账，应收 ${order.receivableStr}。\n要收这一单吗？`,
        confirmText: '收这一单',
        cancelText: '不收',
        success: res => {
          const current = this.data.tables[0]
          if (res && res.confirm && current && current.tableNo === tableNo) this.pickOlderOrder({ currentTarget: { dataset: { orderNo: order.orderNo } } })
        }
      })
      return
    }
    const lastRoundAt = (this.data.meituanMeta && this.data.meituanMeta.lastRoundAt) || ''
    const linked = (linkedOrders && linkedOrders[0]) || null
    const target = linked || recentLinkedOrder || null
    if (target && target.orderId && typeof wx.showModal === 'function') {
      const codeText = target.orderCode || ('#' + target.orderId)
      // 已支付、已挂账、已招待、已完成、已关闭的算了结；旧后端不返回状态时按原来的说法
      const state = target.orderState || ''
      const settled = !!state && !['未支付', '部分支付'].includes(state)
      const meituan = linked ? `美团单 ${target.orderNo} 还没有结账` : `美团单 ${target.orderNo} ${target.statusName}`
      const title = settled ? `该桌订单${state}` : linked ? '该桌已关联小程序订单' : '该桌未匹配到新的美团订单'
      const head = state ? `桌号【${tableNo}】的小程序订单 ${codeText} ${settled ? state : '还是' + state}`
        : `桌号【${tableNo}】已关联小程序订单 ${codeText}`
      wx.showModal({
        title,
        content: `${head}（${meituan}，应收 ${target.receivableStr}）。\n是否查看该订单明细？`,
        confirmText: '查看明细',
        cancelText: '取消',
        success: res => {
          if (res && res.confirm && typeof wx.navigateTo === 'function') {
            wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + target.orderId })
          }
        }
      })
      return
    }
    if (typeof wx.showModal === 'function') {
      wx.showModal({
        title: '这桌没有待结账的单',
        content: `桌号【${tableNo}】在美团没有待结账的单${lastRoundAt ? `（数据更新到 ${lastRoundAt}）` : ''}。刚开单或刚转台的可能还没更新，可先刷新重试，或手动填写应付金额继续收款。`,
        confirmText: '刷新重试',
        cancelText: '手动填金额',
        success: res => {
          if (res && res.confirm) this.refreshMeituan()
        }
      })
    }
  },
  openLinkedOrder(e) {
    const orderId = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.orderId
    if (!orderId || typeof wx.navigateTo !== 'function') return
    wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + orderId })
  },
  async refreshMeituan() {
    const table = this.data.tables[0]
    if (!table || this.data.waiting) return
    const token = this.startWait('table')
    this._refreshPending = false
    try {
      const before = await this.syncedNow()
      if (token !== this._waitToken) return
      const since = this._serverNow
      const fresh = () => !!since && this.tableCapturedAt(table.tableNo) > since
      let asked = false
      const ask = this.loadMeituanUnpaid(table.tableNo, true, true).then(() => { asked = true })
      // 后端要等整轮抓完才回，这桌可能早就抓到了：边等边查
      while (since && !asked && !fresh()) {
        await Promise.race([ask, this.waitPause()])
        if (token !== this._waitToken) return
        if (asked) break
        this._unpaidAllCache = null
        await this.preloadMeituanUnpaid()
        if (token !== this._waitToken) return
      }
      if (!fresh()) {
        await ask
        if (token !== this._waitToken || !this._refreshPending) return
        await this.waitRounds(token, before, fresh)
      }
      if (token !== this._waitToken) return
      this.stopWait()
      await this.loadMeituanUnpaid(table.tableNo, false, true)
    } finally { if (token === this._waitToken) this.stopWait() }
  },
  fillMeituanBill(e) {
    const ds = (e && e.detail) || {}
    const amount = String(ds.amount || '').trim()
    const orderNo = String(ds.orderNo || '').trim()
    if (!picker.money(amount)) return
    this._meituanOrderNo = orderNo
    this._autoBill = amount
    // 改选了今天的单：更早那张放回下面的列表
    if (this._pickedOlder && orderNo !== this._pickedOlder) {
      this.setData({ meituanOrders: this.data.meituanOrders.filter(o => o.orderNo !== this._pickedOlder), meituanOlderOrders: this._olderOrders })
      this._pickedOlder = ''
    }
    this.setData({
      bill: amount,
      originalBill: amount,
      discounts: [],
      giftedDishKeys: {},
      discountTotalStr: '',
      activeOrderTool: '',
     
      billError: false,
      selectedMeituanOrderNo: orderNo,
      autoBillNote: orderNo ? `已切换匹配美团单 ${orderNo}` : ''
    })
    const table = this.data.tables[0]
    if (table && (amount !== this.data.issued || orderNo !== this._issuedMeituanOrderNo)) {
      return this.choose(table.tableNo)
    }
  },
  async create() {
    const table = this.data.tables[0]
    if (!table || this._hidden) return
    this.stop(); const version = this._version
    this._id = null
    const bill = this.data.bill
    if (!picker.money(bill)) { this.setData({ issued: '', qr: '', loading: false, message: '' }); return }
    this._issuedMeituanOrderNo = this._meituanOrderNo || ''
    const channel = this.data.payChannel, qrPay = isQr(channel)
    this.setData({ issued: bill, qr: '', sessionId: 0, loading: true, message: qrPay ? '正在生成二维码' : '' })
    try {
      await app.loginPromiseNew
      const view = await api.create(selectionOf(table.tableNo), 'first', Number(bill), qrPay ? channel : 'wechat', this._meituanOrderNo || undefined, serializeDiscounts(this.data.discounts), this._meituanReceivable)
      // 选桌时会连着出两次码，前一次即使作废，建好的也是本页的单：先记下来，免得接着查美团时误报“已关联”
      const current = this.data.tables[0]
      if (view && view.orderId && current && current.tableNo === table.tableNo) this.setData({ preOrderId: view.orderId, preOrderCode: view.orderCode || '' })
      if (version !== this._version) return
      this._id = view.id
      this._issuedAt = Date.now()
      this._neverExpires = !!view.neverExpires
      this._code = view.code
      this.setData({ sessionId: view.id })
      if (!qrPay) {
        if (view.orderId) this._unpaidAllCache = null
        this.setData({ loading: false, preOrderId: view.orderId || null, preOrderCode: view.orderCode || '' })
        return
      }
      // 换了新码（改金额、换微信支付宝），店员勾过的带过去，记好了再显示二维码
      if (this._proxyTouched && !!view.proxyPay !== this.data.proxyPay) await api.setProxyPay(view.id, this.data.proxyPay)
      else this.setData({ proxyPay: !!view.proxyPay })
      if (version !== this._version) return
      const url = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(view.qrText)
      const qr = localQrImage.isLocalUrl(url) ? await localQrImage.load(url) : url
      if (version !== this._version) return
      const msg = `请顾客用${this.data.payChannel === 'alipay' ? '支付宝' : '微信'}扫码，支付成功后自动打开订单详情`
      if (view && view.orderId) this._unpaidAllCache = null
      this.setData({ qr, loading: false, message: msg, preOrderId: view.orderId || null, preOrderCode: view.orderCode || '' })
      if (this.data.payChannel !== 'alipay') cover.warm(this, this._coverInfo())
      this._timer = setInterval(() => this.poll(version), 1500)
    } catch (err) { if (version === this._version) this.setData({ loading: false, message: typeof err === 'string' && err ? err : qrPay ? '出码失败，请重新生成' : '没有准备好，请重试' }) } // 后端拦下的原因留在页面上，提示框一闪就没了
  },
  async poll(version) {
    try {
      const view = await api.staff(this._id)
      if (version !== this._version) return
      if (view.stage === 'expired') { await this.renew(); return }
      if (view.stage !== 'waiting_scan') await this.leave(this._id, this.data.tables[0].tableNo, view)
    } catch (_) {}
  },
  // 码失效了：多半是美团应收变了，先重新查应收再出码，照旧的应收出会马上又失效
  async renew() {
    const table = this.data.tables[0]
    if (!table || this._hidden) return
    this.stop(); const version = this._version
    this._id = null
    if (Date.now() - (this._issuedAt || 0) > RENEW_WINDOW) this._renewCount = 0
    this._renewCount = (this._renewCount || 0) + 1
    if (this._renewCount > MAX_RENEW) {
      this.setData({ qr: '', loading: false, message: '二维码连续失效，已停止自动生成。请核对应付金额，再点「重新生成二维码」' })
      return
    }
    this.setData({ qr: '', loading: true, message: '正在重新生成二维码' })
    this._unpaidAllCache = null
    const before = this._meituanReceivable
    await this.loadMeituanUnpaid(table.tableNo, false, false)
    // 应付跟着应收变了的，上面已经重新出过码
    if (version !== this._version) return
    const now = this._meituanReceivable
    if (typeof before === 'number' && typeof now === 'number' && before !== now) {
      this.setData({ autoBillNote: `美团应收已从 ¥${before} 变为 ¥${now}，请核对应付金额` })
    }
    return this.create()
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
  async refresh() {
    this._renewCount = 0
    return this.renew()
  },
  // 微信收款：把付款页做成小程序卡片发给顾客。没建订单的码 2 分钟就失效，点按钮时让后端延长到 24 小时
  sendCard() {
    if (!this._id || this._neverExpires) return
    return api.share(this._id).catch(() => wx.showModal({ title: '卡片可能很快失效', content: '延长有效期没有成功，请重新生成后再发一次。', showCancel: false }))
  },
  onShareAppMessage(res) {
    if (!res || res.from !== 'button' || !this.data.qr || !this._code) return homeCard()
    return cover.withCover(this, payCard({ type: '餐饮', amount: this.data.issued, code: this._code }), this._coverInfo())
  },
  // 卡片封面：桌号、匹配到的美团单菜品、优惠；没匹配到美团单的只有桌号和金额
  _coverInfo() {
    const { tables, discounts, issued, giftedDishKeys, discountTotalStr } = this.data
    const lines = []
    this._matchedOrders().forEach(order => (order.dishes || []).filter(d => !d.isReturned).forEach(d => {
      const gift = d.isGift || giftedDishKeys[order.orderNo + ':' + d.idx]
      lines.push({ name: d.name + (gift ? '（赠）' : ''), right: (d.count ? '×' + d.count + '  ' : '') + util.showAmount(d.totalPrice || 0) })
    }))
    if (!lines.length) lines.push({ name: '餐饮消费', right: util.showAmount(issued) })
    return { type: '餐饮', table: tables[0] ? tables[0].tableNo : '', date: util.formatDate(new Date()), code: this.data.preOrderCode, lines, amount: Number(issued),
      notes: discounts.length && discountTotalStr ? ['已优惠 ' + util.showAmount(discountTotalStr)] : [] }
  },
  // 支付宝收款、顾客不在现场：把二维码图片发到微信。没建订单的码 2 分钟就失效，先让后端延长到 24 小时，没延长成就不分享
  async shareQr() {
    const id = this._id, qr = this.data.qr
    if (!id || !qr || this.data.sharing) return
    this.setData({ sharing: true })
    try {
      if (!this._neverExpires) await api.share(id)
      // 等的时候换了桌号、金额或收款方式，手里这张已经不是当前的码
      if (this._id === id && this.data.qr === qr) localQrImage.share(qr)
    } catch (_) {} finally { this.setData({ sharing: false }) }
  },
  imageError() { this.setData({ qr: '', message: '二维码加载失败，请重新生成' }) }
})
