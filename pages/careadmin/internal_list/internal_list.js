const app = getApp();
const util = require('../../../utils/util.js');
Page({
  data: { items: [], total: 0, pending: 0, completed: 0, staffStats: [], loading: false, page: 1 },
  async onShow() {
    await app.loginPromiseNew;
    this.setData({ page: 1 });
    await this.load();
  },
  async load() {
    if (this.data.loading) return;
    this.setData({ loading: true });
    try {
      const result = await util.performWebRequest(app.globalData.requestPrefix + 'InternalCare/List?sessionKey=' + encodeURIComponent(app.globalData.sessionKey) + '&page=' + this.data.page);
      this.setData({ items: this.data.page === 1 ? result.items : this.data.items.concat(result.items), total: result.total,
        pending: result.total - result.completed, completed: result.completed, staffStats: result.staffStats });
    } catch (e) {} finally { this.setData({ loading: false }); }
  },
  more() { if (this.data.items.length < this.data.total && !this.data.loading) { this.setData({ page: this.data.page + 1 }); this.load(); } },
  create() { wx.navigateTo({ url: '/pages/careadmin/internal_create/internal_create' }); },
  detail(e) { wx.navigateTo({ url: '/pages/admin/care/care_order_detail/care_order_detail?orderId=' + e.currentTarget.dataset.order + '&careId=' + e.currentTarget.dataset.id }); }
});
