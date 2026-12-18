const app = getApp()
const util = require('../../../utils/util.js')
const data = require('../../../utils/data.js')
const restaurantOrder = require('../../../utils/restaurant_order.js')

Page({
  data: { staff: null, orders: [], total: 0, page: 1, pageSize: 50, totalPages: 0, isTest: false, isEntertain: null, hasGift: null, hasVoucher: null, onAccountStatus: null, haveDiscount: null, querying: false, startDate: '', endDate: '', summary: { charge: '暂不可用', discount: '暂不可用', entertain: '暂不可用', earned: '暂不可用', refunded: '暂不可用', balance: '暂不可用', onAccountUnsettled: '¥0.00' }, meituanExpanded: {}, meituanLoading: {}, meituanDetails: {}, meituanErrors: {} },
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
  async getData(page, pageSize) {
    if (this.data.querying) return
    this.setData({ querying: true })
    try {
      const result = await data.getRentOrdersByStaffPagedPromise(
        null, '多呆一会儿吧', null, null, '餐饮', this.data.startDate, this.data.endDate,
        null, this.data.isTest, this.data.isEntertain, null, null, this.data.haveDiscount, null,
        app.globalData.sessionKey, null, null, null, null, null, null, null, null, null, null, page, pageSize,
        null, null, null, this.data.hasGift, this.data.hasVoucher, null, this.data.onAccountStatus)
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
  onPagerChange(e) { return this.getData(e.detail.page, e.detail.pageSize) },
  noop() {},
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
  gotoDetail(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (Number.isSafeInteger(id) && id > 0) wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + id })
  }
})
