const app = getApp();
const util = require('../../../utils/util.js');
const data = require('../../../utils/data.js');
const careOrderRows = require('../../../utils/care_order_rows.js');

function batchRow(batch) {
  const cares = batch.cares || [];
  const rows = careOrderRows.buildCareRows(cares, data.IMAGE_HOST);
  const boards = rows.map((row, i) => ({ ...row, serials: cares[i].serials,
    statusLabel: cares[i].status || '未开始',
    tasks: cares[i].tasks || [] }));
  const completed = boards.filter(row => row.statusLabel === '已完成').length;
  const cancelled = boards.filter(row => row.statusLabel === '已取消').length;
  return { ...batch, boards, expanded: false,
    dateStr: String(batch.create_date || '').replace('T', ' ').slice(0, 19),
    statusLabel: cancelled === boards.length && boards.length ? '已取消' :
      completed + cancelled === boards.length && boards.length ? '已完成' :
      boards.some(row => row.statusLabel !== '未开始') ? '进行中' : '未开始' };
}

Page({
  data: { items: [], total: 0, batchTotal: 0, pending: 0, completed: 0, cancelled: 0, staffStats: [], loading: false, page: 1,
    startDate: '2015-10-15', endDate: util.formatDate(new Date()), shop: '', status: '全部',
    statuses: ['全部', '未开始', '进行中', '已完成', '已取消'] },
  async onShow() {
    await app.loginPromiseNew;
    if (!this._appliedFilters) this._appliedFilters = this.filters();
    this.setData({ page: 1 });
    await this.load();
  },
  async load() {
    if (this.data.loading) return;
    const page = this.data.page;
    this.setData({ loading: true });
    try {
      const f = this._appliedFilters || this.filters();
      const params = ['sessionKey=' + encodeURIComponent(app.globalData.sessionKey), 'startDate=' + encodeURIComponent(f.startDate),
        'endDate=' + encodeURIComponent(f.endDate), 'shop=' + encodeURIComponent(f.shop), 'status=' + encodeURIComponent(f.status), 'page=' + page];
      const result = await util.performWebRequest(app.globalData.requestPrefix + 'InternalCare/ListBatches?' + params.join('&'));
      const items = (result.items || []).map(batchRow);
      this.setData({ items: page === 1 ? items : this.data.items.concat(items), total: result.total,
        batchTotal: result.batchTotal, pending: result.total - result.completed - (result.cancelled || 0),
        completed: result.completed, cancelled: result.cancelled || 0, staffStats: result.staffStats || [] });
    } catch (e) {
      if (page > 1) this.setData({ page: page - 1 });
      wx.showToast({ title: '加载失败，请重试', icon: 'none' });
    } finally { this.setData({ loading: false }); }
  },
  filters() { return { startDate: this.data.startDate, endDate: this.data.endDate, shop: this.data.shop, status: this.data.status }; },
  shopSelected(e) { this.setData({ shop: e.detail.shop || '' }); },
  onDateRangeChange(e) { this.setData({ startDate: e.detail.startDate, endDate: e.detail.endDate }); },
  selectStatus(e) { this.setData({ status: e.currentTarget.dataset.value }); },
  query() {
    if (this.data.loading) return;
    if (!this.data.startDate || !this.data.endDate || this.data.startDate > this.data.endDate) {
      wx.showToast({ title: '请选择有效的日期范围', icon: 'none' });
      return;
    }
    this._appliedFilters = this.filters();
    this.setData({ page: 1 });
    this.load();
  },
  more() { if (this.data.items.length < this.data.batchTotal && !this.data.loading) { this.setData({ page: this.data.page + 1 }); this.load(); } },
  toggleBatch(e) {
    const i = Number(e.currentTarget.dataset.index);
    if (this.data.items[i]) this.setData({ [`items[${i}].expanded`]: !this.data.items[i].expanded });
  },
  preview(e) {
    const { index, board } = e.currentTarget.dataset;
    const item = this.data.items[index];
    const row = item && item.boards[board];
    if (row && row.photos.length) wx.previewImage({ current: row.photos[0], urls: row.photos });
  },
  create() { wx.navigateTo({ url: '/pages/careadmin/internal_create/internal_create' }); },
  batchDetail(e) { wx.navigateTo({ url: '/pages/admin/care/care_order_detail/care_order_detail?orderId=' + e.currentTarget.dataset.order }); },
  detail(e) { wx.navigateTo({ url: '/pages/admin/care/care_order_detail/care_order_detail?orderId=' + e.currentTarget.dataset.order + '&careId=' + e.currentTarget.dataset.id }); }
});
