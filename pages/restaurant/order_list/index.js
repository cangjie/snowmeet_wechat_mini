const app = getApp()
const util = require('../../../utils/util.js')
const data = require('../../../utils/data.js')
const restaurantOrder = require('../../../utils/restaurant_order.js')
const emptyDishSummary = () => ({ show: false, loading: false, progress: '', failed: 0, error: false, result: null })

Page({
  data: { staff: null, orders: [], total: 0, page: 1, pageSize: 50, totalPages: 0, isTest: false, isEntertain: null, hasGift: null, hasVoucher: null, onAccountStatus: null, haveDiscount: null, querying: false, startDate: '', endDate: '', summary: { charge: '暂不可用', discount: '暂不可用', entertain: '暂不可用', earned: '暂不可用', refunded: '暂不可用', balance: '暂不可用', onAccountUnsettled: '¥0.00' }, meituanExpanded: {}, meituanLoading: {}, meituanDetails: {}, meituanErrors: {}, paymentPopup: { show: false }, dishSummary: emptyDishSummary() },
  onLoad() {
    const today = util.formatDate(new Date())
    this.setData({ startDate: today, endDate: today })
  },
  async onShow() {
    await app.loginPromiseNew
    this.setData({ staff: app.globalData.staff })
    return this.getData(this.data.page, this.data.pageSize)
  },
  onDateRangeChange(e) { this.setData({ startDate: e.detail.startDate, endDate: e.detail.endDate }) },
  onTestChange(e) {
    const value = e.detail.value
    this.setData({ isTest: value === 'all' ? null : value === 'true' })
  },
  onEntertainChange(e) {
    const value = e.detail.value
    this.setData({ isEntertain: value === 'all' ? null : value === 'true' })
  },
  onGiftChange(e) {
    const value = e.detail.value
    this.setData({ hasGift: value === 'all' ? null : value === 'true' })
  },
  onVoucherChange(e) {
    const value = e.detail.value
    this.setData({ hasVoucher: value === 'all' ? null : value === 'true' })
  },
  onAccountStatusChange(e) {
    const value = e.detail.value
    this.setData({ onAccountStatus: value === 'all' ? null : value })
  },
  onDiscountChange(e) {
    const value = e.detail.value
    this.setData({ haveDiscount: value === 'all' ? null : value === 'true' })
  },
  fetchOrders(filter, page, pageSize) {
    return data.getRentOrdersByStaffPagedPromise(
      null, '多呆一会儿吧', null, null, '餐饮', filter.startDate, filter.endDate,
      null, filter.isTest, filter.isEntertain, null, null, filter.haveDiscount, null,
      app.globalData.sessionKey, null, null, null, null, null, null, null, null, null, null, page, pageSize,
      null, null, null, filter.hasGift, filter.hasVoucher, null, filter.onAccountStatus)
  },
  // paging：只是翻页，条件没变的话菜品汇总还有效
  async getData(page, pageSize, paging) {
    if (this.data.querying) return
    this.setData({ querying: true })
    try {
      const { startDate, endDate, isTest, isEntertain, haveDiscount, hasGift, hasVoucher, onAccountStatus } = this.data
      const filter = { startDate, endDate, isTest, isEntertain, haveDiscount, hasGift, hasVoucher, onAccountStatus }
      const result = await this.fetchOrders(filter, page, pageSize)
      if (!paging || JSON.stringify(filter) !== JSON.stringify(this._filter)) this.resetDishSummary()
      this._filter = filter // 汇总按查出当前列表的条件算，不看之后改了还没点查询的
      this.renderOrders(result.items || [], result.total || 0, page, pageSize, result)
    } catch (err) {
      wx.showToast({ title: '订单查询失败，请重试', icon: 'none' })
    } finally { this.setData({ querying: false }) }
  },
  renderOrders(orders, total, page, pageSize, result = {}) {
    const money = value => value == null || !Number.isFinite(Number(value)) ? '暂不可用' : util.showAmount(value)
    const summary = { charge: money(result.restaurantTotalAmount), discount: money(result.restaurantDiscountAmount),
      entertain: money(result.restaurantEntertainAmount), earned: money(result.restaurantPaidAmount),
      refunded: money(result.restaurantRefundAmount), balance: money(result.restaurantBalanceAmount),
      onAccountUnsettled: money(result.restaurantOnAccountUnsettledAmount ?? 0) }
    this.setData({ orders: orders.map(restaurantOrder.display), total, page, pageSize, totalPages: Math.ceil(total / pageSize), summary,
      meituanExpanded: {}, meituanLoading: {}, meituanDetails: {}, meituanErrors: {} })
  },
  query() { return this.getData(1, this.data.pageSize) },
  onPagerChange(e) { return this.getData(e.detail.page, e.detail.pageSize, true) },
  noop() {},
  resetDishSummary() {
    this._dishSummaryRun = (this._dishSummaryRun || 0) + 1
    this._dishDetails = {}
    this.setData({ dishSummary: emptyDishSummary() })
  },
  toggleDishSummary() {
    const { show, loading, result, failed } = this.data.dishSummary
    this.setData({ 'dishSummary.show': !show })
    if (!show && !loading && (!result || failed)) return this.loadDishSummary()
  },
  // 菜品汇总：算整个查询结果，不只当前页。列表不带菜品，逐单读美团明细（读过的不重复读），重新查询后作废
  async loadDishSummary() {
    if (this.data.dishSummary.loading) return
    const run = this._dishSummaryRun = (this._dishSummaryRun || 0) + 1
    const stale = () => run !== this._dishSummaryRun
    const details = this._dishDetails || (this._dishDetails = {})
    const { orders, total } = this.data
    this.setData({ dishSummary: { show: true, loading: true, progress: '', failed: 0, error: false, result: null } })
    let all = orders
    if (total > orders.length) {
      try {
        // 多取一些，免得查询之后又来了新单
        all = ((await this.fetchOrders(this._filter, 1, total + 50)).items || []).map(restaurantOrder.display)
        if (all.length < total) throw new Error('订单没有取全')
      } catch (_) {
        if (!stale()) this.setData({ 'dishSummary.loading': false, 'dishSummary.error': true })
        return
      }
      if (stale()) return
    }
    const ids = all.filter(o => o.meituanLinked).map(o => o.id)
    const pending = ids.filter(id => !details[id])
    const todo = pending.length
    let done = 0, failed = 0
    const showProgress = () => this.setData({ 'dishSummary.progress': `${done}/${todo}` })
    showProgress()
    const worker = async () => {
      while (pending.length && !stale()) {
        const id = pending.shift()
        try {
          const raw = await data.getRestaurantMeituanOrdersPromise(id, app.globalData.sessionKey)
          details[id] = (raw || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean)
        } catch (_) { failed++ }
        done++
        if (!stale()) showProgress()
      }
    }
    await Promise.all(Array.from({ length: 6 }, worker)) // 小程序同时最多 10 个请求，留几个给别的操作
    if (stale()) return
    this.setData({ 'dishSummary.loading': false, 'dishSummary.failed': failed,
      'dishSummary.result': restaurantOrder.summarizeDishes(ids.flatMap(id => details[id] || [])) })
  },
  async onToggleMeituan(e) {
    const id = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id)
    if (!Number.isSafeInteger(id) || id <= 0) return
    if (this.data.meituanExpanded[id]) {
      this.setData({ ['meituanExpanded.' + id]: false })
      return
    }
    this.setData({ ['meituanExpanded.' + id]: true })
    if (this.data.meituanDetails[id] || this.data.meituanLoading[id]) return
    return this.loadMeituanDetail(id)
  },
  async onRetryMeituan(e) {
    const id = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.id)
    if (!Number.isSafeInteger(id) || id <= 0 || this.data.meituanLoading[id]) return
    return this.loadMeituanDetail(id)
  },
  async loadMeituanDetail(id) {
    if (!data.getRestaurantMeituanOrdersPromise) return
    this.setData({ ['meituanLoading.' + id]: true, ['meituanErrors.' + id]: '' })
    try {
      const raw = await data.getRestaurantMeituanOrdersPromise(id, app.globalData.sessionKey)
      const list = (raw || []).map(restaurantOrder.formatMeituanOrder).filter(Boolean)
      this.setData({ ['meituanDetails.' + id]: list, ['meituanLoading.' + id]: false })
    } catch (_) {
      this.setData({ ['meituanLoading.' + id]: false, ['meituanErrors.' + id]: '美团明细加载失败，点击重试' })
    }
  },
  openPayments(e) {
    const order = this.data.orders.find(o => o.id === Number(e.currentTarget.dataset.id))
    if (!order) return
    this.setData({ paymentPopup: { show: true, code: order.code || '#' + order.id, table: order.tableNoStr, rows: order.paymentTimeline,
      paid: order.paidAmountStr, refunded: order.refundAmountStr, surplus: order.surplusAmountStr } })
  },
  closePayments() { this.setData({ 'paymentPopup.show': false }) },
  gotoDetail(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (Number.isSafeInteger(id) && id > 0) wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + id })
  }
})
