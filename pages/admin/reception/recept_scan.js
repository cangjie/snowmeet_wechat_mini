// pages/admin/reception/recept_scan.js
// 扫码接待（管理员菜单默认进入的开单入口，对应旧版 recept_entry）
//   店员手机出一次性接待码（120 秒过期自动换新）→ 顾客用微信扫码直接进小程序（pages/order/recept_checkin）
//   → 本页一发现有人扫码，就跳到顾客信息页（recept_member）：老顾客直接显示会员信息，
//     新顾客在手机上授权手机号后那边弹窗提示，再选店铺和业务开单。
//   顾客不扫码时点「散客进入」，同样到顾客信息页选店铺和业务。
//   「VIP开单」进 VIP 列表页（recept_vip），点一位 VIP 直接开单：不用扫码、不用授权，视同身份已验证。
//   也可以输会员手机号进入（同旧版）：店长及以上直接进入；普通店员要等店长在「【接待】接待授权」
//   （recept_auth_list）里授权，本页查到授权后进入顾客信息页。
// 手动录入顾客信息的入口 recept_entry 保留，由页面底部链接进入。
//
// 后端依赖（SnowmeetApi QrCodeController）：
//   CreateReceptCheckinByStaff / GetReceptCheckinByStaff / EnterReceptByPhone / StopQeryScan
//   输手机号进入走 EnterReceptByPhone：服务器一次建好接待记录、写手机号、判授权，不依赖页面上的二维码
const app = getApp();
const data = require('../../../utils/data.js');
const util = require('../../../utils/util.js');
const { normalizePhone, shouldLookupPhone } = require('../../../utils/phone.js');
const localQrImage = require('../../../utils/local_qr_image.js');

const POLL_INTERVAL = 1500;
const MEMBER_PAGE = '/pages/admin/reception/recept_member';
const VIP_PAGE = '/pages/admin/reception/recept_vip';
// 有了顾客、交给顾客信息页的阶段：顾客扫码（待授权手机号 / 已验证），店员输手机号已授权
const HANDOFF_STAGES = ['need_phone', 'verified', 'phone_authed'];

Page({
  data: {
    // 当前接待码 { id, code, qrText, stage, expireTime }
    checkin: null,
    qrCodeUrl: '',
    loadingQr: false,
    stageText: '',

    // 输手机号进入
    cell: '',
    // 已提交手机号、等店长授权；authText 说明是哪位会员
    waitingAuth: false,
    authText: '',

    // 找回中断订单面板
    showRecoverPanel: false,
    recoverLoading: false,
    recoverOrders: [],
  },

  /* ---------- 生命周期 ---------- */
  onLoad() {
    this._pollTimer = null;
    this._creating = false;
    this._entering = false;
    // 出码请求的序号：手机号进入会让还没返回的出码请求作废，迟到的码直接作废、不显示
    this._seq = 0;
  },

  onShow() {
    // 切回前台：继续查原来那张码（已过期会自动换新）；从顾客信息页返回：码已交出去，出一张新码
    if (this.data.checkin) {
      this.pollCheckin();
      this._startPolling();
      return;
    }
    this.refreshCheckin();
  },

  // 切到后台只暂停轮询、不作废码：店员看一眼别的应用回来还要接得上
  onHide() {
    this._stopPolling();
  },

  onUnload() {
    this._seq += 1;
    this._stopPolling();
    this._discardUnusedCode();
  },

  /* ---------- 接待码 ---------- */
  refreshCheckin() {
    const that = this;
    if (that._creating) return;
    that._creating = true;
    const seq = ++that._seq;
    that._stopPolling();
    that._discardUnusedCode();
    that.setData({ loadingQr: true, checkin: null, qrCodeUrl: '', stageText: '', cell: '', waitingAuth: false, authText: '' });
    Promise.resolve(app.loginPromiseNew).then(function () {
      return data.createReceptCheckinByStaffPromise(app.globalData.sessionKey);
    }).then(function (checkin) {
      // 出码期间已经用手机号进入了：这张码没用了，作废，不显示
      if (seq !== that._seq) {
        data.stopScanQrCodePromise(checkin.id, app.globalData.sessionKey).catch(() => {});
        return;
      }
      that._creating = false;
      const qrCodeUrl = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText='
        + encodeURIComponent(checkin.qrText);
      const local = localQrImage.isLocalUrl(qrCodeUrl);
      that.setData({ checkin, qrCodeUrl: local ? '' : qrCodeUrl, loadingQr: local,
        stageText: local ? '正在生成二维码…' : '请顾客用微信扫码' });
      that._startPolling();
      if (local) {
        localQrImage.load(qrCodeUrl).then(image => {
          if (seq !== that._seq || !that.data.checkin || that.data.checkin.id !== checkin.id) return;
          that.setData({ qrCodeUrl: image, loadingQr: false, stageText: '请顾客用微信扫码' });
        }).catch(err => {
          if (seq !== that._seq || !that.data.checkin || that.data.checkin.id !== checkin.id) return;
          console.warn('接待二维码加载失败', err.message);
          that.setData({ loadingQr: false, stageText: err.message + '，请点「换一个码」重试' });
        });
      }
    }).catch(function () {
      if (seq !== that._seq) return;
      that._creating = false;
      that.setData({ loadingQr: false, stageText: '二维码生成失败，请点「换一个码」重试' });
    });
  },

  onRefreshTap() {
    this.refreshCheckin();
  },

  onQrImageError(e) {
    if (!this.data.checkin || String(e.currentTarget.dataset.checkinId) !== String(this.data.checkin.id)) return;
    this.setData({ qrCodeUrl: '', loadingQr: false, stageText: '二维码图片加载失败，请点「换一个码」重试' });
  },

  _startPolling() {
    this._stopPolling();
    this._pollTimer = setInterval(() => this.pollCheckin(), POLL_INTERVAL);
  },

  _stopPolling() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer);
      this._pollTimer = null;
    }
  },

  pollCheckin() {
    const checkin = this.data.checkin;
    if (!checkin) {
      this._stopPolling();
      return;
    }
    data.getReceptCheckinByStaffPromise(checkin.id, app.globalData.sessionKey).then((res) => {
      // 网络抖动 / 偶发错误：等下一轮再查
      if (!res || res.code !== 0 || !res.data) return;
      // 返回时已经换了码 / 已交给顾客信息页，丢弃
      if (!this.data.checkin || this.data.checkin.id !== checkin.id) return;
      this.applyCheckin(res.data);
    });
  },

  applyCheckin(view) {
    if (view.stage === 'expired' || view.stage === 'stopped') {
      this.refreshCheckin();
      return;
    }
    if (view.stage === 'need_auth') {
      this._showWaitingAuth(view);
      return;
    }
    if (HANDOFF_STAGES.indexOf(view.stage) >= 0) {
      // 有了顾客：这张码交给顾客信息页继续跟进，本页回来时重新出码
      this._stopPolling();
      const checkinId = this.data.checkin.id;
      this.setData({ checkin: null, qrCodeUrl: '', stageText: '', cell: '', waitingAuth: false, authText: '' });
      wx.navigateTo({
        url: MEMBER_PAGE + '?checkinId=' + checkinId + '&stage=' + view.stage,
        // 页面已经清空，跳转没成功就不能停在空白页（11-03 杨兴手机：放行后顾客信息页没打开）：
        // 重新出码，店员再输一次手机号（当天已授权，会直接放行）
        fail: () => {
          wx.showToast({ title: '打开顾客信息页没成功，已重新出码，请再输入手机号', icon: 'none' });
          this.refreshCheckin();
        }
      });
    }
  },

  /* ---------- 输手机号进入 ---------- */
  onCellInput(e) {
    this.setData({ cell: (e.detail.value || '').trim() });
  },

  onSubmitCell() {
    const cell = normalizePhone(this.data.cell);
    if (!shouldLookupPhone(cell)) {
      wx.showToast({ title: '请输入完整手机号', icon: 'none' });
      return;
    }
    if (this._entering) return;
    this._entering = true;
    // 不依赖页面上的二维码：服务器一次建好接待记录、写手机号、判授权。
    // 只认已登记手机号的会员，查不到时 performWebRequest 会提示「用户不存在」，页面保持原样
    data.enterReceptByPhonePromise(cell, app.globalData.sessionKey).then((view) => {
      this._entering = false;
      this._takeOver(view);
      if (view.stage === 'phone_authed') {
        this.applyCheckin(view);
        return;
      }
      this._showWaitingAuth(view);
      wx.showToast({ title: '需要店长授权', icon: 'none' });
    }).catch(() => {
      this._entering = false;
    });
  },

  // 手机号进入成功：页面改为跟进手机号这条接待记录；原来那张没人扫的二维码作废，
  // 还没出来的，出来后作废（见 refreshCheckin）
  _takeOver(view) {
    this._stopPolling();
    this._discardUnusedCode();
    this._seq += 1;
    this._creating = false;
    this.setData({ checkin: view, qrCodeUrl: '', stageText: '', loadingQr: false });
  },

  _showWaitingAuth(view) {
    const who = ((view.name || '') + ' ' + (view.maskedCell || '')).trim();
    this.setData({
      waitingAuth: true,
      authText: '已提交' + (who ? ' ' + who : '') + '，等店长在「【接待】开单和退款授权」里授权…',
    });
    if (!this._pollTimer) this._startPolling();
  },

  // 不等授权了：作废这次提交，重新出码
  onCancelAuthTap() {
    this.refreshCheckin();
  },

  // 作废还没人扫的码，免得过后有人扫到、一直等不到开单
  _discardUnusedCode() {
    const checkin = this.data.checkin;
    if (!checkin) return;
    data.stopScanQrCodePromise(checkin.id, app.globalData.sessionKey).catch(() => {});
  },

  /* ---------- 散客进入 ---------- */
  onWalkInTap() {
    this._stopPolling();
    this._discardUnusedCode();
    this.setData({ checkin: null, qrCodeUrl: '', stageText: '', cell: '', waitingAuth: false, authText: '' });
    wx.navigateTo({ url: MEMBER_PAGE + '?walkin=1' });
  },

  /* ---------- VIP 开单 ---------- */
  // 和散客进入一样：本页的码没人用了，作废；回到本页（onShow）会重新出码
  onVipTap() {
    this._stopPolling();
    this._discardUnusedCode();
    this.setData({ checkin: null, qrCodeUrl: '', stageText: '', cell: '', waitingAuth: false, authText: '' });
    wx.navigateTo({ url: VIP_PAGE });
  },

  /* ---------- 手动录入入口 ---------- */
  onManualEntryTap() {
    wx.navigateTo({ url: '/pages/admin/reception/recept_entry' });
  },

  /* ---------- 其他交互 ---------- */
  onTabChange() {},

  // 本页不选店铺，找回今天所有店铺中断的订单
  onRecoverOrder() {
    const that = this
    that.setData({ showRecoverPanel: true, recoverLoading: true, recoverOrders: [] })
    data.getRentReceptingOrdersPromise(null, app.globalData.sessionKey).then(function (orders) {
      for (var i = 0; orders && i < orders.length; i++) {
        const o = orders[i]
        if (o.member) {
          if (!o.contact_name)   o.contact_name   = o.member.real_name || ''
          if (!o.contact_num)    o.contact_num    = o.member.cell || ''
          if (!o.contact_gender) o.contact_gender = o.member.gender || ''
        }
        o.calledName = ((o.contact_name || '') + ' '
          + (o.contact_gender === '男' ? '先生' : (o.contact_gender === '女' ? '女士' : ''))).trim()
        o.timeStr = util.formatTimeStr(new Date(o.biz_date))
      }
      that.setData({ recoverOrders: orders || [], recoverLoading: false })
    }).catch(function () {
      that.setData({ recoverLoading: false })
      wx.showToast({ title: '查询失败，请重试', icon: 'none' })
    })
  },

  // 中断单自带店铺，recept_new 按单子上的店铺恢复
  onRecoverOrderTap(e) {
    const orderId = e.currentTarget.dataset.id
    this.setData({ showRecoverPanel: false })
    wx.navigateTo({
      url: '/pages/admin/reception/recept_new?orderId=' + orderId + '&bizType=rent',
    })
  },

  onCloseRecoverPanel() {
    this.setData({ showRecoverPanel: false })
  },
});
