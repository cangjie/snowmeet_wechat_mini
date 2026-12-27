// pages/admin/care/care_order_detail/care_order_detail.js
// 新版养护订单详情页（Alpine Operational Minimalist，对标 rent_order_detail）
// 功能：非雪季醒目横幅 + 订单信息 + 支付摘要 + 每件装备卡（装备信息/编辑 / 服务 / 照片 / 任务时间线）
//       任务操作（开始/结束/强行中止，按实际时间引导：进行中计时 + 结束显示耗时 + 耗时过短二次确认）、
//       安全检查录入确认、寄存或快递、发板核销（扫码取板 / 验证码 / 拍照凭证 / 店长确认）、
//       装备基础信息编辑（品牌/长度/序列号/附件/招待质保/照片增删）、打印标签/小票（复用旧 print-care 组件）
// 业务逻辑对齐旧版 pages/admin/care/order_detail（能力已全量迁入，旧页仅作历史标签二维码兼容入口）
const app = getApp();
const util = require('../../../../utils/util.js');
const data = require('../../../../utils/data.js');
const repairMedia = require('../../../../utils/care_repair_media.js');
const careOrderRows = require('../../../../utils/care_order_rows.js');
const carePickDate = require('../../../../utils/care_pick_date.js');
const edgeLabel = require('../../../../utils/care_edge_label.js');
const equipmentDiff = require('../../../../utils/member_equipment_diff.js');
const brandMatch = require('../../../../utils/brand_match.js');
const { pickerBrands } = require('../../../../utils/brand_filter.js');
const foodVoucherSubscribe = require('../../../../utils/food_voucher_subscribe.js');
const depositPart = require('../../../../utils/care_deposit_part.js');
const careProxy = require('../../../../utils/care_proxy_deposit.js');
const cover = require('../../../../utils/pay_card_image.js');

// 临时（用户 2026-11-25）：手头没有打印机没法测试，点「重新打印标签存根」按钮就算重新打印了（清掉「角度改过、标签没重打」）。
// 有打印机后改成 false：状态只在 print-care 发出 printed（标签真的打完）时才清，见 onLabelPrinted。
const MARK_PRINTED_ON_TAP = true;

// 与 data.js uploadFilePromise 的上传域名保持一致（照片落在处理上传那台服务器的磁盘）
const IMG_HOST = data.IMAGE_HOST;

// 扫码取板：店员页查询顾客是否已扫码验证的间隔
const SCAN_POLL_INTERVAL = 1500;
const REFUND_POLL_INTERVAL = 1500;
const REFUND_FAST_POLL_COUNT = 40;
const REFUND_SLOW_POLL_INTERVAL = 10000;

function confirmedRefundCents(order, paymentId) {
  return (order.availableRefunds || []).filter(r => Number(r.payment_id) === Number(paymentId) && Number(r.state) === 1)
    .reduce((sum, r) => sum + Math.round((Number(r.amount) || 0) * 100), 0);
}

function fullUrl(p) {
  if (!p) return '';
  return p.indexOf('http') === 0 ? p : IMG_HOST + p;
}

// 支付人手机号完整显示；没有号码时显示占位符。
function maskCell(cell) {
  return cell == null || String(cell).trim() === '' ? '—' : String(cell).trim();
}

function taskOrderValue(task) {
  if (!task) return 999999;
  if (task.task_name === '安全检查') return -1000;
  return task.sort === undefined || task.sort === null ? 999999 : Number(task.sort);
}

function sortCareTasks(tasks) {
  return (tasks || []).slice().sort((a, b) => {
    const orderDiff = taskOrderValue(a) - taskOrderValue(b);
    if (orderDiff !== 0) return orderDiff;
    return (a.id || 0) - (b.id || 0);
  });
}

Page({
  data: {
    orderId: 0,
    order: null,
    orderMemoDraft: '',
    orderMemoEditing: false,
    savingOrderMemo: false,
    cares: [],
    refundSyncPending: false,
    payment: { paidStr: '', refundStr: '', payRows: [], refundRows: [], expanded: false },
    refundPopup: {
      show: false,
      amount: '',
      memo: '',
      refunding: false,
    },
    summerBanner: { show: false, desc: '' },
    veriCode: '',
    scanQr: { careId: 0, url: '', status: '' }, // status: loading / ready / scanned（顾客已扫码、在授权手机号） / broken
    addBrand: { show: false, cidx: -1, name: '', chineseName: '' },
    cancelModal: { show: false, cidx: -1, reasonMissing: false, reasonFocus: false },
    // 修刃角度的修改历史弹窗（用户 2026-11-25 要求）
    edgeHistory: { show: false, loading: false, failed: false, careTitle: '', current: '', pendingNote: '', rows: [] },
    // 备注的修改历史弹窗（订单备注 + 装备单项备注共用）
    memoHistory: { show: false, loading: false, failed: false, title: '', subTitle: '', rows: [] },
    skiBrandList: [],
    boardBrandList: [],
    // 选品牌弹层（输入首字母筛选）：cidx 是点开它的那套装备
    brandPicker: { show: false, cidx: -1, brands: [], selected: '', allowAdd: true },
    printShow: false,
    printType: 'label',
    careToBePrinted: null,
    isMaster: false,
    grantedCoupons: [],
    grantedCouponsSummary: '',
    couponRemindModal: { show: false, sceneTitle: '', coupons: [] },
  },

  // 「营业 / 测试订单」开关改成功后，只改页面上的标记（不整页重载，免得丢掉编辑中的内容）
  onOrderTestChanged(e) { this.setData({ 'order.is_test': e.detail.isTest }) },

  async onLoad(options) {
    await app.loginPromiseNew;
    // 标签二维码「扫普通链接二维码打开小程序」进入时，原始 URL 在 options.q（URL-encoded）
    let orderId = 0;
    let careId = 0;
    if (options.q) {
      orderId = parseInt(util.parseQuery(options.q, 'orderId'), 10) || 0;
      careId = parseInt(util.parseQuery(options.q, 'careId'), 10) || 0;
    }
    if (!orderId) orderId = parseInt(options.id || options.orderId, 10) || 0;
    if (!careId) careId = parseInt(options.careId, 10) || 0;
    const staff = app.globalData.staff || {};
    // 页面级 UI 状态（loadOrder 全量重渲染时按 care.id 回填，避免打断用户操作）
    // safeCheck：安检数值/备注在"确认安全"提交前只存在于本地，任何无关操作触发的 loadOrder() 都会
    // 用服务端原始数据重建 care（该字段服务端此时仍为空）；此 map 是这些草稿值的唯一持久来源，
    // 见 _renderCare 的合并逻辑。
    this._uiState = { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} };
    this._targetCareId = careId;
    this.setData({ orderId, isMaster: (staff.title_level || 0) >= 200 });
    this._loadBrandLists();
    this.loadOrder();
    this._loadedOnce = true;
  },

  onShow() {
    if (!this._loadedOnce) return;
    if (this._refundSync) {
      this._refundSync.paused = false;
      this._pollRefundSync(this._refundSync);
      return;
    }
    // 编辑中不自动刷新（相机/相册返回可能触发 onShow，整页重载会丢编辑内容）
    const editing = (this.data.cares || []).some((c) => c._editing);
    if (editing) {
      if ((this._runningPaths || []).length > 0) this._startElapsedTimer();
      return;
    }
    this.loadOrder();
  },

  onHide() {
    if (this._refundSync) this._refundSync.paused = true;
    clearTimeout(this._refundSyncTimer);
    this._stopElapsedTimer();
    this._closeScan();
    clearTimeout(this._reasonFocusTimer);
  },

  onUnload() {
    this._refundSync = null;
    clearTimeout(this._refundSyncTimer);
    this._stopElapsedTimer();
    this._closeScan();
    clearTimeout(this._reasonFocusTimer);
  },

  _loadBrandLists() {
    const that = this;
    data.getEquipBrandsPromise('双板').then((list) => {
      that.setData({ skiBrandList: list });
    }).catch(() => {});
    data.getEquipBrandsPromise('单板').then((list) => {
      that.setData({ boardBrandList: list });
    }).catch(() => {});
  },

  loadOrder(opts) {
    const that = this;
    if (!this.data.orderId) return;
    return data.getOrderByStaffPromise(this.data.orderId, app.globalData.sessionKey).then((order) => {
      that._rawCares = order.cares || [];
      that.renderOrder(order);
      that._applyTargetCare();
      that._syncScanWithOrder();
      if (opts && opts.checkCouponsSince) {
        const allCoupons = (that.data.grantedCoupons || []).concat(opts.actionCoupons || []);
        if (opts.checkExistingFoodVouchers) that._notifyAfterFinish(order, allCoupons, opts.checkCouponsSince);
        else that._maybeNotifyGrantedCoupons(allCoupons, opts.checkCouponsSince);
      }
      return order;
    }).catch((e) => {
      console.warn('load care order failed', e);
      if (opts && opts.checkExistingFoodVouchers) {
        that._notifyAfterFinish(that.data.order, opts.actionCoupons || [], opts.checkCouponsSince || []);
      }
    });
  },

  _startRefundSync(order, refunds) {
    clearTimeout(this._refundSyncTimer);
    const targets = refunds.map(r => ({
      paymentId: r.payment_id,
      cents: confirmedRefundCents(order, r.payment_id) + Math.round(Number(r.amount) * 100),
    }));
    const sync = { targets, cardSale: !!order.careCardSale, attempts: 0, paused: false, inFlight: false };
    this._refundSync = sync;
    this.setData({ refundSyncPending: true });
    this._pollRefundSync(sync);
  },

  _pollRefundSync(sync) {
    if (this._refundSync !== sync || sync.paused || sync.inFlight) return;
    clearTimeout(this._refundSyncTimer);
    sync.inFlight = true;
    Promise.resolve(this.loadOrder()).then(order => {
      sync.inFlight = false;
      if (this._refundSync !== sync || sync.paused) return;
      const complete = order && (sync.cardSale
        ? !!order.careCardSale && order.careCardSale.refundStatus === 'succeeded'
        : sync.targets.every(t => confirmedRefundCents(order, t.paymentId) >= t.cents));
      if (complete) {
        this._refundSync = null;
        this.setData({ refundSyncPending: false });
        wx.showToast({ title: '退款成功', icon: 'success' });
        return;
      }
      if (++sync.attempts === REFUND_FAST_POLL_COUNT) {
        wx.showToast({ title: '退款结果仍在确认，页面会继续更新', icon: 'none', duration: 3000 });
      }
      const delay = sync.attempts < REFUND_FAST_POLL_COUNT ? REFUND_POLL_INTERVAL : REFUND_SLOW_POLL_INTERVAL;
      this._refundSyncTimer = setTimeout(() => this._pollRefundSync(sync), delay);
    });
  },

  renderOrder(order) {
    const bizDate = order.biz_date ? new Date(order.biz_date) : null;
    order.bizDateStr = bizDate ? util.formatDate(bizDate) : '';
    this._proxyPending = careProxy.isPending(order);
    if (this._proxyPending) cover.warm(this, cover.fromOrder(order, order.paying_amount));
    const cares = (order.cares || []).map((care) => this._renderCare(care));
    // 首次进入且没有 deep-link 参数时，默认展开第一件装备。
    if (!this._targetCareId && cares.length > 0) {
      const hasExpandedMemory = Object.keys((this._uiState && this._uiState.expanded) || {}).length > 0;
      if (!hasExpandedMemory) {
        cares[0]._expanded = true;
      }
    }
    // 非雪季订单醒目横幅（任一 care 是非雪季即显示，按 summer 汇总）
    let nowCount = 0;
    let laterCount = 0;
    let summerTotal = 0;
    (order.cares || []).forEach((c) => {
      if (c.biz_type === '非雪季养护') {
        summerTotal += 1;
        if (c.summer === 'now') nowCount += 1;
        else if (c.summer === 'later') laterCount += 1;
      }
    });
    const parts = [];
    if (nowCount > 0) parts.push('立等现修 ' + nowCount + ' 件');
    if (laterCount > 0) parts.push('寄存后修 ' + laterCount + ' 件');
    const otherCount = summerTotal - nowCount - laterCount;
    if (otherCount > 0) parts.push('非雪季养护 ' + otherCount + ' 件');
    const summerBanner = {
      show: summerTotal > 0,
      desc: parts.length > 0 ? parts.join(' · ') : '本单含非雪季养护装备',
    };
    // 支付明细（与租赁详情页同款）：成功支付 + 退款两组行，代付标红 + 手机号
    const payRows = (order.availablePayments || []).map((p) => {
      // paid_date 为空时回退 create_date（历史储值支付未写 paid_date，否则显示 1970-01-01）
      const d = new Date(p.paid_date || p.create_date);
      const isProxy = p.is_proxy_pay === true || p.is_proxy_pay === 1;
      return {
        ...p,
        paid_dateDateStr: util.formatDate(d),
        paid_dateTimeStr: util.formatTimeStr(d),
        amountStr: util.showAmount(p.amount || 0),
        _isProxy: isProxy,
        _proxyCellMasked: isProxy ? maskCell(p.cell) : '',
      };
    });
    // 退款记录无 paid_date，用 create_date 作日期/时间；方式取原支付方式
    const refundRows = (order.availableRefunds || []).map((r) => {
      const d = new Date(r.create_date);
      const pending = r.card_refund_batch_id != null && r.state != 1;
      return {
        ...r,
        paid_dateDateStr: util.formatDate(d),
        paid_dateTimeStr: util.formatTimeStr(d),
        amountStr: util.showAmount(r.amount || 0),
        pay_method: (r.pay_method || (r.payment && r.payment.pay_method) || '') + (pending ? '（处理中）' : ''),
      };
    });
    const confirmedRefundAmount = order.careCardSale
      ? refundRows.filter(r => r.card_refund_batch_id == null || r.state == 1).reduce((sum, r) => sum + Number(r.amount || 0), 0)
      : (order.refundAmount || 0);
    // 收款入口（与零售详情页同口径）：有效、未生效、未关闭、没有成功收过款的单，跳通用结算页。
    // 养护 0 元又未生效的单一定用了券/卡/储值抵扣（纯质保/招待 0 元单下单即生效），结算页走核销
    const paid = Math.round((order.paidAmount || 0) * 100) / 100;
    const unpaid = order.valid == 1 && order.dealed != 1 && order.closed != 1 && paid === 0;
    // 养护混合支付：已抵扣了储值、还差一部分没收（订单没生效）。这时 paid 不是 0，要单独放行「去收款」，
    // 同时仍不能改单、不能直接关单——必须先「撤销储值抵扣」把储值退回。
    const depositState = depositPart.depositPartState(order);
    const depositPending = depositState.deducted && depositState.rest > 0 && !order.careCardSale;
    const cardProcessing = !!order.careCardSale && order.valid == 1 && order.dealed != 1
      && order.closed != 1 && paid >= order.total_amount;
    const hasPaidOrDebt = (order.payments || []).some((p) => p && p.valid == 1 && (p.status === '支付成功' || p.is_debt == 1))
      || (order.availablePayments || []).some((p) => p && (p.status === '支付成功' || p.is_debt == 1));
    const isLegacyTwoOrderCardSale = !!(order.careCardSale && Number(order.careCardSale.retailOrderId) !== Number(order.id));
    const hasEffectedCare = (order.cares || []).some((c) => c && (c.task_flow_code || (c.tasks || []).some((t) => t && t.valid == 1)));
    const hasRefundBatch = !!(order.careCardSale && order.careCardSale.refundStatus);
    const canModifyOrder = order.type === '养护'
      && (order.valid == 1 || order.recepting == 1)
      && order.dealed != 1
      && order.closed != 1
      && paid === 0
      && !hasPaidOrDebt
      && !isLegacyTwoOrderCardSale
      && !hasEffectedCare
      && !hasRefundBatch;
    const canCloseOrder = order.type === '养护' && order.valid == 1 && order.recepting != 1
      && order.dealed != 1 && order.closed != 1 && paid === 0 && !hasPaidOrDebt && !hasRefundBatch
      && (!hasEffectedCare || (this._proxyPending && (order.cares || []).every((c) => !c || c.valid == 0 || c.is_cancel)))
      && !(order.careCardSale && (order.careCardSale.completed || order.careCardSale.hasPaymentOrDebt));
    const payingAmount = order.paying_amount || 0;
    let goPayLabel = '去核销';
    if (order.careCardSale) {
      goPayLabel = cardProcessing ? '继续发卡核销' : '去购卡结算';
    } else if (order.pay_with_deposit) {
      goPayLabel = '去储值扣款 ' + util.showAmount(payingAmount);
    } else if (payingAmount > 0) {
      goPayLabel = '去收款 ' + util.showAmount(payingAmount);
    }
    const grantedCoupons = foodVoucherSubscribe.normalizeGrantedCoupons(
      order.grantedCoupons || (order.foodVoucher && order.foodVoucher.coupons),
      order.foodVoucher
    );
    const grantedCouponsSummary = foodVoucherSubscribe.summarizeGrantedCoupons(grantedCoupons);
    this.setData({
      order,
      grantedCoupons,
      grantedCouponsSummary,
      careCardRows: (order.retails || []).filter(r => r.retail_type !== '养护附加费用').map(r => ({
        id: r.id, name: (r.punchCard && r.punchCard.card_name) || (r.product && r.product.name) || '养护卡',
        amountStr: util.showAmount(r.deal_price || 0)
      })),
      cardAmountStr: util.showAmount(order.careCardSale && order.careCardSale.cardAmount || 0),
      careAmountStr: util.showAmount(order.careCardSale && order.careCardSale.careAmount || 0),
      orderTotalStr: util.showAmount(order.total_amount || 0),
      // 编辑中保留草稿，防 onShow 等后台刷新把正在输入的内容冲掉
      orderMemoDraft: this.data.orderMemoEditing ? this.data.orderMemoDraft : (order.memo || ''),
      cares,
      summerBanner,
      payment: {
        ...this.data.payment,
        paidStr: util.showAmount(order.paidAmount || 0),
        refundStr: util.showAmount(confirmedRefundAmount),
        canRefund: order.careCardSale
          ? (!!order.careCardSale.canRetryRefund || (!!order.careCardSale.canRefund && paid > 0))
          : Math.round(((order.paidAmount || 0) - (order.refundAmount || 0)) * 100) / 100 > 0,
        payRows,
        refundRows,
        showGoPay: unpaid || cardProcessing || depositPending,
        proxyPending: this._proxyPending,
        proxyTip: this._proxyPending
          ? (depositPending ? '差额可以由别人接着用储值付，或由送板顾客自己支付。付清之前不能取板。' : '等待他人用储值支付 ' + util.showAmount(payingAmount) + '，付清之前不能取板。') : '',
        depositPartTip: depositPending
          ? '已用储值 ' + util.showAmount(depositState.deposit) + '，还需收款 ' + util.showAmount(depositState.rest) : '',
        canUndoDepositPart: depositPending && depositState.canUndo,
        // 混合支付订单（储值 + 其它收款）退款时的说明：储值那部分自动退回会员储值账户
        depositRefundTip: depositPart.depositPaid(order) > 0 && depositPart.otherPaid(order) > 0 && !order.careCardSale
          ? '退款先退微信 / 支付宝 / 现金等，剩下的退回会员储值账户（自动到账）' : '',
        undoDepositPartLabel: '撤销储值抵扣 ' + util.showAmount(depositState.deposit),
        goPayLabel,
        canModifyOrder,
        canCloseOrder,
      },
    });
    this._collectRunning(cares);
    // 会员 + 安检未完成 + 本装备身高尚未录入 → 拉该会员该装备类型的最近一次安检数据默认预填
    if (order.member_id) {
      cares.forEach((c) => {
        if (c._safeChecking && !c.height) {
          this._fetchSafeCheckHistory(c.id, c.equipment, order.member_id);
        }
      });
    }
  },

  // 每张 care 只拉一次（页面级记忆，避免 loadOrder 重复轮询时反复请求/反复覆盖用户已录入的值）
  _fetchSafeCheckHistory(careId, equipment, memberId) {
    const that = this;
    this._safeHistoryFetched = this._safeHistoryFetched || {};
    if (this._safeHistoryFetched[careId]) return;
    this._safeHistoryFetched[careId] = true;
    data.getMemberLatestSafeCheckPromise(memberId, equipment, app.globalData.sessionKey).then((hist) => {
      if (!hist) return;
      const cares = that.data.cares;
      const cidx = cares.findIndex((c) => c.id === careId);
      if (cidx < 0) return;
      const care = cares[cidx];
      const ui = that._uiState || (that._uiState = { expanded: {}, veriType: {}, safeCheck: {} });
      const draft = ui.safeCheck[careId] || (ui.safeCheck[careId] = {});
      // 只填当前仍为空的字段，不覆盖已录入/服务端已存的值；同步写页面级草稿，跨无关操作重载不丢
      const fields = ['height', 'weight', 'gap', 'front_din', 'rear_din', 'left_angle', 'right_angle'];
      const patch = {};
      fields.forEach((f) => {
        if (!care[f] && hist[f]) {
          patch['cares[' + cidx + '].' + f] = hist[f];
          draft[f] = hist[f];
        }
      });
      if (Object.keys(patch).length > 0) {
        that.setData(patch);
      }
    }).catch(() => {});
  },

  _renderCare(raw) {
    const care = { ...raw };
    const ui = this._uiState || { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} };
    ui.safeCheck = ui.safeCheck || {};
    ui.cancelReason = ui.cancelReason || {};
    const brandDisp = care.brand ? String(care.brand).split('/')[0] : '';
    const titleParts = [care.equipment || '装备'];
    if (brandDisp) titleParts.push(brandDisp);
    if (care.scale) titleParts.push(care.scale + 'cm');
    care._title = titleParts.join(' · ');
    // 服务 chips（对象数组：非雪季用醒目琥珀 chip，其余 outline）
    const chips = [];
    if (care.biz_type === '非雪季养护') {
      const t = care.summer === 'now' ? '非雪季·立等现修' : (care.summer === 'later' ? '非雪季·寄存后修' : '非雪季');
      chips.push({ text: t, cls: 'chip-summer' });
    }
    if (care.need_edge === 1) chips.push({ text: '修刃' + (care.edge_degree ? care.edge_degree + '°' : ''), cls: 'chip-outline' });
    if (care.need_wax === 1) chips.push({ text: '热蜡', cls: 'chip-outline' });
    // 养板：与热蜡同一类业务（互斥），工序为 养板打蜡1 → 养板刮蜡1 → 养板打蜡2 → 养板刮蜡2 → 养板打蜡3
    if (care.maintain_board === 1) chips.push({ text: '养板', cls: 'chip-outline' });
    if (care.free_wax === 1) chips.push({ text: '机打蜡', cls: 'chip-outline' });
    if (care.need_unwax === 1) chips.push({ text: '刮蜡', cls: 'chip-outline' });
    // 封板：热蜡后不刮蜡、蜡留在板面上（没有刮蜡任务，别让店员误刮）；取板后给顾客发开板刮蜡券
    if (care.seal_board === 1) chips.push({ text: '封板', cls: 'chip-outline' });
    if (care.urgent === 1) chips.push({ text: '立等', cls: 'chip-outline' });
    if (care.repair_memo) chips.push({ text: '维修:' + care.repair_memo, cls: 'chip-outline' });
    if (care.entertain) chips.push({ text: '招待', cls: 'chip-outline' });
    if (care.warranty) chips.push({ text: '质保', cls: 'chip-outline' });
    // 含包 / 含杖（可以两个都有，单板没有雪杖）：带小图标的 chip，和订单列表里装备图标下面的小图标同一套
    careOrderRows.equipmentExtras(care).forEach((ex) => {
      chips.push({ text: ex.label, cls: 'chip-extra chip-extra--' + ex.key, icon: ex.src });
    });
    care._chips = chips;
    care._extrasText = careOrderRows.equipmentExtras(care).map((ex) => (ex.key === 'bag' ? '雪包' : '雪杖')).join(' ');
    // 订单里的装备信息和顾客装备列表里对应那件不一样（匹配不到时后端不给差异，旧后端没有这个字段）
    care._equipDiffLines = equipmentDiff.formatEquipmentDiffs(care.equipmentDiffs);
    // 源装备已合并时：展示目标装备信息、保持原 member_equipment_id，并提示「曾经合并」
    care._mergedNotice = equipmentDiff.formatMergedEquipmentNotice(care.mergedEquipment, care.member_equipment_id);
    // 用了卡/券 → chips 行显示卡券 icon，点击 toast 详情（onBenefitTap）
    care._hasBenefit = !!(care.use_card && care.card_id)
      || !!(care.ticket_code && String(care.ticket_code).trim());
    // 金额
    care._commonStr = util.showAmount(care.common_charge || 0);
    care._repairStr = util.showAmount(care.repair_charge || 0);
    care._discountStr = util.showAmount((care.discount || 0) + (care.ticket_discount || 0));
    let summary = (care.common_charge || 0) + (care.repair_charge || 0)
      - (care.discount || 0) - (care.ticket_discount || 0);
    if (care.warranty || care.entertain) summary = 0;
    care._summaryStr = util.showAmount(Math.round(summary * 100) / 100);
    // 照片展示地址
    // 装备照片只放普通装备照片；维修前 / 维修后的照片视频（care_image.title）单独放在维修任务下面
    const groupedImages = repairMedia.groupCareImages(care.careImages, IMG_HOST);
    care._photos = groupedImages.equipment.map((im) => {
      const img = im.image || {};
      return {
        id: im.id,
        thumb: fullUrl(img.thumbUrl || img.file_path_name),
        url: fullUrl(img.file_path_name),
      };
    });
    // 维修留证：有「维修」任务的装备，维修前后各要传照片或视频；维修任务没做完（也没取消）时才能增删
    care._repairBefore = groupedImages.before;
    care._repairAfter = groupedImages.after;
    care._hasRepairTask = repairMedia.hasRepairTask(care.tasks);
    const repairTask = (care.tasks || []).find((t) => t && t.task_name === '维修' && t.valid !== 0);
    care._repairEditable = !!repairTask && repairTask.status !== '已完成' && repairTask.status !== '强行中止' && !care.is_cancel;
    // 取板凭证（拍照核销后展示）
    if (care.pickImage) {
      care._pickThumb = fullUrl(care.pickImage.thumbUrl || care.pickImage.file_path_name);
      care._pickUrl = fullUrl(care.pickImage.file_path_name);
    }
    // 序列号展示
    care._serialText = care.serials || '';
    care._pickDateLabel = carePickDate.formatPickDateLabel(care.member_pick_date);
    // 任务时间线：第一个未完成（且非中止）的任务为 current；已开始的任务始终可操作
    const myStaffId = (app.globalData.staff || {}).id;
    const now = Date.now();
    let currentFound = false;
    // 修刃角度：修刃开始之前都能改；改了要重新打印标签存根（服务器记在 care.label_edge_degree），没重打不能开始修刃
    const edgeTaskRaw = (care.tasks || []).find((t) => t && t.task_name === edgeLabel.EDGE_TASK_NAME && t.valid !== 0);
    care._edgeEditable = edgeLabel.whyCannotEdit(care, edgeTaskRaw) === null;
    care._edgeLabelPending = !!edgeTaskRaw && edgeTaskRaw.status === '未开始' && edgeLabel.isPending(care);
    const orderedTasks = sortCareTasks((care.tasks || []).filter(t => t && t.valid !== 0));
    care.tasks = orderedTasks;
    care._tasks = orderedTasks.map((t) => {
      const task = { ...t };
      task._startStr = t.start_time ? util.formatDate(new Date(t.start_time)) + ' ' + this._timeStr(t.start_time) : '';
      task._endStr = t.end_time ? util.formatDate(new Date(t.end_time)) + ' ' + this._timeStr(t.end_time) : '';
      task._staffName = (t.staff && t.staff.name) || '';
      const done = t.status === '已完成' || t.status === '强行中止';
      task._done = done;
      task._running = t.status === '已开始' && !care.is_cancel;
      task._isMine = !!(t.staff_id && myStaffId && t.staff_id === myStaffId);
      task._current = !care.is_cancel && ((!done && !currentFound) || task._running);
      if (!done && !currentFound) currentFound = true;
      if (task._running && t.start_time) {
        task._elapsedStr = this._fmtDuration(now - new Date(t.start_time).valueOf());
      }
      if (done && t.start_time && t.end_time) {
        if (t.task_name !== '安全检查') {
          task._durationStr = this._fmtDuration(new Date(t.end_time).valueOf() - new Date(t.start_time).valueOf());
        }
      }
      // 引导文案：让店员按实际操作时间点按钮
      if (task._current && !done) {
        if (t.task_name === '安全检查' && t.status === '未开始') {
          task._hint = '填写单双板检查项后，点击“确认安全”即可';
        } else if (t.status === '未开始') {
          task._hint = '请在实际开始操作时点击，系统将记录真实开始时间';
        } else if (task._running) {
          task._hint = task._isMine
            ? '完成后请及时点击结束，系统将记录真实结束时间'
            : ((task._staffName || '他人') + ' 执行中');
        }
        // 维修：开始前要有维修前的照片 / 视频，结束前要有维修后的（见下面的「维修留证」）
        if (t.task_name === '维修') {
          if (t.status === '未开始' && groupedImages.before.length === 0) {
            task._hint = '开始维修前，请先在下面上传维修前的照片或视频';
          } else if (task._running && task._isMine && groupedImages.after.length === 0) {
            task._hint = '结束维修前，请先在下面上传维修后的照片或视频';
          }
        }
      }
      // 角度改过、标签没重打：这一道「开始」置灰，说明原因
      task._startBlocked = t.task_name === edgeLabel.EDGE_TASK_NAME && t.status === '未开始' && care._edgeLabelPending;
      if (task._startBlocked && task._current) {
        task._hint = edgeLabel.startBlockedMessage(care);
      }
      switch (t.task_name) {
        case '修刃': task._title = '修刃 角度：' + (care.edge_degree || '89'); break;
        case '维修': task._title = '维修 ' + (care.repair_memo || ''); break;
        default: task._title = t.task_name;
      }
      return task;
    });
    // 安检是养护单的第一道任务，按 care_task 记录查找，不依赖数组原始顺序。
    const safeTask = care._tasks.find((t) => t.task_name === '安全检查');
    care._safeChecking = !!(safeTask && safeTask.status !== '已完成' && safeTask.status !== '强行中止');
    if (care._safeChecking) {
      // 安检未确认期间：数值/备注只存在本地，任何无关操作触发的 loadOrder() 都会用服务端原始数据
      // （此时仍为空）重建 care。合并规则——服务端已落库的值优先（一旦落库即代表已确认，用它覆盖草稿
      // 并同步回草稿）；否则用草稿（用户已填/已改、或历史预填的值），跨重载保留；都没有则留空。
      const draft = ui.safeCheck[care.id] || (ui.safeCheck[care.id] = {});
      ['height', 'weight', 'gap', 'front_din', 'rear_din', 'left_angle', 'right_angle'].forEach((f) => {
        if (care[f]) {
          draft[f] = care[f];
        } else if (draft[f]) {
          care[f] = draft[f];
        }
      });
      const memoDraft = (safeTask && safeTask.memo) || draft.memo || '';
      draft.memo = memoDraft;
      care._safeMemoDraft = memoDraft;
    } else {
      delete ui.safeCheck[care.id]; // 已核验完成/终止，草稿不再需要
      care._safeMemoDraft = (safeTask && safeTask.memo) || '';
    }
    // 取消是通过发板任务"已完成"落库的，后端 status 计算属性无法区分；展示层单独改成"已取消"，
    // 避免顶部状态 chip 显示"已完成"和旁边的"已取消"标签自相矛盾
    care._status = care.is_cancel ? '已取消' : (care.status || (care._tasks.length === 0 ? '未开始' : '进行中'));
    // 展开态 / 发板核销方式：按 care.id 回填页面级记忆
    care._expanded = ui.expanded[care.id] !== undefined ? ui.expanded[care.id] : (care._status !== '已完成');
    const finishTask = care._tasks.find((t) => t.task_name === '发板');
    const finishDone = !!finishTask && (finishTask.status === '已完成' || finishTask.status === '强行中止');
    if (!care.is_cancel && finishTask && !finishDone && care._tasks.length === 1) care._status = '待发板';
    const nonFinishTasks = care._tasks.filter((t) => t.task_name !== '发板');
    const allNonFinishDone = nonFinishTasks.every((t) => t.status === '已完成' || t.status === '强行中止');
    // 可取消：发板本身未完成，且不是"只剩发板没完成"（那个终态走正常发板，不提供取消——
    // 全部养护工作已完成时没有"取消"的业务意义）。已开始的任务同样可取消，不要求"未开始"。
    care._canCancel = !!finishTask && !finishDone && !allNonFinishDone;
    // 他人储值支付没付清：不能取板；没动工的可以取消，动工了的付清才能取消（后端同样会拦）
    care._unpaidHold = !!this._proxyPending && !!finishTask && !finishDone && (!care._canCancel || careProxy.workStarted(care._tasks));
    if (care._unpaidHold) care._canCancel = false;
    if (care._canCancel) {
      // 取消原因草稿跨无关操作重载保留，同 safeCheck 字段的持久化方式
      care._cancelReason = ui.cancelReason[care.id] || '';
    } else {
      delete ui.cancelReason[care.id];
      care._cancelReason = '';
    }
    // 取消模式由任务状态自动判定，不再是用户手动开关：处于"可取消"阶段时该核销面板只提供取消，
    // 到达"只剩发板"终态时只提供正常发板，两者互斥
    care._cancelMode = care._canCancel;
    if (!finishTask || finishTask.status !== '未开始') delete ui.veriType[care.id];
    care._veriType = ui.veriType[care.id] || '';
    care._editing = false;
    return care;
  },

  _timeStr(d) {
    const dt = new Date(d);
    return String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0');
  },

  _careIdx(e) { return Number(e.currentTarget.dataset.cidx); },

  onCancelInternalCare(e) {
    const care = this.data.cares[this._careIdx(e)];
    if (!care || care.is_cancel || care._status === '已完成' || this._internalCancelPending) return;
    wx.showModal({
      title: '取消这件养护',
      editable: true,
      placeholderText: '请填写取消原因',
      confirmText: '确认取消',
      success: res => {
        if (!res.confirm || this._internalCancelPending) return;
        const reason = String(res.content || '').trim();
        if (!reason || reason.length > 200) {
          wx.showToast({ title: '请填写取消原因（最多200字）', icon: 'none' });
          return;
        }
        this._internalCancelPending = true;
        util.performWebRequest(app.globalData.requestPrefix + 'InternalCare/Cancel?sessionKey=' + encodeURIComponent(app.globalData.sessionKey),
          { careId: care.id, reason }).then(() => {
          wx.showToast({ title: '养护已取消', icon: 'success' });
          this.loadOrder();
        }).catch(() => {}).finally(() => { this._internalCancelPending = false; });
      }
    });
  },

  /* ---------- 进行中任务计时（30s 一跳，不做高频 setData） ---------- */
  _fmtDuration(ms) {
    if (!ms || ms < 0) ms = 0;
    const sec = Math.floor(ms / 1000);
    if (sec < 60) return sec + ' 秒';
    const min = Math.floor(sec / 60);
    if (min < 60) return min + ' 分钟';
    return Math.floor(min / 60) + ' 小时 ' + (min % 60) + ' 分';
  },

  _collectRunning(cares) {
    const paths = [];
    cares.forEach((c, ci) => {
      (c._tasks || []).forEach((t, ti) => {
        if (t._running && t.start_time) {
          paths.push({ ci, ti, start: new Date(t.start_time).valueOf() });
        }
      });
    });
    this._runningPaths = paths;
    if (paths.length > 0) this._startElapsedTimer();
    else this._stopElapsedTimer();
  },

  _startElapsedTimer() {
    this._stopElapsedTimer();
    const that = this;
    this._elapsedTimer = setInterval(() => { that._tickElapsed(); }, 30000);
  },

  _stopElapsedTimer() {
    if (this._elapsedTimer) {
      clearInterval(this._elapsedTimer);
      this._elapsedTimer = null;
    }
  },

  _tickElapsed() {
    const paths = this._runningPaths || [];
    if (paths.length === 0) { this._stopElapsedTimer(); return; }
    const nowTs = Date.now();
    const patch = {};
    paths.forEach((p) => {
      patch['cares[' + p.ci + ']._tasks[' + p.ti + ']._elapsedStr'] = this._fmtDuration(nowTs - p.start);
    });
    this.setData(patch);
  },

  /* ---------- careId 深链定位（标签二维码 / 列表带入） ---------- */
  _applyTargetCare() {
    if (!this._targetCareId || this._targetApplied) return;
    const cid = this._targetCareId;
    const cares = this.data.cares || [];
    const idx = cares.findIndex((c) => c.id === cid);
    if (idx < 0) return;
    this._targetApplied = true;
    const patch = {};
    cares.forEach((c, i) => {
      this._uiState.expanded[c.id] = (c.id === cid);
      patch['cares[' + i + ']._expanded'] = (c.id === cid);
    });
    this.setData(patch);
    setTimeout(() => {
      wx.pageScrollTo({ selector: '#care-' + cid, offsetTop: -20, duration: 300 });
    }, 300);
  },

  onToggleCare(e) {
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const next = !care._expanded;
    this._uiState.expanded[care.id] = next;
    if (!next && this._scan && this._scan.careId === care.id) this._closeScan();
    this.setData({ ['cares[' + cidx + ']._expanded']: next });
  },

  // 「去收款」：跳通用结算页（与开单流程同一页）。付完或核销后返回本页，onShow 重新拉单，按钮自动消失
  onGoPay() {
    const order = this.data.order;
    if (!order || !order.id) return;
    const sale = order.careCardSale;
    wx.navigateTo({ url: sale && sale.retailOrderId
      ? '/pages/payment/settle/index?orderId=' + sale.retailOrderId + '&careOrderId=' + order.id
      : '/pages/payment/settle/index?orderId=' + order.id });
  },

  // 他人储值支付：「发送支付卡片」
  onShareAppMessage() {
    const order = this.data.order;
    if (!careProxy.isPending(order)) return careProxy.shareHome();
    return cover.withCover(this, careProxy.shareCard(order.careProxyDeposit.token, order.paying_amount), cover.fromOrder(order, order.paying_amount));
  },

  onModifyOrder() {
    const order = this.data.order;
    if (!order || !order.id || !this.data.payment || !this.data.payment.canModifyOrder) return;
    wx.navigateTo({
      url: '/pages/admin/reception/recept_new?bizType=maintain&orderId=' + order.id + '&editCareOrder=1',
    });
  },

  // 撤销储值抵扣：顾客不付剩下的钱时用。储值退回会员账户，订单回到全额待付（之后可以改单 / 关单 / 重新选支付方式）。
  onUndoDepositPart() {
    const order = this.data.order;
    if (!order || !order.id || !this.data.payment.canUndoDepositPart || this._undoingDeposit) return;
    this._undoingDeposit = true;
    wx.showModal({
      title: '撤销储值抵扣',
      content: '已抵扣的储值将退回会员账户，订单回到全额待付。确定撤销吗？',
      confirmText: '撤销抵扣',
      success: res => {
        if (!res.confirm) { this._undoingDeposit = false; return; }
        depositPart.undoPartPromise(order.id, app.globalData.sessionKey).then(() => {
          wx.showToast({ title: '已撤销，储值已退回', icon: 'success' });
          this.loadOrder();
        }).catch(() => { this.loadOrder(); }).finally(() => { this._undoingDeposit = false; });
      },
      fail: () => { this._undoingDeposit = false; },
    });
  },

  onCloseOrder() {
    const order = this.data.order;
    if (!order || !order.id || !this.data.payment.canCloseOrder || this._closingOrder) return;
    this._closingOrder = true;
    wx.showModal({
      title: '关闭订单',
      content: '关闭后不能继续收款或返回开单页修改，确定关闭吗？',
      confirmText: '关闭订单',
      success: res => {
        if (!res.confirm) { this._closingOrder = false; return; }
        this.setData({ closingOrder: true });
        const url = app.globalData.requestPrefix + 'Order/CloseUnpaidCareOrder/' + encodeURIComponent(order.id)
          + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '');
        util.performWebRequest(url, {}).then(() => {
          this.setData({ 'order.closed': 1, 'payment.canCloseOrder': false, 'payment.canModifyOrder': false, 'payment.showGoPay': false });
          wx.showToast({ title: '订单已关闭', icon: 'success' });
          this.loadOrder();
        }).catch(() => { this.loadOrder(); }).finally(() => {
          this._closingOrder = false;
          this.setData({ closingOrder: false });
        });
      },
      fail: () => { this._closingOrder = false; },
    });
  },

  onViewCardPurchase() {
    const sale = this.data.order && this.data.order.careCardSale;
    if (sale && sale.retailOrderId)
      wx.navigateTo({ url: '/pages/admin/retail/retail_order_detail?id=' + sale.retailOrderId });
  },

  onTogglePayment() {
    this.setData({ 'payment.expanded': !this.data.payment.expanded });
  },

  // 卡券 icon：点击 toast 该装备所用卡/券详情。券名不在 care 上，首次点按 code 拉取并缓存
  onBenefitTap(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    if (!care) return;
    if (care.use_card && care.card_id) {
      wx.showToast({ title: '会员卡：' + (care.card_name || '会员卡'), icon: 'none', duration: 3000 });
      return;
    }
    const code = String(care.ticket_code || '').trim();
    if (!code) return;
    this._ticketNameCache = this._ticketNameCache || {};
    if (this._ticketNameCache[code]) {
      wx.showToast({ title: '优惠券：' + this._ticketNameCache[code] + '（' + code + '）', icon: 'none', duration: 3000 });
      return;
    }
    data.getTicket(code).then((ticket) => {
      const name = (ticket && ticket.name) || '';
      if (name) that._ticketNameCache[code] = name;
      wx.showToast({ title: '优惠券：' + (name ? name + '（' + code + '）' : code), icon: 'none', duration: 3000 });
    }).catch(() => {
      wx.showToast({ title: '优惠券：' + code, icon: 'none', duration: 3000 });
    });
  },

  onOrderMemoEditTap() {
    const order = this.data.order;
    this.setData({ orderMemoEditing: true, orderMemoDraft: (order && order.memo) || '' });
  },

  onOrderMemoCancel() {
    const order = this.data.order;
    this.setData({ orderMemoEditing: false, orderMemoDraft: (order && order.memo) || '' });
  },

  onOrderMemoInput(e) {
    this.setData({ orderMemoDraft: e.detail.value || '' });
  },

  onSaveOrderMemo() {
    const that = this;
    const order = this.data.order;
    if (!order || this.data.savingOrderMemo) return;
    const nextMemo = (this.data.orderMemoDraft || '').trim();
    const currentMemo = (order.memo || '').trim();
    if (nextMemo === currentMemo) {
      this.setData({ orderMemoEditing: false });
      return;
    }
    const payload = { ...order, memo: nextMemo };
    this.setData({ savingOrderMemo: true });
    data.updateOrderPromise(payload, '养护订单详情页修改备注', app.globalData.sessionKey)
      .then((updated) => {
        that.setData({ savingOrderMemo: false, orderMemoEditing: false });
        that._rawCares = updated.cares || [];
        that.renderOrder(updated);
        wx.showToast({ title: '备注已保存', icon: 'success' });
      })
      .catch(() => {
        that.setData({ savingOrderMemo: false });
      });
  },

  onOpenRefundPopup() {
    // 防御性守卫：可退金额为 0 时不开窗（与 wxml 按钮置灰一致）
    if (!this.data.payment.canRefund) {
      const sale = this.data.order && this.data.order.careCardSale;
      wx.showToast({ title: sale && sale.refundMessage || '无可退款金额', icon: 'none' });
      return;
    }
    const cares = this.data.cares || [];
    const order = this.data.order;
    const cancelledCare = cares.find((c) => c.is_cancel);
    const defaultMemo = (cancelledCare && cancelledCare.cancel_reason) || '';
    this.setData({
      refundPopup: {
        show: true,
        amount: order.careCardSale ? String(Math.round((order.paidAmount || 0) * 100) / 100) : '',
        memo: defaultMemo,
        refunding: false,
        offlineConfirmed: false,
      },
    });
  },

  onCloseRefundPopup() {
    if (this.data.refundPopup.refunding) return;
    this.setData({
      'refundPopup.show': false,
      'refundPopup.amount': '',
      'refundPopup.memo': '',
    });
  },

  onRefundAmountInput(e) {
    this.setData({ 'refundPopup.amount': e.detail.value || '' });
  },

  onRefundMemoInput(e) {
    this.setData({ 'refundPopup.memo': e.detail.value || '' });
  },

  _buildRefundPayload(order, refundAmount, memo) {
    // 先退微信 / 支付宝 / 现金等，剩下的才退储值（储值部分自动退回会员储值账户）
    const payments = depositPart.orderPaymentsForRefund((order.availablePayments || []).filter((p) => p.status === '支付成功'));
    const refunds = [];
    let remain = Math.round(refundAmount * 100) / 100;
    for (let i = 0; i < payments.length && remain > 0; i++) {
      const p = payments[i];
      const unRefunded = Math.round((Number(p.unRefundedAmount) || 0) * 100) / 100;
      if (unRefunded <= 0) continue;
      const splitAmount = Math.min(unRefunded, remain);
      if (splitAmount <= 0) continue;
      refunds.push({
        id: 0,
        payment_id: p.id,
        amount: Math.round(splitAmount * 100) / 100,
        reason: memo,
      });
      remain = Math.round((remain - splitAmount) * 100) / 100;
    }
    if (remain > 0) return null;
    return refunds;
  },

  onConfirmRefund() {
    const that = this;
    const order = this.data.order;
    if (!order || this.data.refundPopup.refunding) return;
    const amountText = (this.data.refundPopup.amount || '').trim();
    const memo = (this.data.refundPopup.memo || '').trim();
    const refundAmount = Number(amountText);
    if (!amountText || Number.isNaN(refundAmount) || refundAmount <= 0) {
      wx.showToast({ title: '请填写正确退款金额', icon: 'none' });
      return;
    }
    if (!memo) {
      wx.showToast({ title: '请填写退款备注', icon: 'none' });
      return;
    }
    const hasOfflinePayment = order.careCardSale && order.careCardSale.refundStatus !== 'processing'
      && (order.availablePayments || []).some(p => p.status === '支付成功'
        && ['现金', 'POS机刷卡', '京东收银'].includes((p.pay_method || '').trim()));
    if (hasOfflinePayment && !this.data.refundPopup.offlineConfirmed) {
      wx.showModal({
        title: '确认线下退款',
        content: '订单包含线下收款。请先完成对应的线下退款，再确认登记；其他渠道将按原路发起退款。',
        confirmText: '已线下退款',
        success(res) {
          if (res.confirm) that.setData({ 'refundPopup.offlineConfirmed': true }, () => that.onConfirmRefund());
        },
      });
      return;
    }
    const remain = Math.round(((order.paidAmount || 0) - (order.refundAmount || 0)) * 100) / 100;
    if (!order.careCardSale && refundAmount > remain) {
      wx.showToast({ title: '超额退款', icon: 'none' });
      return;
    }
    if (order.careCardSale && Math.round(refundAmount * 100) !== Math.round((order.paidAmount || 0) * 100)) {
      wx.showToast({ title: '含卡订单只允许整单退款', icon: 'none' });
      return;
    }
    const refunds = order.careCardSale
      ? (order.availablePayments || []).filter(p => p.status === '支付成功' && p.is_debt != 1)
        .map(p => ({ id: 0, payment_id: p.id, amount: Math.round(p.amount * 100) / 100, reason: memo }))
      : this._buildRefundPayload(order, refundAmount, memo);
    if (!refunds || refunds.length === 0) {
      wx.showToast({ title: '无可退款支付记录', icon: 'none' });
      return;
    }
    this.setData({ 'refundPopup.refunding': true });
    const staffLevel = Number((app.globalData.staff || {}).title_level || 0);
    const needsCheck = staffLevel >= 100 && staffLevel < 200;
    const submitRequest = () => data.requestCareRefundApprovalPromise(order.id, refunds, app.globalData.sessionKey)
      .then(() => ({ requested: true }));
    const submitRefund = () => data.refundPromise(order.id, refunds, app.globalData.sessionKey)
      .then(() => ({ requested: false }))
      .catch(err => {
        // 预检查之后若有人开始工序，由后端再次拦截并改为提交申请。
        if (needsCheck && String(err).indexOf('养护已开始，请提交退款申请') >= 0) return submitRequest();
        throw err;
      });
    const action = needsCheck
      ? data.careRefundApprovalRequiredPromise(order.id, app.globalData.sessionKey)
        .then(result => result && result.required ? submitRequest() : submitRefund())
      : submitRefund();
    action.then((result) => {
        that.setData({
          'refundPopup.refunding': false,
          'refundPopup.show': false,
          'refundPopup.amount': '',
          'refundPopup.memo': '',
        });
        if (result.requested) {
          wx.showToast({ title: '退款申请已提交，等待店长授权', icon: 'none', duration: 3000 });
          that.loadOrder();
          return;
        }
        wx.showToast({ title: '退款处理中', icon: 'none' });
        that._startRefundSync(order, refunds);
      })
      .catch(() => {
        that.setData({ 'refundPopup.refunding': false });
      });
  },

  onMemberDetail() {
    const memberId = Number(this.data.order && this.data.order.member_id);
    if (!Number.isSafeInteger(memberId) || memberId <= 0) return;
    wx.navigateTo({ url: '/pages/admin/member/member_detail?id=' + memberId });
  },

  onCall() {
    const num = this.data.order && this.data.order.contact_num;
    if (num) wx.makePhoneCall({ phoneNumber: num });
  },

  onPhotoTap(e) {
    const cidx = this._careIdx(e);
    const idx = Number(e.currentTarget.dataset.idx);
    const urls = this.data.cares[cidx]._photos.map((p) => p.url);
    wx.previewImage({ urls, current: urls[idx] });
  },

  onPickProofTap(e) {
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    if (care && care._pickUrl) wx.previewImage({ urls: [care._pickUrl] });
  },

  /* ---------- 维修留证：维修前 / 维修后的照片或视频 ---------- */
  // 点「+」：拍照 / 录视频 / 从相册选（照片和视频都行），传完存成这件装备的「维修前」或「维修后」
  onRepairMediaAdd(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    if (!care || !care._repairEditable) return;
    const stage = e.currentTarget.dataset.stage === 'after' ? repairMedia.STAGE_AFTER : repairMedia.STAGE_BEFORE;
    const have = (stage === repairMedia.STAGE_AFTER ? care._repairAfter : care._repairBefore).length;
    const room = repairMedia.MAX_PER_STAGE - have;
    if (room <= 0) {
      wx.showToast({ title: '最多放 ' + repairMedia.MAX_PER_STAGE + ' 个', icon: 'none' });
      return;
    }
    if (this._repairBusy) {
      wx.showToast({ title: '上一批还在上传，请稍等', icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: room,
      mediaType: ['image', 'video'],
      sourceType: ['camera', 'album'],
      sizeType: ['compressed'],
      maxDuration: repairMedia.MAX_VIDEO_SECONDS,
      camera: 'back',
      success(res) { that._uploadRepairMedia(care.id, stage, res.tempFiles || []); },
      fail() { /* 用户取消，不用提示 */ },
    });
  },

  // 一个一个传（每个都读最新的装备再追加，不会把前一个冲掉）
  async _uploadRepairMedia(careId, stage, files) {
    const picked = (files || []).filter(Boolean);
    const tooBig = picked.map(repairMedia.checkPickedFile).filter(Boolean);
    if (tooBig.length > 0) wx.showToast({ title: tooBig[0], icon: 'none', duration: 3000 });
    const todo = picked.filter((f) => !repairMedia.checkPickedFile(f));
    if (todo.length === 0) return;
    this._repairBusy = true;
    let done = 0;
    let failed = 0;
    for (let i = 0; i < todo.length; i++) {
      wx.showLoading({ title: '上传中 ' + (i + 1) + '/' + todo.length, mask: true });
      try {
        await this._uploadOneRepairMedia(careId, stage, todo[i]);
        done += 1;
      } catch (err) {
        console.warn('repair media upload failed', err);
        failed += 1;
      }
    }
    wx.hideLoading();
    this._repairBusy = false;
    wx.showToast({
      title: failed > 0 ? ('成功 ' + done + ' 个，失败 ' + failed + ' 个，请重试失败的') : '已上传',
      icon: failed > 0 ? 'none' : 'success',
      duration: failed > 0 ? 3000 : 1500,
    });
    this.loadOrder();
  },

  async _uploadOneRepairMedia(careId, stage, file) {
    const sessionKey = app.globalData.sessionKey;
    const uploaded = await data.uploadFilePromise(null, file.tempFilePath, '养护' + stage, file.fileType, sessionKey);
    if (!uploaded || !uploaded.id) throw new Error('上传没有返回文件');
    let saved = uploaded;
    // 视频的封面图是方块里显示的图；封面传不上不影响视频本身
    if (file.fileType === 'video' && file.thumbTempFilePath) {
      try {
        saved = await data.uploadFilePromise(uploaded.id, file.thumbTempFilePath, null, null, sessionKey);
      } catch (err) { saved = uploaded; }
    }
    // 读最新的装备再追加：后端按 id 对比整份照片，用旧数据提交会把别处刚传的当成删掉
    const order = await data.getOrderByStaffPromise(this.data.orderId, sessionKey);
    const fresh = ((order && order.cares) || []).find((c) => c.id === careId);
    if (!fresh) throw new Error('找不到这件装备');
    const payload = { ...fresh };
    payload.careImages = repairMedia.withNewMediaRow(fresh.careImages, fresh.id, saved.id, stage);
    payload.tasks = fresh.tasks;
    await data.updateCarePromise(payload, '养护' + stage + '上传', sessionKey);
  },

  // 点缩略图：照片、视频放在一起预览
  onRepairMediaTap(e) {
    const care = this.data.cares[this._careIdx(e)];
    if (!care) return;
    const list = e.currentTarget.dataset.stage === 'after' ? care._repairAfter : care._repairBefore;
    const idx = Number(e.currentTarget.dataset.idx) || 0;
    const sources = (list || []).map((m) => (m.isVideo
      ? { url: m.url, type: 'video', poster: m.poster || undefined }
      : { url: m.url, type: 'image' }));
    if (sources.length === 0) return;
    wx.previewMedia({ sources, current: Math.min(idx, sources.length - 1) });
  },

  // 删掉传错的（维修任务没做完之前才能删；删了不能恢复）
  onRepairMediaRemove(e) {
    const that = this;
    const care = this.data.cares[this._careIdx(e)];
    const rowId = Number(e.currentTarget.dataset.id);
    if (!care || !care._repairEditable || !rowId) return;
    wx.showModal({
      title: '删除',
      content: '确认删除这个照片 / 视频吗？删除后不能恢复。',
      success(res) {
        if (!res.confirm) return;
        that._removeRepairMedia(care.id, rowId);
      },
    });
  },

  async _removeRepairMedia(careId, rowId) {
    wx.showLoading({ title: '删除中', mask: true });
    try {
      const sessionKey = app.globalData.sessionKey;
      const order = await data.getOrderByStaffPromise(this.data.orderId, sessionKey);
      const fresh = ((order && order.cares) || []).find((c) => c.id === careId);
      const row = fresh && (fresh.careImages || []).find((im) => im.id === rowId);
      // 只删维修前 / 维修后的留证，普通装备照片不在这里删
      if (!row || !repairMedia.isRepairStage(row.title)) throw new Error('不是维修留证');
      const payload = { ...fresh };
      payload.careImages = repairMedia.withoutMediaRow(fresh.careImages, fresh.id, rowId);
      payload.tasks = fresh.tasks;
      await data.updateCarePromise(payload, '养护维修留证删除', sessionKey);
      wx.hideLoading();
      this.loadOrder();
    } catch (err) {
      wx.hideLoading();
      console.warn('repair media remove failed', err);
      wx.showToast({ title: '删除失败', icon: 'none' });
    }
  },

  // careImages 去导航（防后端 EF 图附加撞键；既有行保留全部标量字段，create_date 等不被冲掉）
  _stripImageNavs(careImages, careId) {
    return (careImages || []).map((im) => {
      const keep = { ...im };
      delete keep.image;
      delete keep.care;
      keep.care_id = careId;
      keep.image_id = keep.image_id || (im.image && im.image.id) || 0;
      return keep;
    });
  },

  /* ---------- 安全检查 ---------- */
  onSafeFieldBlur(e) {
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const field = e.currentTarget.dataset.field; // height/weight/gap/front_din/rear_din/left_angle/right_angle
    const value = e.detail.value;
    this.setData({ ['cares[' + cidx + '].' + field]: value });
    // 同步写入页面级草稿：确认安全前的无关操作（如保存装备信息）触发的重载不会冲掉这次编辑
    if (care && this._uiState) {
      const draft = this._uiState.safeCheck[care.id] || (this._uiState.safeCheck[care.id] = {});
      draft[field] = value;
    }
  },

  onSafeMemoBlur(e) {
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const value = e.detail.value;
    this.setData({ ['cares[' + cidx + ']._safeMemoDraft']: value });
    if (care && this._uiState) {
      const draft = this._uiState.safeCheck[care.id] || (this._uiState.safeCheck[care.id] = {});
      draft.memo = value;
    }
  },

  // 安检面板内直接补传装备照片（上传即落库，不等「确认安全」才被照片校验拦下）
  onSafePhotoRead(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const uploadFile = e.detail.file;
    const pending = [{
      url: uploadFile.tempFilePath,
      thumb: uploadFile.thumb || uploadFile.tempFilePath,
      status: 'uploading', message: '上传中',
    }];
    this.setData({ ['cares[' + cidx + ']._safePhotoFiles']: pending });
    data.uploadFilePromise(null, uploadFile.tempFilePath, '养护开单', uploadFile.type, app.globalData.sessionKey)
      .then((uploaded) => data.uploadFilePromise(uploaded.id, uploadFile.thumb || uploadFile.tempFilePath,
        null, null, app.globalData.sessionKey))
      .then((withThumb) => {
        // 以服务端原始 care 为基底追加新 careImage（UpdateCare 按 id diff：既有行原样保留、id=0 插入）
        const raw = (that._rawCares || [])[cidx];
        if (!raw) return Promise.reject();
        const payload = { ...raw };
        payload.careImages = that._stripImageNavs(raw.careImages, raw.id)
          .concat([{ id: 0, care_id: raw.id, image_id: withThumb.id, valid: true }]);
        payload.tasks = raw.tasks;
        return data.updateCarePromise(payload, '安全检查补传照片', app.globalData.sessionKey);
      })
      .then(() => {
        wx.showToast({ title: '照片已上传', icon: 'success' });
        that.loadOrder();
      })
      .catch(() => {
        wx.showToast({ title: '照片上传失败', icon: 'none' });
        that.setData({ ['cares[' + cidx + ']._safePhotoFiles']: [] });
      });
  },

  onSafeCheck(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    if (this.data.order.type === '内部养护') {
      if (care._safeSubmitting) return;
      const safeTask = (care.tasks || []).find((t) => t.task_name === '安全检查' && t.valid !== 0);
      if (!safeTask) {
        wx.showToast({ title: '缺少安检任务', icon: 'error' });
        return;
      }
      this.setData({ ['cares[' + cidx + ']._safeSubmitting']: true });
      data.updateCareTaskStatusPromise(safeTask.id, '已完成', '养护详情页安全检查',
        app.globalData.sessionKey, null, null, care._safeMemoDraft || '').then(() => {
        wx.showToast({ title: '安全确认完成', icon: 'success' });
        that.loadOrder();
      }).catch(() => {
        wx.showToast({ title: '安全确认失败，请重试', icon: 'none' });
      }).finally(() => {
        const index = (that.data.cares || []).findIndex(item => item.id === care.id);
        if (index >= 0) that.setData({ ['cares[' + index + ']._safeSubmitting']: false });
      });
      return;
    }
    if (!String(care.brand || '').trim()) {
      wx.showToast({ title: '请先补全品牌', icon: 'none' });
      return;
    }
    if (!String(care.scale || '').trim()) {
      wx.showToast({ title: '请先补全长度', icon: 'none' });
      return;
    }
    if (!care._photos || care._photos.length === 0) {
      wx.showToast({ title: '请先补全照片', icon: 'none' });
      return;
    }
    if (!care.height) {
      wx.showToast({ title: '身高必填', icon: 'error' });
      return;
    }
    if (care.equipment === '双板' && (!care.front_din || !care.rear_din)) {
      wx.showToast({ title: '脱落值必填', icon: 'error' });
      return;
    }
    wx.showModal({
      title: '安全检查确认',
      content: '确认所填参数皆为真实准确的数值，您将成为顾客本次养护的安全负责人。',
      success(res) {
        if (!res.confirm) return;
        // 先落安检数据，再置任务完成（对齐旧页流程）
        const payload = { ...care };
        // 去掉派生字段，避免后端 diff 日志噪音
        Object.keys(payload).forEach((k) => { if (k.indexOf('_') === 0) delete payload[k]; });
        payload.careImages = that._stripImageNavs(care.careImages, care.id);
        payload.tasks = care.tasks;
        const safeTask = (care.tasks || []).find((t) => t.task_name === '安全检查');
        if (!safeTask) {
          wx.showToast({ title: '缺少安检任务', icon: 'error' });
          return;
        }
        data.updateCarePromise(payload, '安全检查', app.globalData.sessionKey).then(() => {
          // taskMemo 显式带上（哪怕空串），落进 CareTask.memo；scene 仍保留场景字符串供审计日志用
          return data.updateCareTaskStatusPromise(safeTask.id, '已完成', '养护详情页安全检查',
            app.globalData.sessionKey, null, null, care._safeMemoDraft || '');
        }).then(() => {
          wx.showToast({ title: '安全确认完成', icon: 'success' });
          that.loadOrder();
        }).catch(() => {});
      },
    });
  },

  /* ---------- 任务开始 / 结束（按实际时间引导；安全检查除外） ---------- */
  onTaskStart(e) {
    const that = this;
    if (this.data.refundSyncPending || this.data.refundPopup.refunding) {
      wx.showToast({ title: '退款处理中，请等待订单刷新', icon: 'none' });
      return;
    }
    const taskId = Number(e.currentTarget.dataset.taskId);
    const taskName = e.currentTarget.dataset.taskName || '任务';
    // 安全检查不记录开始耗时：直接填写检查项后点「确认安全」。
    if (taskName === '安全检查') {
      wx.showToast({ title: '请填写后点确认安全', icon: 'none' });
      return;
    }
    // 修刃：角度改过、标签存根还没重新打印，不能开始（后端也拦，这里提前说明）
    if (taskName === edgeLabel.EDGE_TASK_NAME) {
      const edgeCare = this.data.cares[this._careIdx(e)];
      if (edgeLabel.startBlockedMessage(edgeCare)) {
        wx.showToast({ title: '修刃角度改过了，请先重新打印标签存根', icon: 'none', duration: 2500 });
        return;
      }
    }
    // 维修：开始前必须已上传维修前的照片或视频
    if (taskName === '维修') {
      const startCare = this.data.cares[this._careIdx(e)];
      const gate = repairMedia.repairGate(startCare && startCare.careImages, 'start');
      if (gate) {
        wx.showToast({ title: gate, icon: 'none', duration: 2500 });
        return;
      }
    }
    wx.showModal({
      title: '开始任务',
      content: '点击确定后将记录「' + taskName + '」的实际开始时间，请确保现在开始操作。',
      success(res) {
        if (!res.confirm) return;
        data.updateCareTaskStatusPromise(taskId, '已开始', '养护详情页', app.globalData.sessionKey, null, null)
          .then(() => { that.loadOrder(); }).catch(() => {});
      },
    });
  },

  /* ---------- 修改修刃角度（修刃开始之前；改了要重新打印标签存根） ---------- */
  onEditEdgeDegree(e) {
    const that = this;
    const care = this.data.cares[this._careIdx(e)];
    if (!care) return;
    const edgeTask = (care._tasks || []).find((t) => t.task_name === edgeLabel.EDGE_TASK_NAME && t.valid !== 0);
    const why = edgeLabel.whyCannotEdit(care, edgeTask);
    if (why) {
      wx.showToast({ title: why, icon: 'none', duration: 2500 });
      return;
    }
    const current = edgeLabel.printedDegree(care.edge_degree);
    wx.showModal({
      title: '修改修刃角度',
      content: current,
      editable: true,
      placeholderText: '0～90，可带一位小数',
      success(res) {
        if (!res.confirm) return;
        const parsed = edgeLabel.parseAngle(res.content);
        if (!parsed.ok) {
          wx.showToast({ title: parsed.error, icon: 'none', duration: 2500 });
          return;
        }
        if (parsed.value === current) return;
        data.setCareEdgeDegreePromise(care.id, parsed.value, app.globalData.sessionKey)
          .then((newCare) => {
            that.loadOrder();
            if (edgeLabel.isPending(newCare)) {
              wx.showToast({ title: '角度已改为 ' + parsed.value + '°，请重新打印标签存根', icon: 'none', duration: 3000 });
            }
          })
          // 服务器拒绝（比如别人刚开始了修刃）：接口层已提示原因，这里刷新让页面和服务器对齐
          .catch(() => { that.loadOrder(); });
      },
    });
  },

  /* ---------- 修刃角度的修改历史：改过几次、谁什么时候从几度改成几度、重新打印过几次 ---------- */
  onShowEdgeHistory(e) {
    const that = this;
    const care = this.data.cares[this._careIdx(e)];
    if (!care) return;
    // 每次打开记一个序号：慢响应回来时弹窗已经关了、或已经换成另一件装备，就不能再改弹窗内容
    const seq = (this._edgeHistorySeq || 0) + 1;
    this._edgeHistorySeq = seq;
    this.setData({
      edgeHistory: {
        show: true,
        loading: true,
        failed: false,
        careTitle: care._title || '',
        current: edgeLabel.printedDegree(care.edge_degree),
        pendingNote: edgeLabel.isPending(care)
          ? '标签上还是 ' + String(care.label_edge_degree).trim() + '°，需要重新打印标签存根' : '',
        rows: [],
      },
    });
    data.getCareEdgeHistoryPromise(care.id, app.globalData.sessionKey)
      .then((list) => {
        if (that._edgeHistorySeq !== seq) return;
        const rows = edgeLabel.historyRows(list).map((row) => {
          const src = row.source;
          const when = src.time ? new Date(src.time) : null;
          return {
            kind: row.kind,
            title: row.title,
            detail: row.detail,
            staffName: src.staffName || '',
            timeStr: when && !isNaN(when.valueOf()) ? util.formatDate(when) + ' ' + that._timeStr(when) : '',
          };
        });
        that.setData({ 'edgeHistory.loading': false, 'edgeHistory.failed': false, 'edgeHistory.rows': rows });
      })
      // 失败原因（没权限、断网）接口层已经提示过，这里只把弹窗从「加载中」放出来
      .catch(() => {
        if (that._edgeHistorySeq !== seq) return;
        that.setData({ 'edgeHistory.loading': false, 'edgeHistory.failed': true });
      });
  },

  onCloseEdgeHistory() {
    this._edgeHistorySeq = (this._edgeHistorySeq || 0) + 1;
    this.setData({ 'edgeHistory.show': false });
  },

  /* ---------- 备注修改历史（顶部订单备注 + 装备单项备注共用） ---------- */
  onShowOrderMemoHistory() {
    const order = this.data.order;
    if (!order || !order.id) return;
    this._openMemoHistory('订单备注修改记录', order.code || ('订单 #' + order.id),
      () => data.getOrderMemoHistoryPromise(order.id, app.globalData.sessionKey));
  },

  onShowCareMemoHistory(e) {
    const care = this.data.cares[this._careIdx(e)];
    if (!care) return;
    this._openMemoHistory('装备备注修改记录', care._title || '',
      () => data.getCareMemoHistoryPromise(care.id, app.globalData.sessionKey));
  },

  _openMemoHistory(title, subTitle, fetchFn) {
    const that = this;
    const seq = (this._memoHistorySeq || 0) + 1;
    this._memoHistorySeq = seq;
    this.setData({
      memoHistory: {
        show: true,
        loading: true,
        failed: false,
        title: title,
        subTitle: subTitle || '',
        rows: [],
      },
    });
    fetchFn()
      .then((list) => {
        if (that._memoHistorySeq !== seq) return;
        const rows = (Array.isArray(list) ? list : []).map((item) => {
          const when = item && item.time ? new Date(item.time) : null;
          const fromRaw = item && item.from != null ? String(item.from).trim() : '';
          const toRaw = item && item.to != null ? String(item.to).trim() : '';
          return {
            fromText: fromRaw || '（无）',
            toText: toRaw || '（已清空）',
            staffName: (item && item.staffName) || '未记录',
            timeStr: when && !isNaN(when.valueOf()) ? util.formatDate(when) + ' ' + that._timeStr(when) : '',
          };
        });
        that.setData({ 'memoHistory.loading': false, 'memoHistory.failed': false, 'memoHistory.rows': rows });
      })
      .catch(() => {
        if (that._memoHistorySeq !== seq) return;
        that.setData({ 'memoHistory.loading': false, 'memoHistory.failed': true });
      });
  },

  onCloseMemoHistory() {
    this._memoHistorySeq = (this._memoHistorySeq || 0) + 1;
    this.setData({ 'memoHistory.show': false });
  },

  onTaskEnd(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const taskId = Number(e.currentTarget.dataset.taskId);
    const care = this.data.cares[cidx];
    const task = (care._tasks || []).find((t) => t.id === taskId);
    if (!task) return;
    const myStaffId = (app.globalData.staff || {}).id;
    // 他人执行中的任务只能强行中止（对齐旧页）
    if (task.staff_id && task.staff_id !== myStaffId) {
      wx.showModal({
        title: '确认强行中止任务',
        content: '本任务是 ' + (task._staffName || '他人') + ' 在执行，确认强行中止吗？',
        success(res) {
          if (res.confirm) that._commitTaskEnd(taskId, '强行中止');
        },
      });
      return;
    }
    // 维修：结束前必须已上传维修后的照片或视频（强行中止他人的任务不查，上面已经走掉了）
    if (task.task_name === '维修') {
      const gate = repairMedia.repairGate(care.careImages, 'end');
      if (gate) {
        wx.showToast({ title: gate, icon: 'none', duration: 2500 });
        return;
      }
    }
    const elapsedMs = task.start_time ? (Date.now() - new Date(task.start_time).valueOf()) : 0;
    const durStr = this._fmtDuration(elapsedMs);
    wx.showModal({
      title: '确认任务结束',
      content: '「' + task.task_name + '」实际耗时 ' + durStr + '。',
      success(res) {
        if (!res.confirm) return;
        that._commitTaskEnd(taskId, '已完成');
      },
    });
  },

  _commitTaskEnd(taskId, status) {
    const that = this;
    data.updateCareTaskStatusPromise(taskId, status, '养护详情页', app.globalData.sessionKey, null, null)
      .then(() => { that.loadOrder(); }).catch(() => {});
  },

  /* ---------- 寄存或快递（非雪季） ---------- */
  onDealMethodTap(e) {
    const cidx = this._careIdx(e);
    const tidx = Number(e.currentTarget.dataset.tidx);
    const method = e.currentTarget.dataset.method;
    this.setData({ ['cares[' + cidx + ']._tasks[' + tidx + '].deal_method']: method });
  },

  onStoreMemoBlur(e) {
    const cidx = this._careIdx(e);
    const tidx = Number(e.currentTarget.dataset.tidx);
    this.setData({ ['cares[' + cidx + ']._tasks[' + tidx + '].store_memo']: e.detail.value });
  },

  onStoreConfirm(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const tidx = Number(e.currentTarget.dataset.tidx);
    const task = this.data.cares[cidx]._tasks[tidx];
    if (!task.deal_method) {
      wx.showToast({ title: '必须选择寄存方式', icon: 'error' });
      return;
    }
    if (task.deal_method === '快递' && !task.store_memo) {
      wx.showToast({ title: '必须填写快递单号', icon: 'error' });
      return;
    }
    wx.showModal({
      title: '确认',
      content: '寄存方式为：' + task.deal_method + (task.deal_method === '快递' ? '，快递单号：' + task.store_memo : ''),
      success(res) {
        if (!res.confirm) return;
        data.updateCareTaskStatusPromise(task.id, '已完成', '非雪季养护',
          app.globalData.sessionKey, task.deal_method, task.store_memo)
          .then(() => { that.loadOrder(); }).catch(() => {});
      },
    });
  },

  /* ---------- 发板核销：四方式（扫码取板 / 验证码 / 拍照凭证 / 店长确认） ---------- */
  onVeriTypeTap(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const type = e.currentTarget.dataset.type;
    const care = this.data.cares[cidx];
    if (!care) return;
    if (care._veriType === type) {
      // 已选中扫码取板但上次因取消原因未填未生成二维码：允许原地重试，不需要再点「生成二维码」
      if (type === '扫码取板') this._openScan(cidx);
      return;
    }
    // 切走扫码态先关闭会话
    if (care._veriType === '扫码取板') this._closeScan();
    this._uiState.veriType[care.id] = type;
    this.setData({ ['cares[' + cidx + ']._veriType']: type });
    if (type === '扫码取板') {
      this._openScan(cidx);
    } else if (type === '验证码') {
      const order = this.data.order || {};
      const m = order.member || {};
      const name = m.title || order.contact_name || '顾客';
      const cell = m.cell || order.contact_num || '';
      wx.showModal({
        title: '即将发送取板码',
        content: '取板码将通过公众号消息发送给【' + name + '】手机号【' + cell + '】',
        success(res) {
          if (res.confirm) that._sendVeriCode(cidx);
        },
      });
    }
  },

  // 取消原因：care._cancelMode 由 _renderCare 按任务状态自动判定（非用户手动开关），
  // 只要还有任务未完成（不含发板本身）就处于取消阶段，此时该核销面板只提供取消、不提供正常发板。
  onCancelReasonBlur(e) {
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const value = e.detail.value;
    this.setData({ ['cares[' + cidx + ']._cancelReason']: value });
    if (care && this._uiState) {
      this._uiState.cancelReason[care.id] = value;
    }
    if ((value || '').trim() && this.data.cancelModal.reasonMissing) {
      this.setData({ 'cancelModal.reasonMissing': false });
    }
  },

  // 取消是少数情况：单独一个弹窗承载（原因 + 四方式核验），不常驻在页面上
  onOpenCancelModal(e) {
    const cidx = this._careIdx(e);
    clearTimeout(this._reasonFocusTimer);
    this.setData({ cancelModal: { show: true, cidx, reasonMissing: false, reasonFocus: false } });
  },
  onCloseCancelModal() {
    this._closeScan();
    clearTimeout(this._reasonFocusTimer);
    this.setData({ 'cancelModal.show': false, 'cancelModal.reasonFocus': false });
  },

  // 非取消模式：{ ok:true, isCancel:false }；取消模式下原因必填，未填返回 { ok:false }（已 toast）
  _resolveCancelParams(care) {
    if (!care._cancelMode) return { ok: true, isCancel: false, reason: undefined };
    const reason = (care._cancelReason || '').trim();
    if (!reason) {
      wx.showToast({ title: '请填写取消原因', icon: 'none' });
      this._flagMissingReason();
      return { ok: false };
    }
    return { ok: true, isCancel: true, reason };
  },

  // 星号变红并把焦点放到原因输入框。focus 只有由 false 变 true 才生效；
  // 延后置 true 是因为 textarea 的失焦可能晚于按钮点击，立即聚焦会被它抵消。
  _flagMissingReason() {
    clearTimeout(this._reasonFocusTimer);
    this.setData({ 'cancelModal.reasonMissing': true, 'cancelModal.reasonFocus': false });
    this._reasonFocusTimer = setTimeout(() => this.setData({ 'cancelModal.reasonFocus': true }), 100);
  },

  _sendVeriCode(cidx) {
    const care = this.data.cares[cidx];
    data.createCareVerifyCodePromise(care.id, app.globalData.sessionKey).then(() => {
      wx.showToast({ title: '发送成功', icon: 'success' });
    }).catch(() => {});
  },

  onSendVeriCode(e) {
    // 「重新发送」按钮（进入验证码面板时已确认过一次）
    this._sendVeriCode(this._careIdx(e));
  },

  onVeriCodeInput(e) {
    this.setData({ veriCode: e.detail.value });
  },

  onVeriCodeConfirm(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const code = (this.data.veriCode || '').trim();
    // 取消原因排在取板码前面，两个都没填时先提示原因
    const cp = this._resolveCancelParams(care);
    if (!cp.ok) return;
    if (!code) {
      wx.showToast({ title: '请输入取板码', icon: 'none' });
      return;
    }
    const prevCoupons = (this.data.grantedCoupons || []).slice();
    this.setData({ veriCode: '' });
    data.veriCareFinishCodePromise(care.id, code, app.globalData.sessionKey, cp.isCancel, cp.reason).then((updatedCare) => {
      wx.showToast({ title: cp.isCancel ? '已取消' : '验证通过', icon: 'success' });
      if (cp.isCancel) that.setData({ 'cancelModal.show': false });
      that.loadOrder({ checkCouponsSince: cp.isCancel ? null : prevCoupons,
        checkExistingFoodVouchers: !cp.isCancel, actionCoupons: that._extractCareCoupons(updatedCare) });
    }).catch(() => {});
  },

  onMasterFinish(e) {
    const that = this;
    const care = this.data.cares[this._careIdx(e)];
    const finishTask = (care._tasks || []).find((t) => t.task_name === '发板');
    if (!finishTask) return;
    const cp = this._resolveCancelParams(care);
    if (!cp.ok) return;
    const prevCoupons = (this.data.grantedCoupons || []).slice();
    wx.showModal({
      title: cp.isCancel ? '确认取消' : '确认发板',
      content: cp.isCancel ? ('确认取消本件养护？原因：' + cp.reason) : '请核实取板人和会员本人的关系。',
      success(res) {
        if (!res.confirm) return;
        data.updateCareTaskStatusPromise(finishTask.id, '已完成', '店长确认',
          app.globalData.sessionKey, null, null, null, cp.isCancel, cp.reason)
          .then((updatedCare) => {
            wx.showToast({ title: cp.isCancel ? '已取消' : '发板完成', icon: 'success' });
            if (cp.isCancel) that.setData({ 'cancelModal.show': false });
            that.loadOrder({ checkCouponsSince: cp.isCancel ? null : prevCoupons,
              checkExistingFoodVouchers: !cp.isCancel, actionCoupons: that._extractCareCoupons(updatedCare) });
          }).catch(() => {});
      },
    });
  },

  // 拍照凭证：两段上传原图+缩略图 → 绑定取板凭证 → 完成发板（取消模式同样走这条链，仅末尾状态不同）
  onPickPhotoRead(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const finishTask = (care._tasks || []).find((t) => t.task_name === '发板');
    if (!finishTask) return;
    const cp = this._resolveCancelParams(care);
    if (!cp.ok) return;
    const prevCoupons = (this.data.grantedCoupons || []).slice();
    const uploadFile = e.detail.file;
    wx.showLoading({ title: '上传中', mask: true });
    data.uploadFilePromise(null, uploadFile.tempFilePath, '养护取板', uploadFile.type, app.globalData.sessionKey)
      .then((uploaded) => data.uploadFilePromise(uploaded.id, uploadFile.thumb || uploadFile.tempFilePath,
        null, null, app.globalData.sessionKey))
      .then((withThumb) => data.setCarePickImagePromise(care.id, withThumb.id, app.globalData.sessionKey))
      .then(() => data.updateCareTaskStatusPromise(finishTask.id, '已完成', '上传照片取板',
        app.globalData.sessionKey, null, null, null, cp.isCancel, cp.reason))
      .then((updatedCare) => {
        wx.hideLoading();
        wx.showToast({ title: cp.isCancel ? '已取消' : '拍照发板完成', icon: 'success' });
        if (cp.isCancel) that.setData({ 'cancelModal.show': false });
        that.loadOrder({ checkCouponsSince: cp.isCancel ? null : prevCoupons,
          checkExistingFoodVouchers: !cp.isCancel, actionCoupons: that._extractCareCoupons(updatedCare) });
      })
      .catch(() => {
        wx.hideLoading();
        wx.showToast({ title: '上传失败', icon: 'none' });
      });
  },

  /* ---------- 扫码取板（页面级单例：小程序码 + 轮询） ---------- */
  // 顾客用微信扫码直接进小程序 pages/order/care_pick_verify 验证本人（扫码人就是下单会员），
  // 本页每 1.5 秒查一次，验证通过就完成「发板」。取代原公众号带参码 care_veri_ + WebSocket queryqrscan。
  _openScan(cidx) {
    const that = this;
    const care = this.data.cares[cidx];
    if (!care) return;
    const cp = this._resolveCancelParams(care);
    if (!cp.ok) return;
    this._closeScan();
    // 供 _onScanResult 验证通过回调读取（含重新生成二维码场景，每次 open 都重新取当前值）
    this._scanCancelParams = cp;
    this._scan = { careId: care.id, qrCode: null, timer: null, finished: false };
    this.setData({ scanQr: { careId: care.id, url: '', status: 'loading' } });
    data.createCarePickByStaffPromise(care.id, app.globalData.sessionKey)
      .then((qrCode) => {
        if (!that._scan || that._scan.careId !== care.id) return; // 已被切走
        that._scan.qrCode = qrCode;
        const url = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(qrCode.qrText);
        that.setData({ scanQr: { careId: care.id, url, status: 'ready' } });
        that._scan.timer = setInterval(() => that._pollScan(), SCAN_POLL_INTERVAL);
      })
      .catch(() => {
        if (!that._scan || that._scan.careId !== care.id) return;
        that.setData({ 'scanQr.status': 'broken' });
      });
  },

  _pollScan() {
    const scan = this._scan;
    if (!scan || !scan.qrCode || scan.finished) return;
    const qrId = scan.qrCode.id;
    data.getCarePickByStaffPromise(qrId, app.globalData.sessionKey).then((res) => {
      // 网络抖动 / 偶发错误：等下一轮再查
      if (!res || res.code !== 0 || !res.data) return;
      const cur = this._scan;
      if (!cur || !cur.qrCode || cur.qrCode.id !== qrId || cur.finished) return; // 已换码 / 已关闭
      this._onScanResult(res.data);
    });
  },

  _onScanResult(view) {
    const that = this;
    const scan = this._scan;
    if (view.stage === 'waiting_scan') return;
    if (view.stage === 'need_member') {
      // 顾客已扫码，新微信号正在手机上授权手机号，继续等
      if (this.data.scanQr.status !== 'scanned') this.setData({ 'scanQr.status': 'scanned' });
      return;
    }
    scan.finished = true;
    const scanCareId = scan.careId;
    // 先取出，_closeScan() 会清掉 this._scanCancelParams
    const cp = this._scanCancelParams || { isCancel: false, reason: undefined };
    if (view.stage === 'matched') {
      const care = (this.data.cares || []).find((c) => c.id === scanCareId);
      const finishTask = care ? (care._tasks || []).find((t) => t.task_name === '发板') : null;
      const prevCoupons = (this.data.grantedCoupons || []).slice();
      this._closeScan();
      if (!finishTask) return;
      data.updateCareTaskStatusPromise(finishTask.id, '已完成', '扫码取板',
        app.globalData.sessionKey, null, null, null, cp.isCancel, cp.reason)
        .then((updatedCare) => {
          wx.showToast({ title: cp.isCancel ? '已取消' : '扫码发板完成', icon: 'success' });
          if (cp.isCancel) that.setData({ 'cancelModal.show': false });
          that.loadOrder({ checkCouponsSince: cp.isCancel ? null : prevCoupons,
            checkExistingFoodVouchers: !cp.isCancel, actionCoupons: that._extractCareCoupons(updatedCare) });
        }).catch(() => {});
    } else {
      this._closeScan();
      if (view.stage === 'mismatch') wx.showToast({ title: '顾客非本人', icon: 'error' });
      // 不是本人 / 二维码过期或作废：面板给「重新生成二维码」入口
      this.setData({ scanQr: { careId: scanCareId, url: '', status: 'broken' } });
    }
  },

  _closeScan() {
    const scan = this._scan;
    this._scanCancelParams = null;
    if (!scan) return;
    this._scan = null;
    if (scan.timer) clearInterval(scan.timer);
    if (scan.qrCode && !scan.finished) {
      data.stopScanQrCodePromise(scan.qrCode.id, app.globalData.sessionKey).catch(() => {});
    }
    this.setData({ scanQr: { careId: 0, url: '', status: '' } });
  },

  onScanRetry(e) {
    this._openScan(this._careIdx(e));
  },

  // loadOrder 后校准扫码会话：对应 care 的发板任务已不是待核销态时清理
  _syncScanWithOrder() {
    const scan = this._scan;
    if (!scan) return;
    const care = (this.data.cares || []).find((c) => c.id === scan.careId);
    const finishTask = care ? (care._tasks || []).find((t) => t.task_name === '发板') : null;
    if (!care || !finishTask || finishTask.status !== '未开始') this._closeScan();
  },

  /* ---------- 装备基础信息编辑（仅允许修改品牌、长度、序列号、备注） ---------- */
  onEditTap(e) {
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const serials = care.serials || '';
    const diff = serials.indexOf('|') >= 0;
    const arr = serials.split('|');
    this.setData({
      ['cares[' + cidx + ']._editing']: true,
      ['cares[' + cidx + ']._diffSerial']: diff,
      ['cares[' + cidx + ']._leftSerial']: diff ? arr[0] : '',
      ['cares[' + cidx + ']._rightSerial']: diff && arr.length > 1 ? arr[1] : '',
    });
  },

  onEditCancel() {
    // 丢弃本地改动，服务端为真理之源
    this.loadOrder();
  },

  onEditFieldInput(e) {
    const cidx = this._careIdx(e);
    const field = e.currentTarget.dataset.field; // scale/serials/_leftSerial/_rightSerial/memo
    if (this.data.cares[cidx]) {
      this.data.cares[cidx][field] = e.detail.value;
    }
  },

  onEditFieldBlur(e) {
    const cidx = this._careIdx(e);
    const field = e.currentTarget.dataset.field; // scale/serials/_leftSerial/_rightSerial/memo
    this.setData({ ['cares[' + cidx + '].' + field]: e.detail.value });
  },

  // 点「品牌」：弹出选品牌弹层，列这套装备类型的品牌
  onBrandFieldTap(e) {
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    if (!care) return;
    const list = care.equipment === '双板' ? this.data.skiBrandList : this.data.boardBrandList;
    this.setData({
      brandPicker: { show: true, cidx, brands: pickerBrands(list), selected: care.brand || '', allowAdd: true },
    });
  },

  onBrandPicked(e) {
    const { cidx, brands } = this.data.brandPicker;
    const picked = brands[Number(e.detail.index)];
    this.setData({ 'brandPicker.show': false });
    if (!picked || !this.data.cares[cidx]) return;
    this.setData({ ['cares[' + cidx + '].brand']: picked.displayedName });
  },

  // 弹层末尾的「＋ 新增品牌」
  onBrandPickerAdd() {
    const { cidx } = this.data.brandPicker;
    this.setData({ 'brandPicker.show': false, addBrand: { show: true, cidx, name: '', chineseName: '' } });
  },

  onBrandPickerClose() {
    this.setData({ 'brandPicker.show': false });
  },

  onSerialDiffTap(e) {
    const cidx = this._careIdx(e);
    const next = !this.data.cares[cidx]._diffSerial;
    this.setData({
      ['cares[' + cidx + ']._diffSerial']: next,
      ['cares[' + cidx + '].serials']: '',
      ['cares[' + cidx + ']._leftSerial']: '',
      ['cares[' + cidx + ']._rightSerial']: '',
    });
  },

  onEditSave(e) {
    const that = this;
    const cidx = this._careIdx(e);
    const care = this.data.cares[cidx];
    const raw = (this._rawCares || [])[cidx];
    if (!raw) return;
    // 以原始 care 为基底合成 payload：编辑面板只允许改品牌、长度、序列号、备注；其余（含照片/附件/鞋长）原样保留
    const payload = { ...raw };
    payload.brand = care.brand || null;
    payload.scale = care.scale || null;
    payload.memo = care.memo != null && String(care.memo).trim() !== '' ? String(care.memo).trim() : null;
    payload.serials = care._diffSerial
      ? ((care._leftSerial || '') + '|' + (care._rightSerial || ''))
      : (care.serials || '');
    // bool 字段 coerce，不发 null（后端非可空 bool，null 反序列化 400）
    payload.with_bag = !!raw.with_bag;
    payload.with_pole = !!raw.with_pole && raw.equipment !== '单板';
    payload.entertain = !!raw.entertain;
    payload.warranty = !!raw.warranty;
    payload.use_card = !!raw.use_card;
    // 照片不能直接编辑，所有既有 careImages（含普通装备照片与维修留证）去导航后原样带回，防止被后端差集删除
    payload.careImages = (raw.careImages || []).map((im) => {
      const keep = { ...im };
      delete keep.image;
      delete keep.care;
      keep.care_id = raw.id;
      return keep;
    });
    payload.tasks = raw.tasks;
    data.updateCarePromise(payload, '养护订单详情页修改装备信息', app.globalData.sessionKey).then(() => {
      wx.showToast({ title: '更新成功', icon: 'success' });
      that.loadOrder();
    }).catch(() => {});
  },

  /* ---------- 新增品牌 ---------- */
  onAddBrandInput(e) {
    const field = e.currentTarget.dataset.field; // name / chineseName
    this.setData({ ['addBrand.' + field]: e.detail.value });
  },

  onAddBrandCancel() {
    this.setData({ addBrand: { show: false, cidx: -1, name: '', chineseName: '' } });
  },

  onAddBrandConfirm() {
    const that = this;
    const { cidx } = this.data.addBrand;
    const name = brandMatch.trimText(this.data.addBrand.name);
    const chineseName = brandMatch.trimText(this.data.addBrand.chineseName);
    const care = this.data.cares[cidx];
    if (!care) return;
    if (!name) {
      wx.showToast({ title: '必须填写英文名称', icon: 'error' });
      return;
    }
    data.addCareBrandPromise(care.equipment, name, chineseName, app.globalData.sessionKey)
      .then((result) => {
        const brandList = ((result && result.brands) || []).slice();
        // 服务端实际用上的品牌；认不出时保留原来的品牌
        const used = result && result.used;
        const brand = used ? used.displayedName : care.brand;
        const patch = { addBrand: { show: false, cidx: -1, name: '', chineseName: '' } };
        patch[care.equipment === '双板' ? 'skiBrandList' : 'boardBrandList'] = brandList;
        patch['cares[' + cidx + '].brand'] = brand;
        that.setData(patch);
        brandMatch.notifyAlias(result);
      })
      .catch(brandMatch.notifyAddFailure);
  },

  /* ---------- 打印 ---------- */
  _preparePrint(cidx) {
    const care = this.data.cares[cidx];
    const order = this.data.order || {};
    const m = order.member;
    // print-care 组件依赖 care 上的 customerName/customerCell/shop（对齐旧页 showPrintBackDrop）
    care.customerName = m ? m.title : (order.contact_name || '散客');
    care.customerCell = m ? m.cell : (order.contact_num || '');
    care.shop = order.shop;
    return care;
  },

  onPrintLabel(e) {
    const care = this._preparePrint(this._careIdx(e));
    this.setData({ printShow: true, printType: 'label', careToBePrinted: care });
    if (MARK_PRINTED_ON_TAP && care._edgeLabelPending) {
      this._markEdgeLabelPrinted(care, edgeLabel.printedDegree(care.edge_degree));
    }
  },

  onPrintInvoice(e) {
    const care = this._preparePrint(this._careIdx(e));
    this.setData({ printShow: true, printType: 'invoice', careToBePrinted: care });
  },

  // 打印组件（print-care）数据全部发完且没失败时发 printed：标签存根打完 → 清掉「角度改过、标签没重打」的状态
  onLabelPrinted(e) {
    const detail = (e && e.detail) || {};
    if (detail.type !== '标签存根') return;
    const care = (this.data.cares || []).find((c) => c.id === detail.careId);
    if (!care || !care._edgeLabelPending) return;
    this._markEdgeLabelPrinted(care, detail.degree);
  },

  // 告诉服务器「标签已重新打印，印的是 degree」，清掉待重打状态后刷新订单；
  // 服务器说角度对不上（打印期间又被改了）时状态保留，刷新后继续提示重打
  _markEdgeLabelPrinted(care, degree) {
    const that = this;
    data.markCareEdgeLabelPrintedPromise(care.id, degree, app.globalData.sessionKey)
      .then(() => { that.loadOrder(); })
      .catch(() => { that.loadOrder(); });
  },

  onPrinterClose() {
    this.setData({ printShow: false });
  },

  _extractCareCoupons(updatedCare) {
    if (!updatedCare) return [];
    return foodVoucherSubscribe.normalizeGrantedCoupons(
      updatedCare.grantedCoupons || (updatedCare.foodVoucher && updatedCare.foodVoucher.coupons),
      updatedCare.foodVoucher
    );
  },

  _notifyAfterFinish(order, nextCoupons, prevCoupons) {
    foodVoucherSubscribe.getExistingFoodVouchers(data, order, prevCoupons, app.globalData.sessionKey)
      .then((existing) => this._maybeNotifyGrantedCoupons(nextCoupons, prevCoupons, existing))
      .catch(() => {
        this._maybeNotifyGrantedCoupons(nextCoupons, prevCoupons);
        wx.showToast({ title: '餐券查询失败，请手动核对', icon: 'none' });
      });
  },

  _maybeNotifyGrantedCoupons(nextCoupons, prevCoupons, existingCoupons) {
    const candidates = foodVoucherSubscribe.diffNewCoupons(prevCoupons, nextCoupons);
    const alerted = this._alertedCouponCodes || (this._alertedCouponCodes = Object.create(null));
    const seen = new Set();
    const fresh = candidates.filter((c) => !alerted[c.code] && !seen.has(c.code) && seen.add(c.code));
    const existing = (existingCoupons || []).filter((c) => !seen.has(c.code) && seen.add(c.code));
    if (!fresh.length && !existing.length) return;
    fresh.forEach((c) => { alerted[c.code] = true; });
    this.setData({
      couponRemindModal: {
        show: true,
        sceneTitle: '发板完成 · 请当面提醒顾客',
        coupons: fresh.concat(existing),
      },
    });
  },

  onConfirmCouponRemind() {
    this.setData({ 'couponRemindModal.show': false });
  },

  onOpenCouponRemind() {
    const coupons = this.data.grantedCoupons || [];
    if (!coupons.length) return;
    this.setData({
      couponRemindModal: {
        show: true,
        sceneTitle: '本单已赠送优惠券 · 请提醒顾客使用',
        coupons,
      },
    });
  },
});
