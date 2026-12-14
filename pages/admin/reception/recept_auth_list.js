// pages/admin/reception/recept_auth_list.js
// 【接待】接待授权（对应旧版 pages/admin/recept/recept_auth_list）：
//   普通店员在扫码接待页输会员手机号进入时，要店长在这里点「授权」，店员那边查到授权后进入顾客信息页。
//   只有店长及以上（title_level >= 200）能授权；页面显示时每 5 秒刷新一次，新提交的申请会自动出现。
// 后端依赖（SnowmeetApi QrCodeController）：GetTodayAuthCellList / GiveAuth
const app = getApp();
const data = require('../../../utils/data.js');

const REFRESH_INTERVAL = 5000;

function pad(n) {
  return n < 10 ? '0' + n : '' + n;
}

Page({
  data: {
    isManager: false,
    loaded: false,
    authList: [],
    refundApprovals: [],
    refundLoaded: false,
    refundLoadFailed: false,
    approvingId: 0,
  },

  onLoad() {
    this._timer = null;
  },

  onShow() {
    Promise.resolve(app.loginPromiseNew).then(() => {
      const staff = app.globalData.staff;
      const isManager = !!staff && staff.title_level >= 200;
      this.setData({ isManager });
      if (!isManager) return;
      this.getData();
      this.getRefundApprovals();
      this._stopTimer();
      this._timer = setInterval(() => { this.getData(); this.getRefundApprovals(); }, REFRESH_INTERVAL);
    });
  },

  onHide() {
    this._stopTimer();
  },

  onUnload() {
    this._stopTimer();
  },

  _stopTimer() {
    if (this._timer) {
      clearInterval(this._timer);
      this._timer = null;
    }
  },

  getData() {
    return data.getTodayAuthCellListPromise(app.globalData.sessionKey).then((list) => {
      const authList = (list || []).map((item) => {
        const t = new Date(item.submitTime);
        const member = item.member || {};
        return {
          id: item.id,
          cell: item.cell,
          authed: !!item.authed,
          name: (member.real_name || '').trim(),
          gender: (member.gender || '').trim(),
          staffName: (item.submitStaff && item.submitStaff.name) || '',
          timeStr: isNaN(t.getTime()) ? '' : pad(t.getHours()) + ':' + pad(t.getMinutes()),
        };
      });
      this.setData({ authList, loaded: true });
    }).catch(() => {
      this.setData({ loaded: true });
    });
  },

  onRefreshTap() {
    this.getData();
    this.getRefundApprovals();
  },

  getRefundApprovals() {
    return data.listCareRefundApprovalsPromise(app.globalData.sessionKey).then(list => {
      const statusText = { pending: '待授权', processing: '退款发起中', submitted: '已发起退款', rejected: '已拒绝', failed: '未发起', unknown: '结果待核对' };
      const refundApprovals = (list || []).map(item => ({ ...item,
        statusText: statusText[item.status] || '待核对',
        amountStr: Number(item.amount || 0).toFixed(2),
        timeStr: String(item.create_date || '').replace('T', ' ').slice(0, 16),
        paymentText: (item.payments || []).map(p => (p.method || '未知') + ' ¥' + Number(p.amount || 0).toFixed(2)).join('、'),
        offline: (item.payments || []).some(p => ['现金', 'POS机刷卡', '京东收银'].includes((p.method || '').trim())),
      }));
      this.setData({ refundApprovals, refundLoaded: true, refundLoadFailed: false });
    }).catch(() => { this.setData({ refundLoaded: true, refundLoadFailed: true }); });
  },

  approveRefund(e) {
    const id = Number(e.currentTarget.dataset.id);
    const item = (this.data.refundApprovals || []).find(a => a.id === id);
    if (!item || item.status !== 'pending' || this.data.approvingId) return;
    wx.showModal({
      title: '确认授权退款',
      content: '订单 ' + (item.orderCode || item.order_id) + '，退款 ¥' + item.amountStr + '。同意后立即发起退款。'
        + (item.offline ? '\n包含线下收款，请先确认已完成线下退款。' : ''),
      confirmText: '同意退款',
      success: result => {
        if (!result.confirm) return;
        this.setData({ approvingId: id });
        data.approveCareRefundPromise(id, app.globalData.sessionKey).then(() => {
          wx.showToast({ title: '退款已发起，请查看订单结果', icon: 'none', duration: 3000 });
        }).catch(() => {}).finally(() => {
          this.setData({ approvingId: 0 });
          this.getRefundApprovals();
        });
      },
    });
  },

  rejectRefund(e) {
    const id = Number(e.currentTarget.dataset.id);
    const item = (this.data.refundApprovals || []).find(a => a.id === id);
    if (!item || item.status !== 'pending' || this.data.approvingId) return;
    wx.showModal({ title: '拒绝退款申请', content: '确认拒绝该申请？拒绝后不会发起退款。', success: result => {
      if (!result.confirm) return;
      this.setData({ approvingId: id });
      data.rejectCareRefundPromise(id, app.globalData.sessionKey).then(() => {
        wx.showToast({ title: '已拒绝退款申请', icon: 'none' });
      }).catch(() => {}).finally(() => { this.setData({ approvingId: 0 }); this.getRefundApprovals(); });
    } });
  },

  openRefundOrder(e) {
    const orderId = Number(e.currentTarget.dataset.orderId);
    if (orderId > 0) wx.navigateTo({ url: '/pages/admin/care/care_order_detail/care_order_detail?id=' + orderId });
  },

  giveAuth(e) {
    const id = e.currentTarget.dataset.id;
    data.giveReceptAuthPromise(id, app.globalData.sessionKey).then(() => {
      wx.showToast({ title: '已授权', icon: 'success' });
      return this.getData();
    }).catch(() => {});
  },
});
