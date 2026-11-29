const app = getApp()
const util = require('../../../utils/util.js')
const data = require('../../../utils/data.js')
const restaurantOrder = require('../../../utils/restaurant_order.js')

Page({
  data: { staff: null, orders: [], total: 0, page: 1, pageSize: 50, totalPages: 0, isTest: false, isEntertain: null, querying: false, startDate: '', endDate: '', summary: { charge: '暂不可用', discount: '暂不可用', entertain: '暂不可用', earned: '暂不可用', refunded: '暂不可用', balance: '暂不可用' } },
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
  async getData(page, pageSize) {
    if (this.data.querying) return
    this.setData({ querying: true })
    try {
      const result = await data.getRentOrdersByStaffPagedPromise(
        null, '多呆一会儿吧', null, null, '餐饮', this.data.startDate, this.data.endDate,
        null, this.data.isTest, this.data.isEntertain, null, null, null, null,
        app.globalData.sessionKey, null, null, null, null, null, null, null, null, null, null, page, pageSize)
      this.renderOrders(result.items || [], result.total || 0, page, pageSize, result)
    } catch (err) {
      wx.showToast({ title: '订单查询失败，请重试', icon: 'none' })
    } finally { this.setData({ querying: false }) }
  },
  renderOrders(orders, total, page, pageSize, result = {}) {
    const money = value => value == null || !Number.isFinite(Number(value)) ? '暂不可用' : util.showAmount(value)
    const summary = { charge: money(result.restaurantTotalAmount), discount: money(result.restaurantDiscountAmount),
      entertain: money(result.restaurantEntertainAmount), earned: money(result.restaurantPaidAmount),
      refunded: money(result.restaurantRefundAmount), balance: money(result.restaurantBalanceAmount) }
    this.setData({ orders: orders.map(restaurantOrder.display), total, page, pageSize, totalPages: Math.ceil(total / pageSize), summary })
  },
  query() { return this.getData(1, this.data.pageSize) },
  onPagerChange(e) { return this.getData(e.detail.page, e.detail.pageSize) },
  gotoDetail(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (Number.isSafeInteger(id) && id > 0) wx.navigateTo({ url: '/pages/restaurant/order_detail/index?id=' + id })
  }
})
