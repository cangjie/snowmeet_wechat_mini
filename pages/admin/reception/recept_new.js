// pages/admin/reception/recept_new.js
// 业务开单（共享页）
// 责任划分（参考 pages/admin/recept/recept_new.js）：
//   * 顶级页：持有客户信息 / 订单数据，监听各 *-recept-form 子组件事件，
//             按需向 SnowmeetApi 同步订单（Rent/SaveRentRecept 等）
//   * 子组件：仅渲染表单 + 通过事件回传数据更新
//
// 当前实现：租赁（rent-recept-form）、养护（care-recept-form）、零售（retail-recept-form）。
const app = getApp();
const util = require('../../../utils/util.js');
const dataApi = require('../../../utils/data.js');
const rentDatePrice = require('../../../utils/rent_date_price.js');
const careCardSale = require('./care_card_sale.js');

const BIZ_LABELS = { rent: '租赁', maintain: '养护', retail: '零售', restaurant: '餐饮' };
const restaurantTables = require('../../../utils/restaurant_tables.js');
const DEFAULT_TABLE_LIST = restaurantTables.layout(restaurantTables.DEFAULT_TABLES);
// 找回中断单时从 order.type 反推 bizType（URL/draft 里的 bizType 可能与单子实际业务不符）
const TYPE_TO_BIZ = { '租赁': 'rent', '养护': 'maintain', '零售': 'retail' };

// 防御性解码：如果 options 已经是解码过的就原样返回；如果还是 %xx 格式则解一次
function safeDecode(v) {
  if (v == null) return v;
  const s = String(v);
  if (s.indexOf('%') < 0) return s;
  try { return decodeURIComponent(s); } catch (e) { return s; }
}

function newRestaurantRequestId() {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
    const n = Math.floor(Math.random() * 16);
    return (c === 'x' ? n : (n & 3) | 8).toString(16);
  });
}

function restaurantMoneyCents(value) {
  const text = String(value == null ? '' : value).trim();
  if (!/^\d+(?:\.\d{1,2})?$/.test(text)) return null;
  const parts = text.split('.');
  const cents = Number(parts[0]) * 100 + Number(((parts[1] || '') + '00').slice(0, 2));
  return Number.isSafeInteger(cents) && cents <= 1000000000 ? cents : null;
}

Page({
  data: {
    ...careCardSale.initialData,
    bizType: '',
    bizLabel: '',
    careOrderEditing: false,
    restaurantAppending: false,
    restaurantEditing: false,
    shop: '',
    restaurantAreas: DEFAULT_TABLE_LIST.areas.concat('自定义'),
    restaurantSelectedArea: '',
    restaurantTableNumbers: [],
    restaurantSelectedNumber: null,
    restaurantCustomTable: '',
    restaurantCheckoutDate: '',
    restaurantCheckoutTime: '',
    restaurantAmount: '',
    restaurantDiscount: '',
    restaurantMemo: '',
    restaurantEntertain: false,
    restaurantNetAmount: '0.00',
    restaurantTables: [],
    restaurantTotalAmount: '0.00',
    restaurantHasCurrent: true,
    restaurantCurrentExpanded: true,
    restaurantDisplayTables: [],
    restaurantCanSubmit: false,
    restaurantSubmitting: false,
    customer: {
      memberId: null,
      name: '',
      cell: '',
      cellMasked: '未提供',
      gender: '',
    },
    // 订单本地状态（与后端同步）
    order: {
      id: 0,
      code: null,
      type: '',
      shop: '',
      member_id: null,
      rentals: [],
      cares: [],
    },
  },

  ...careCardSale.methods,

  /* ---------- 生命周期 ---------- */

  async onLoad(options) {
    // 等待 app 登录流程把测试/生产域名切换到位（开发/体验版从 domain.txt 读测试域名）
    // 否则直接进入本页时 globalData.requestPrefix 还是默认 mini.snowmeet.top，会打到生产域名
    await app.loginPromiseNew;

    const editOrderId = Number(options.editOrderId), editLineId = Number(options.editLineId);
    if (Number.isSafeInteger(editOrderId) && editOrderId > 0 && Number.isSafeInteger(editLineId) && editLineId > 0) {
      this._restaurantEditFailed = true;
      this.setData({ bizType: 'restaurant', bizLabel: '餐饮', restaurantAppending: true, restaurantEditing: true, shop: '多呆一会儿吧' });
      this._loadRestaurantTables();
      try {
        const lines = await this._getRestaurantLines(editOrderId);
        const line = (lines || []).find(item => item.id === editLineId);
        if (!line) throw new Error('明细不存在');
        const { area, number } = restaurantTables.locate(this._restaurantTableList, line.table_no) || { area: '自定义', number: null };
        const dateTime = line.checkout_time ? String(line.checkout_time).replace('T', ' ').slice(0, 16) : '';
        this._restaurantEditExpected = { tableNo: line.table_no, amount: line.amount, discount: line.discount_amount || 0,
          entertain: !!line.entertain, checkoutTime: dateTime || null, memo: line.memo || '' };
        this._restaurantEditOrderId = editOrderId;
        this._restaurantEditLineId = editLineId;
        this.setData({ restaurantSelectedArea: area, restaurantSelectedNumber: number,
          restaurantTableNumbers: this._restaurantTableList.numbers[area] || [],
          restaurantCustomTable: area === '自定义' ? line.table_no : '', restaurantAmount: String(line.amount),
          restaurantDiscount: String(line.discount_amount || 0), restaurantEntertain: !!line.entertain,
          restaurantCheckoutDate: dateTime.slice(0, 10), restaurantCheckoutTime: dateTime.slice(11, 16),
          restaurantMemo: line.memo || '' });
        this._updateRestaurantNetAmount();
        this._restaurantEditFailed = false;
      } catch (e) { wx.showToast({ title: '明细加载失败，请返回重试', icon: 'none' }); }
      return;
    }

    const appendOrderId = Number(options.appendOrderId);
    if (Number.isSafeInteger(appendOrderId) && appendOrderId > 0) {
      this._restaurantAppendId = appendOrderId;
      this._loadRestaurantTables();
      this._restaurantAppendStorageKey = 'restaurant_append_request_' + appendOrderId;
      const saved = wx.getStorageSync(this._restaurantAppendStorageKey);
      this._restaurantRequestId = typeof saved === 'string' && saved ? saved : newRestaurantRequestId();
      if (typeof saved === 'string' && saved) {
        try {
          const data = require('../../../utils/data.js');
          if (data.getRestaurantLinesPromise) {
            const lines = await data.getRestaurantLinesPromise(appendOrderId, app.globalData.sessionKey);
            if ((lines || []).some(line => line.request_id === saved)) this._restaurantRequestId = newRestaurantRequestId();
          }
        } catch (e) { /* 无法核查时继续使用原请求号，避免重复追加。 */ }
      }
      wx.setStorageSync(this._restaurantAppendStorageKey, this._restaurantRequestId);
      const now = new Date();
      const pad = value => String(value).padStart(2, '0');
      this.setData({ bizType: 'restaurant', bizLabel: '餐饮', restaurantAppending: true, shop: '多呆一会儿吧',
        restaurantCheckoutDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
        restaurantCheckoutTime: `${pad(now.getHours())}:${pad(now.getMinutes())}` });
      this._updateRestaurantNetAmount();
      return;
    }

    // 优先从订单id获取顾客信息，如果订单id为空或者从订单获取到的用户信息为空，则需要从参数获取顾客信息。
    const draft = wx.getStorageSync('reception_draft') || {};
    const bizType = safeDecode(options.bizType) || draft.bizType || 'rent';
    const shop = safeDecode(options.shop) || draft.shopName || '';
    if (bizType === 'restaurant') {
      this._loadRestaurantTables();
      const now = new Date();
      const pad = value => String(value).padStart(2, '0');
      this.setData({ restaurantCheckoutDate: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
        restaurantCheckoutTime: `${pad(now.getHours())}:${pad(now.getMinutes())}` });
      this._updateRestaurantNetAmount();
      this._restaurantRequestId = draft.restaurantRequestId || newRestaurantRequestId();
      wx.setStorageSync('reception_draft', Object.assign({}, draft, { restaurantRequestId: this._restaurantRequestId }));
    }

    let customer = { memberId: null, name: '', cell: '', gender: '' };
    let orderId = options.orderId ? safeDecode(options.orderId) : null;
    const isEditCareOrder = safeDecode(options.editCareOrder) === '1';
    // 只认本次页面明确带来的接待记录，不从本机草稿回填，避免找回旧单时串人。
    this._receptCheckinId = !orderId && Number.isSafeInteger(Number(options.receptCheckinId)) && Number(options.receptCheckinId) > 0
      ? Number(options.receptCheckinId) : 0;
    // 门店来源只属于本次新开的单：找回 / 修改旧单不带，草稿里是别的门店也不带
    const shopSource = !orderId && draft.shopSource;
    this._shopSource = shopSource && shopSource.shop === shop ? shopSource : null;
    // 顾客信息页勾了「这是测试订单」：建单/存草稿时让后端记为测试单
    this._isTest = safeDecode(options.isTest) === '1';
    let orderCustomerLoaded = false;
    let recoveredOrder = null;  // 找回中断订单：连同 rentals 一起恢复

    if (orderId) {
      try {
        const sessionKey = app.globalData.sessionKey || '';
        // 用 GetReceptingOrder（不按 rental.valid 过滤）拉中断单；接待中 rental 是 valid=0 草稿态，
        // 去结算 PlaceRentOrder 才置 1。若用 GetOrderByStaff（valid=1 过滤）会把草稿 rental 滤掉 → 找回成空单
        const order = await dataApi.getRentReceptingOrderPromise(orderId, sessionKey);
        if (order && order.id) {
          recoveredOrder = order;
          if (order.contact_name || order.contact_num || order.member_id) {
            customer = {
              memberId: order.member_id || null,
              name: order.contact_name || '',
              cell: order.contact_num || '',
              gender: order.contact_gender || '',
            };
            orderCustomerLoaded = true;
          }
        }
      } catch (e) {
        console.warn('Failed to load recepting order by orderId:', e);
      }
    }

    if (!orderCustomerLoaded) {
      // fallback to params/draft
      customer = {
        memberId: options.memberId ? Number(safeDecode(options.memberId)) : null,
        name: safeDecode(options.customerName) || draft.customerName || '',
        cell: safeDecode(options.customerCell) || draft.customerCell || '',
        gender: safeDecode(options.gender) || draft.gender || '',
      };
    }

    let careCardLoaded = null;
    if (recoveredOrder) {
      // 恢复整单（含 id + rentals/cares），购物车直接显示原有商品，后续保存更新同一张中断单。
      // bizType 以单子实际 order.type 为准：养护草稿从 URL 缺省 'rent' 进来时若不反推，会被租赁表单渲染
      const recoveredBiz = TYPE_TO_BIZ[(recoveredOrder.type || '').trim()] || bizType;
      const recoveredShop = recoveredOrder.shop || shop;
      recoveredOrder.shop = recoveredShop;
      let careOrderEditing = false;
      if (recoveredBiz === 'maintain') {
        const isSubmittedCareOrder = recoveredOrder.valid != 0 || recoveredOrder.recepting != 1;
        careOrderEditing = !!(isEditCareOrder || isSubmittedCareOrder);
        if (careOrderEditing) {
          let latest = null;
          if (dataApi && typeof dataApi.getOrderByStaffPromise === 'function') {
            try {
              latest = await dataApi.getOrderByStaffPromise(recoveredOrder.id, app.globalData.sessionKey || '');
            } catch (e) {
              console.warn('verify care order editable failed', e);
            }
          }
          if (latest && this._isCareOrderFinalOrNonEditable(latest)) {
            wx.showToast({ title: '订单已支付或已生效，无法修改', icon: 'none' });
            if (typeof wx.navigateBack === 'function') wx.navigateBack({ delta: 1 });
            return;
          }
          if (latest) {
            if (latest.code && !recoveredOrder.code) recoveredOrder.code = latest.code;
            if (latest.pay_with_deposit != null) recoveredOrder.pay_with_deposit = latest.pay_with_deposit;
            if (!recoveredOrder.cares && latest.cares) recoveredOrder.cares = latest.cares;
          }
          if (isSubmittedCareOrder) {
            this._allowCareOrderReopen = true;
            this._pendingCareSettleOrderId = Number(recoveredOrder.id);
          }
        }
        careCardLoaded = await this._loadCareCardDraftPatch(recoveredOrder);
        if (careCardLoaded) {
          recoveredOrder.cares = careCardLoaded.cares;
        }
      }
      (recoveredOrder.rentals || []).forEach((r) => {
        r.timeStamp = (new Date(r.create_date || Date.now())).getTime();
      });
      (recoveredOrder.cares || []).forEach((c) => {
        c.timeStamp = c.timeStamp || (new Date(c.create_date || Date.now())).getTime();
      });
      this.setData(Object.assign({
        bizType: recoveredBiz,
        bizLabel: BIZ_LABELS[recoveredBiz] || '业务',
        shop: recoveredShop,
        customer,
        order: recoveredOrder,
        careOrderEditing,
      }, careCardLoaded ? careCardLoaded.patch : {}));
      if (careCardLoaded) this._applyLoadedCareCardDraft(careCardLoaded, false);
    } else {
      this.setData({
        bizType,
        bizLabel: BIZ_LABELS[bizType] || '业务',
        shop,
        customer,
        careOrderEditing: false,
        'order.type': BIZ_LABELS[bizType] || '',
        'order.shop': shop,
        'order.member_id': customer.memberId,
      });
    }
    if (!careCardLoaded) await this._restoreCareCardDraft();
  },

  onShow() {
    if (this.data.bizType === 'maintain' && this._pendingCareSettleOrderId
        && this.data.order && Number(this.data.order.id) === Number(this._pendingCareSettleOrderId)) {
      this._allowCareOrderReopen = true;
      this._checkPendingCareOrderOnReturn(this._pendingCareSettleOrderId);
    }
  },
  onUnload() { this._careCardPageUnloaded = true; this._careCardRevision = (this._careCardRevision || 0) + 1; },

  _resetCareOrderForNext() {
    this._pendingCareSettleOrderId = 0;
    this._allowCareOrderReopen = false;
    this._careCardSettlement = null;
    this._hadCareCardDraft = false;
    this._careCardRevision = (this._careCardRevision || 0) + 1;
    this.setData({
      careOrderEditing: false,
      cardSaleShow: false,
      careCardSelections: [],
      careCardPreview: null,
      careCardError: '',
      careCardMode: '',
      careCardSubmitted: false,
      order: {
        ...this.data.order,
        id: 0,
        code: null,
        valid: 0,
        recepting: 1,
        cares: [],
        retails: [],
      },
    });
  },

  _isCareOrderFinalOrNonEditable(latest) {
    if (!latest) return false;
    const hasPaidOrDebt = (latest.payments || []).some((p) => p && p.valid == 1 && (p.status === '支付成功' || p.is_debt == 1))
      || (latest.availablePayments || []).some((p) => p && (p.status === '支付成功' || p.is_debt == 1));
    const isLegacyTwoOrderCardSale = !!(latest.careCardSale && Number(latest.careCardSale.retailOrderId) !== Number(latest.id));
    const hasEffectedCare = (latest.cares || []).some((c) => c && (c.task_flow_code || (c.tasks || []).some((t) => t && t.valid == 1)));
    const hasRefundBatch = !!(latest.careCardSale && latest.careCardSale.refundStatus);
    return latest.dealed == 1 || latest.closed == 1 || Number(latest.paidAmount || 0) > 0
      || hasPaidOrDebt || isLegacyTwoOrderCardSale || hasEffectedCare || hasRefundBatch;
  },

  _checkPendingCareOrderOnReturn(orderId) {
    const sessionKey = (app && app.globalData && app.globalData.sessionKey) || '';
    let req;
    if (dataApi && typeof dataApi.getOrderByStaffPromise === 'function') {
      req = dataApi.getOrderByStaffPromise(orderId, sessionKey);
    } else if (app && app.globalData && app.globalData.requestPrefix) {
      const url = app.globalData.requestPrefix
        + 'Order/GetOrderByStaff/' + encodeURIComponent(orderId)
        + '?sessionKey=' + encodeURIComponent(sessionKey);
      req = util.performWebRequest(url, null);
    } else {
      return Promise.resolve();
    }
    return Promise.resolve(req).then((latest) => {
      if (this._careCardPageUnloaded) return;
      if (!this.data.order || Number(this.data.order.id) !== Number(orderId)) return;
      if (!latest) return;
      if (this._isCareOrderFinalOrNonEditable(latest)) {
        this._resetCareOrderForNext();
        wx.showToast({ title: '原订单已完成，已重置新单', icon: 'none' });
        return;
      }
      const patch = {};
      if (latest.code && !this.data.order.code) patch['order.code'] = latest.code;
      const srvCares = latest.cares || [];
      (this.data.order.cares || []).forEach((c, idx) => {
        if (!c || !c.id || (c.member_equipment_id && c.member_equipment_id > 0)) return;
        const hit = srvCares.find((sc) => sc && sc.id === c.id);
        if (hit && hit.member_equipment_id && hit.member_equipment_id > 0 && hit.equipment === c.equipment) {
          patch[`order.cares[${idx}].member_equipment_id`] = hit.member_equipment_id;
        }
      });
      if (Object.keys(patch).length > 0) this.setData(patch);
    }).catch((err) => {
      console.warn('check pending care order on return failed', err);
    });
  },

  // 桌台名单：先用上次的，再取当天最新的（和自助收款同一份）
  _loadRestaurantTables() {
    const apply = list => {
      if (!list) return;
      this._restaurantTableList = list;
      this.setData({ restaurantAreas: list.areas.concat('自定义') });
    };
    apply(restaurantTables.cached());
    restaurantTables.refresh().then(apply);
  },
  // 没有号码的桌（后门冷柜）选中区域就是桌名；没选全返回空串
  _restaurantTableName(form) {
    if (form.area === '自定义') return String(form.customTable || '').trim();
    if (!(form.numbers || []).length) return form.area || '';
    return form.numbers.includes(form.number) ? form.area + form.number : '';
  },

  _restaurantCurrentForm() {
    return { requestId: this._restaurantLineToken || '', area: this.data.restaurantSelectedArea,
      number: this.data.restaurantSelectedNumber, numbers: this.data.restaurantTableNumbers,
      customTable: this.data.restaurantCustomTable, amountInput: this.data.restaurantAmount,
      discountInput: this.data.restaurantDiscount, date: this.data.restaurantCheckoutDate,
      time: this.data.restaurantCheckoutTime, memo: this.data.restaurantMemo, entertain: this.data.restaurantEntertain };
  },

  _restaurantNormalizeForm(form) {
    const table = this._restaurantTableName(form);
    if (!table || table.length > 30) return { error: '请选择或输入桌号' };
    const amount = restaurantMoneyCents(form.amountInput);
    if (amount == null) return { error: '请输入正确金额' };
    const discount = restaurantMoneyCents(form.discountInput === '' || form.discountInput == null ? '0' : form.discountInput);
    if (discount == null || discount > amount) return { error: '请输入正确的减免金额' };
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date || '') || !/^\d{2}:\d{2}$/.test(form.time || '')) return { error: '请选择结账时间' };
    return { line: { requestId: form.requestId, tableNo: table, amount: amount / 100, discount: discount / 100,
      checkoutTime: form.date + ' ' + form.time, memo: form.memo || '', entertain: !!form.entertain } };
  },

  _updateRestaurantNetAmount() {
    const current = this._restaurantCurrentForm();
    const saved = this.data.restaurantTables || [];
    const forms = saved.concat(this.data.restaurantHasCurrent ? [current] : []);
    const amount = restaurantMoneyCents(current.amountInput);
    const discount = restaurantMoneyCents(current.discountInput === '' ? '0' : current.discountInput);
    const currentNet = amount != null && discount != null && discount <= amount ? ((amount - discount) / 100).toFixed(2) : '--';
    let total = 0;
    for (const form of forms) {
      const cents = restaurantMoneyCents(form.amountInput);
      const reduction = restaurantMoneyCents(form.discountInput === '' || form.discountInput == null ? '0' : form.discountInput);
      if (!form.entertain && cents != null && reduction != null && reduction <= cents) total += cents - reduction;
    }
    const display = forms.map((form, index) => Object.assign({}, form, { tableIndex: index, tableName: this._restaurantTableName(form),
      uiKey: index < saved.length ? form.requestId : 'current',
      expanded: index < saved.length ? !!form.expanded : this.data.restaurantCurrentExpanded }));
    this.setData({ restaurantNetAmount: currentNet, restaurantTotalAmount: (total / 100).toFixed(2),
      restaurantDisplayTables: display, restaurantCanSubmit: forms.length > 0 && forms.every(form => !!this._restaurantNormalizeForm(form).line) });
  },

  onRestaurantAreaTap(e) {
    const area = e.currentTarget.dataset.area;
    if (!this.data.restaurantAreas.includes(area) || area === this.data.restaurantSelectedArea) return;
    this.setData({ restaurantSelectedArea: area, restaurantSelectedNumber: null,
      restaurantTableNumbers: this._restaurantTableList.numbers[area] || [] });
    this._updateRestaurantNetAmount();
  },
  onRestaurantNumberTap(e) {
    const number = this.data.restaurantTableNumbers.find(n => String(n) === String(e.currentTarget.dataset.number));
    if (number === undefined) return;
    this.setData({ restaurantSelectedNumber: number });
    this._updateRestaurantNetAmount();
  },
  onRestaurantCustomTableInput(e) { this.setData({ restaurantCustomTable: e.detail.value }); this._updateRestaurantNetAmount(); },
  onRestaurantCheckoutDateChange(e) { this.setData({ restaurantCheckoutDate: e.detail.value }); this._updateRestaurantNetAmount(); },
  onRestaurantCheckoutTimeChange(e) { this.setData({ restaurantCheckoutTime: e.detail.value }); this._updateRestaurantNetAmount(); },
  onRestaurantAmountInput(e) { this.setData({ restaurantAmount: e.detail.value }); this._updateRestaurantNetAmount(); },
  onRestaurantDiscountInput(e) { this.setData({ restaurantDiscount: e.detail.value }); this._updateRestaurantNetAmount(); },
  onRestaurantMemoInput(e) { this.setData({ restaurantMemo: e.detail.value }); this._updateRestaurantNetAmount(); },
  onRestaurantEntertainChange(e) { this.setData({ restaurantEntertain: e.detail.value.includes('entertain') }); this._updateRestaurantNetAmount(); },

  _restaurantCurrentLine() {
    const result = this._restaurantNormalizeForm(this._restaurantCurrentForm());
    if (!result.line) { wx.showToast({ title: result.error, icon: 'none' }); return null; }
    result.line.requestId = this._restaurantLineToken || (this._restaurantLineToken = newRestaurantRequestId());
    return result.line;
  },

  onRestaurantAddTable() {
    if (this._restaurantSubmitting || this._restaurantOrderId) return;
    if (!this.data.restaurantHasCurrent) {
      this._restaurantLineToken = null;
      this.setData({ restaurantHasCurrent: true, restaurantCurrentExpanded: true, restaurantSelectedArea: '', restaurantSelectedNumber: null,
        restaurantTableNumbers: [], restaurantCustomTable: '', restaurantAmount: '', restaurantDiscount: '', restaurantMemo: '', restaurantEntertain: false });
      this._updateRestaurantNetAmount();
      return;
    }
    if ((this.data.restaurantTables || []).length >= 99) { wx.showToast({ title: '最多添加100桌', icon: 'none' }); return; }
    const form = this._restaurantCurrentForm();
    form.requestId = form.requestId || newRestaurantRequestId();
    form.expanded = false;
    const tables = (this.data.restaurantTables || []).concat([form]);
    this._restaurantLineToken = null;
    this.setData({ restaurantTables: tables, restaurantCurrentExpanded: true, restaurantSelectedArea: '', restaurantSelectedNumber: null,
      restaurantTableNumbers: [], restaurantCustomTable: '', restaurantAmount: '', restaurantDiscount: '', restaurantMemo: '', restaurantEntertain: false });
    this._updateRestaurantNetAmount();
  },

  onRestaurantToggleTable(e) {
    const index = Number(e.currentTarget.dataset.index);
    const tables = (this.data.restaurantTables || []).slice();
    if (!Number.isInteger(index) || index < 0) return;
    if (this.data.restaurantHasCurrent && index === tables.length) {
      this.setData({ restaurantCurrentExpanded: !this.data.restaurantCurrentExpanded });
    } else {
      if (index >= tables.length) return;
      tables[index] = Object.assign({}, tables[index], { expanded: !tables[index].expanded });
      this.setData({ restaurantTables: tables });
    }
    this._updateRestaurantNetAmount();
  },

  _routeRestaurantTableEvent(e, currentMethod, savedMethod) {
    const index = Number(e.currentTarget.dataset.index);
    if (this.data.restaurantHasCurrent && index === (this.data.restaurantTables || []).length) this[currentMethod](e);
    else this[savedMethod](e);
  },
  onRestaurantTableAreaTap(e) { this._routeRestaurantTableEvent(e, 'onRestaurantAreaTap', 'onSavedRestaurantAreaTap'); },
  onRestaurantTableNumberTap(e) { this._routeRestaurantTableEvent(e, 'onRestaurantNumberTap', 'onSavedRestaurantNumberTap'); },
  onRestaurantTableCustomInput(e) { this._routeRestaurantTableEvent(e, 'onRestaurantCustomTableInput', 'onSavedRestaurantCustomTableInput'); },
  onRestaurantTableDateChange(e) { this._routeRestaurantTableEvent(e, 'onRestaurantCheckoutDateChange', 'onSavedRestaurantCheckoutDateChange'); },
  onRestaurantTableTimeChange(e) { this._routeRestaurantTableEvent(e, 'onRestaurantCheckoutTimeChange', 'onSavedRestaurantCheckoutTimeChange'); },
  onRestaurantTableAmountInput(e) { this._routeRestaurantTableEvent(e, 'onRestaurantAmountInput', 'onSavedRestaurantAmountInput'); },
  onRestaurantTableDiscountInput(e) { this._routeRestaurantTableEvent(e, 'onRestaurantDiscountInput', 'onSavedRestaurantDiscountInput'); },
  onRestaurantTableMemoInput(e) { this._routeRestaurantTableEvent(e, 'onRestaurantMemoInput', 'onSavedRestaurantMemoInput'); },
  onRestaurantTableEntertainChange(e) { this._routeRestaurantTableEvent(e, 'onRestaurantEntertainChange', 'onSavedRestaurantEntertainChange'); },

  _updateSavedRestaurantForm(index, patch) {
    if (this._restaurantSubmitting || this._restaurantOrderId) return;
    const tables = (this.data.restaurantTables || []).slice();
    if (!Number.isInteger(index) || index < 0 || index >= tables.length) return;
    tables[index] = Object.assign({}, tables[index], patch);
    this.setData({ restaurantTables: tables });
    this._updateRestaurantNetAmount();
  },
  onSavedRestaurantAreaTap(e) {
    const index = Number(e.currentTarget.dataset.index), area = e.currentTarget.dataset.area;
    const line = (this.data.restaurantTables || [])[index];
    if (!line || !this.data.restaurantAreas.includes(area) || area === line.area) return;
    this._updateSavedRestaurantForm(index, { area, number: null, numbers: this._restaurantTableList.numbers[area] || [] });
  },
  onSavedRestaurantNumberTap(e) {
    const index = Number(e.currentTarget.dataset.index);
    const line = (this.data.restaurantTables || [])[index];
    const number = ((line && line.numbers) || []).find(n => String(n) === String(e.currentTarget.dataset.number));
    if (number !== undefined) this._updateSavedRestaurantForm(index, { number });
  },
  onSavedRestaurantCustomTableInput(e) { this._updateSavedRestaurantForm(Number(e.currentTarget.dataset.index), { customTable: e.detail.value }); },
  onSavedRestaurantCheckoutDateChange(e) { this._updateSavedRestaurantForm(Number(e.currentTarget.dataset.index), { date: e.detail.value }); },
  onSavedRestaurantCheckoutTimeChange(e) { this._updateSavedRestaurantForm(Number(e.currentTarget.dataset.index), { time: e.detail.value }); },
  onSavedRestaurantAmountInput(e) { this._updateSavedRestaurantForm(Number(e.currentTarget.dataset.index), { amountInput: e.detail.value }); },
  onSavedRestaurantDiscountInput(e) { this._updateSavedRestaurantForm(Number(e.currentTarget.dataset.index), { discountInput: e.detail.value }); },
  onSavedRestaurantMemoInput(e) { this._updateSavedRestaurantForm(Number(e.currentTarget.dataset.index), { memo: e.detail.value }); },
  onSavedRestaurantEntertainChange(e) { this._updateSavedRestaurantForm(Number(e.currentTarget.dataset.index), { entertain: e.detail.value.includes('entertain') }); },

  onRestaurantRemoveDisplayTable(e) {
    if (this._restaurantSubmitting || this._restaurantOrderId || this.data.restaurantAppending) return;
    const index = Number(e.currentTarget.dataset.index);
    const tables = (this.data.restaurantTables || []).slice();
    if (!Number.isInteger(index) || index < 0) return;
    if (this.data.restaurantHasCurrent && index === tables.length) {
      const previous = tables.pop();
      if (previous) {
        this._restaurantLineToken = previous.requestId;
        this.setData({ restaurantTables: tables, restaurantCurrentExpanded: !!previous.expanded,
          restaurantSelectedArea: previous.area, restaurantSelectedNumber: previous.number,
          restaurantTableNumbers: previous.numbers || [], restaurantCustomTable: previous.customTable || '',
          restaurantAmount: previous.amountInput, restaurantDiscount: previous.discountInput,
          restaurantCheckoutDate: previous.date, restaurantCheckoutTime: previous.time, restaurantMemo: previous.memo || '',
          restaurantEntertain: !!previous.entertain });
      } else {
        this._restaurantLineToken = null;
        this.setData({ restaurantHasCurrent: false, restaurantCurrentExpanded: false, restaurantSelectedArea: '',
          restaurantSelectedNumber: null, restaurantTableNumbers: [], restaurantCustomTable: '', restaurantAmount: '',
          restaurantDiscount: '', restaurantMemo: '', restaurantEntertain: false });
      }
    } else {
      if (index >= tables.length) return;
      tables.splice(index, 1);
      this.setData({ restaurantTables: tables });
    }
    this._updateRestaurantNetAmount();
  },

  _createRestaurantOrder(body) {
    const url = app.globalData.requestPrefix + 'RestaurantOrder/Create?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '');
    return util.performWebRequest(url, body);
  },

  _appendRestaurantOrder(orderId, body) {
    const url = app.globalData.requestPrefix + 'RestaurantOrder/Append/' + orderId + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '');
    return util.performWebRequest(url, body);
  },
  _getRestaurantLines(orderId) {
    const data = require('../../../utils/data.js');
    return data.getRestaurantLinesPromise(orderId, app.globalData.sessionKey);
  },
  _updateRestaurantLine(orderId, lineId, body) {
    const url = app.globalData.requestPrefix + 'RestaurantOrder/UpdateLine/' + orderId + '/' + lineId + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '');
    return util.performWebRequest(url, body);
  },

  async onRestaurantSubmit() {
    if (this._restaurantSubmitting) return;
    if (this._restaurantEditFailed) { wx.showToast({ title: '明细未加载，请返回重试', icon: 'none' }); return; }
    if (this._restaurantEntertainUnconfirmed) {
      wx.showToast({ title: this._restaurantUnconfirmedMessage || '后端未确认招待，请核查订单', icon: 'none' });
      return;
    }
    if (this._restaurantOrderId) {
      wx.navigateTo({ url: this._restaurantOrderNoPay ? '/pages/restaurant/order_detail/index?id=' + this._restaurantOrderId : '/pages/payment/settle/index?orderId=' + this._restaurantOrderId });
      return;
    }
    const lines = [];
    for (const form of (this.data.restaurantTables || [])) {
      const normalized = this._restaurantNormalizeForm(form);
      if (!normalized.line) { wx.showToast({ title: '已添加桌位信息不完整，请修改', icon: 'none' }); return; }
      lines.push(normalized.line);
    }
    if (!this.data.restaurantHasCurrent) { wx.showToast({ title: '请添加桌位', icon: 'none' }); return; }
    const current = this._restaurantCurrentLine();
    if (!current) return;
    lines.push(current);
    const first = lines[0];
    const customer = this.data.customer || {};
    const payload = { ...first, requestId: this._restaurantRequestId,
      memberId: customer.memberId || null, customerName: customer.name || '', customerCell: customer.cell || '',
      gender: customer.gender || '', isTest: !!this._isTest, receptCheckinId: this._receptCheckinId || null };
    if (lines.length > 1) payload.additionalLines = lines.slice(1);
    this._restaurantSubmitting = true;
    this.setData({ restaurantSubmitting: true });
    wx.showLoading({ title: '下单中…', mask: true });
    try {
      if (this._restaurantEditLineId) {
        payload.expected = this._restaurantEditExpected;
        const order = await this._updateRestaurantLine(this._restaurantEditOrderId, this._restaurantEditLineId, payload);
        if (!order || !order.id) throw new Error('未返回订单');
        wx.navigateBack({ delta: 1 });
        return;
      }
      if (this._restaurantAppendId) {
        const order = await this._appendRestaurantOrder(this._restaurantAppendId, payload);
        if (!order || !order.id) throw new Error('未返回订单');
        wx.removeStorageSync(this._restaurantAppendStorageKey);
        wx.navigateBack({ delta: 1 });
        return;
      }
      const order = await this._createRestaurantOrder(payload);
      if (!order || !order.id) throw new Error('未返回订单');
      this._restaurantOrderId = order.id;
      this._reportShopSource(order);
      if (lines.length > 1) {
        const received = order.restaurantLines || [];
        const expectedIds = [payload.requestId].concat(payload.additionalLines.map(line => line.requestId));
        const expectedDue = lines.reduce((sum, line) => sum + (line.entertain ? 0 : Math.round((line.amount - line.discount) * 100)), 0);
        const validLines = expectedIds.every(id => received.filter(item => item.request_id === id).length === 1);
        if (!validLines || received.length !== expectedIds.length || order.paying_amount == null || Math.round(Number(order.paying_amount) * 100) !== expectedDue) {
          this._restaurantEntertainUnconfirmed = true;
          this._restaurantUnconfirmedMessage = '多桌订单未确认，请核查订单';
          wx.showToast({ title: this._restaurantUnconfirmedMessage, icon: 'none' });
          return;
        }
      }
      const allEntertain = lines.every(line => line.entertain);
      if (allEntertain && order.entertain !== 1) {
        this._restaurantEntertainUnconfirmed = true;
        wx.showToast({ title: '后端未确认招待，请核查订单', icon: 'none' });
        return;
      }
      // 招待单，以及下单即生效的 0 元单，没有要收的钱，直接看订单
      this._restaurantOrderNoPay = allEntertain || (Number(order.dealed) === 1 && order.paying_amount != null && Number(order.paying_amount) === 0);
      wx.navigateTo({ url: this._restaurantOrderNoPay ? '/pages/restaurant/order_detail/index?id=' + order.id : '/pages/payment/settle/index?orderId=' + order.id });
    } catch (err) {
      console.warn('restaurant order failed', err);
      wx.showToast({ title: typeof err === 'string' && err ? err : '下单失败，请重试', icon: 'none' });
    } finally {
      this._restaurantSubmitting = false;
      this.setData({ restaurantSubmitting: false });
      wx.hideLoading();
    }
  },

  // 建单/存草稿请求附带的参数。isTest：顾客信息页勾了「这是测试订单」，订单记为测试单（order.is_test=1）。
  // 接待记录只作为关联凭据；后端按店员、扫码时间和会员状态校验。
  _receptQuery() {
    return (this._isTest ? '&isTest=true' : '')
      + (this._receptCheckinId ? '&receptCheckinId=' + encodeURIComponent(this._receptCheckinId) : '');
  },

  // 订单生成后记一次门店来源，排查门店挂错用。只是旁路记录：失败不提示、不影响开单，
  // 所以不走 util.performWebRequest（它会弹错误提示；后端还没上这个接口时会弹 404）
  _reportShopSource(order) {
    const orderId = Number(order && order.id) || 0;
    if (!orderId || !this._shopSource) return;
    if (this._shopSourceOrderId !== orderId) {
      this._shopSourceOrderId = orderId;
      this._shopSourceTries = 0;
      this._shopSourceDone = false;
    }
    if (this._shopSourceDone || this._shopSourceTries >= 3) return;
    this._shopSourceTries++;
    this._shopSourceDone = true;   // 请求期间不重复发；失败再放开，等下次保存重试
    const retryLater = () => { if (this._shopSourceOrderId === orderId) this._shopSourceDone = false; };
    try {
      wx.request({
        url: app.globalData.requestPrefix + 'Order/LogShopSource/' + orderId
          + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || ''),
        method: 'POST',
        data: this._shopSource,
        success: (res) => { if (res.statusCode !== 200 || !res.data || res.data.code !== 0) retryLater(); },
        fail: retryLater,
      });
    } catch (e) {
      retryLater();
    }
  },

  _acceptReceptMember(submitted) {
    if (submitted && submitted.member_id && !this.data.customer.memberId) {
      this.setData({ 'customer.memberId': submitted.member_id });
    }
  },

  /* ---------- 通用：返回 / 顶部 ---------- */
  onBack() { wx.navigateBack({ delta: 1 }); },

  onMemberDetail(e) {
    const memberId = (e && e.detail && e.detail.memberId) || this.data.customer.memberId;
    if (!memberId) return;
    wx.navigateTo({
      url: '/pages/admin/member/member_detail?id=' + memberId,
    });
  },

  // 顶部顾客条按手机号匹配到会员。只给散客挂会员：已有会员（扫码识别 / 找回的单）不被手机号改挂，
  // 否则扫码顾客的手机号若登记在别的会员名下，订单会挂错人、顾客手机等不到付款页
  onMemberInfoFound(e) {
    if (this.data.careCardSubmitted) return;
    const memberId = e && e.detail && e.detail.memberId;
    if (!memberId) return;
    if (this.data.customer && this.data.customer.memberId) return;
    const member = (e.detail && e.detail.member) || {};
    const patch = {
      'customer.memberId': memberId,
      'order.member_id': memberId,
    };
    // 店员没填的姓名/性别用会员档案补上（已填的不覆盖）
    const realName = (member.real_name || '').trim();
    const gender = (member.gender || '').trim();
    if (!this.data.customer.name && realName) patch['customer.name'] = realName;
    if (!this.data.customer.gender && (gender === '男' || gender === '女')) patch['customer.gender'] = gender;
    this.setData(patch);
    this._saveDraftAfterCustomerChange();
  },

  // 顶部顾客条「编辑」：散客填姓名/性别/电话（都选填），会员补姓名/性别
  onCustomerChange(e) {
    if (this.data.careCardSubmitted) return;
    const d = e.detail || {};
    this.setData({
      'customer.name': d.name || '',
      'customer.gender': d.gender || '',
      'customer.cell': d.cell || '',
    });
    this._saveDraftAfterCustomerChange();
  },

  // 草稿已经存在时把顾客信息同步上去；还没有草稿就等第一次保存时一起带上（保存时读 this.data.customer）
  _saveDraftAfterCustomerChange() {
    if (!this.data.order || !this.data.order.id) return;
    if (this.data.bizType === 'rent') {
      Promise.resolve(this.saveRentReceptOrder()).catch(() => {});
    } else if (this.data.bizType === 'maintain') {
      this._invalidateCareCardTrial();
      const revision = this._careCardRevision;
      Promise.resolve(this.saveCareReceptOrder()).then(() => this._refreshSavedCareCards(revision)).catch(() => {});
    }
  },

  /* ---------- 子组件：rent-recept-form 事件 ---------- */
  /**
   * 子组件每次购物车变化都会触发 syncRent
   * 参考 recept_new.js 的 rentDataUpdated → saveReceptOrder
   */
  onSyncRent(e) {
    const detail = e.detail || {};
    const rentals = detail.rentals || [];
    this._tagRentDrafts(rentals);
    this._rentRevision = (this._rentRevision || 0) + 1;
    if (this.data.order) this.data.order.rentals = rentals;
    this.setData({ 'order.rentals': rentals });
    // fire-and-forget：错误已在内部 console.warn，这里吞掉 rejection 避免 unhandled
    Promise.resolve(this.saveRentReceptOrder()).catch(() => {});
  },

  /* ---------- 子组件：care-recept-form 事件 ---------- */
  /**
   * 店员扫了顾客的优惠券二维码，而这张券属于别人：把本单顾客整体切成券的持有者。
   * 组件那边已经清掉了原顾客的券并弹过二次确认，这里只负责改 customer/order 并落盘。
   * 姓名和手机号一起换，否则顶部会员条会停在原顾客身上。
   */
  onMemberSwitchByTicket(e) {
    if (this.data.careCardSubmitted) return;
    const d = e.detail || {};
    const memberId = Number(d.memberId || 0) || null;
    if (!memberId || this.data.customer.memberId === memberId) return;
    this.setData({
      'customer.memberId': memberId,
      'customer.name': d.name || '',
      'customer.cell': d.cell || '',
      'customer.gender': d.gender || '',
      'order.member_id': memberId,
    });
    this._invalidateCareCardTrial();
    const revision = this._careCardRevision;
    Promise.resolve(this.saveCareReceptOrder()).then(() => this._refreshSavedCareCards(revision)).catch(() => {});
  },

  onSyncCare(e) {
    if (this._careCardSubmitting || this.data.careCardSubmitted) return;
    const detail = e.detail || {};
    const removed = detail.removedCareCoupon;
    if (removed && Number(removed.careId) > 0 && removed.ticketCode) {
      (this._removedCareCoupons || (this._removedCareCoupons = [])).push({
        careId: Number(removed.careId), ticketCode: removed.ticketCode,
      });
    }
    const cares = detail.cares || [];
    this.setData({ 'order.cares': cares });
    if (detail.needUpdate === false) return;
    this._invalidateCareCardTrial();
    const revision = this._careCardRevision;
    Promise.resolve(this.saveCareReceptOrder()).then(() => this._refreshSavedCareCards(revision)).catch(() => {});
  },

  onAddAction(e) {
    const action = (e.detail || {}).action;
    if (action === 'package') {
      wx.navigateTo({
        url: '/pages/admin/reception/recept_package?shop=' + encodeURIComponent(this.data.shop || ''),
        events: {
          rentalsSelected: (rentals) => {
            this._appendRentals(rentals);
          },
        },
      });
      return;
    }
    if (action === 'scan') {
      wx.scanCode({
        success: (res) => {
          wx.showToast({ title: '已扫码：' + (res.result || '').slice(0, 12), icon: 'none' });
          // TODO: 调 Rent/QueryByBarcode 后追加到购物车
        },
      });
      return;
    }
    if (action === 'noCode') {
      this._addBlankRental();
      return;
    }
    // search 由子组件内部处理（开搜索 modal → addSingleProduct 事件 → onAddSingleProduct）
    wx.showToast({ title: '操作（下一步迭代）', icon: 'none' });
  },

  // 「无码物品」入口：追加一个 category_id=null 的 rental 含一个待选分类的主项 rentItem。
  // 用户在 form 组件内点 rentItem 的「分类」行打开分类选择 modal；选定后由 form 组件内的
  // _applyCategoryChange 拉 fullCategory + priceList，更新主项 + 按 associateCategories 重建附件项。
  _addBlankRental() {
    // 默认模式和起租时间见 rentDatePrice.defaultRentStart（万龙立即租赁；崇礼旗舰店 18 点后延时租赁、第二天起租）
    const start = rentDatePrice.defaultRentStart(this.data.shop, new Date());
    const startDate = start.date;
    const startDateIsWeekend = start.startDateIsWeekend;
    const startDateTime = start.startDateTime;
    const defaultPickType = start.pickType;
    const atOnce = start.atOnce;

    const mainItem = {
      id: 0,
      rental_id: 0,
      is_associate: false,
      noCode: true,
      canChooseCategory: false,
      chooseCategories: [],
      chooseingCategory: false,
      categoryName: '',
      class_name: '',
      name: null,
      code: null,
      rent_product_id: null,
      category_id: null,
      memo: '',
      category: null,
      pick_type: defaultPickType,
      atOnce,
      valid: 1,
    };

    const rental = {
      id: 0,
      order_id: null,
      package_id: null,
      category_id: null,
      name: '',
      valid: 0,
      expectDays: 1,
      guaranty: 0,
      realGuaranty: 0,
      guaranty_discount: 0,
      start_date: startDateTime,
      startDateIsWeekend,
      priceList: [],
      memo: '',
      timeStamp: Date.now(),
      pick_type: defaultPickType,
      atOnce,
      category: null,
      rentItems: [mainItem],
    };
    util.createRentalDetail(rental, new Date(startDate), new Date(startDate), this.data.shop);
    this._appendRentals([rental]);
  },

  // 「搜索单品」选中产品后：构造 package_id=null 的 rental 追加到购物车
  // rentItems = [主项（已填好编码/名称）, ...附件项（按品类带的 associateCategories 自动生成）]
  // 后端 SaveRentRecept 保存后会调 BuildAssociates 同步关联表，但返回的 order 不含新插入的附件项，
  // 所以前端必须自己构造附件项一起提交（参考 RentController.cs#BuildAssociates 4363-4400）
  async onAddSingleProduct(e) {
    const product = (e.detail || {}).product;
    if (!product || !product.category) return;
    const data = require('../../../utils/data.js');
    wx.showLoading({ title: '加载中...', mask: true });
    try {
      const [shopObj, fullCategory] = await Promise.all([
        data.getShopByNamePromise(this.data.shop || ''),
        data.getRentCategoryPromise(product.category.id),
      ]);
      if (!shopObj || !shopObj.id) {
        wx.hideLoading();
        wx.showToast({ title: '店铺信息未加载，请重试', icon: 'none' });
        return;
      }
      const priceList = await data.getRentPriceListPromise(shopObj.id, '分类', product.category.id, '门市', true);
      wx.hideLoading();

      // 默认模式和起租时间见 rentDatePrice.defaultRentStart（万龙立即租赁；崇礼旗舰店 18 点后延时租赁、第二天起租）
      const start = rentDatePrice.defaultRentStart(this.data.shop, new Date());
      const startDate = start.date;
      const startDateIsWeekend = start.startDateIsWeekend;
      const startDateTime = start.startDateTime;
      const defaultPickType = start.pickType;
      const atOnce = start.atOnce;
      const deposit = (product.category && product.category.deposit) || 0;

      // 主装备项（已填好的单品）
      const mainItem = {
        id: 0,
        rental_id: 0,
        is_associate: false,
        noCode: false,
        canChooseCategory: false,
        chooseCategories: [product.category],
        chooseingCategory: false,
        categoryName: product.category.name,
        class_name: product.category.name,
        name: product.name || '',
        code: String(product.barcode || ''),
        rent_product_id: product.id,
        category_id: product.category.id,
        memo: '',
        category: product.category,
        pick_type: defaultPickType,
        atOnce,
        valid: 1,
      };

      // 附件项：按品类的 associateCategories 自动生成（如租双板带雪杖）
      // 字段对齐后端 BuildAssociates 默认值：noCode=true, atOnce=true, is_associate=true
      const associates = (fullCategory && fullCategory.associateCategories) || [];
      const associateItems = associates.map(a => {
        const cat = a.category || {};
        return {
          id: 0,
          rental_id: 0,
          is_associate: true,
          noCode: true,
          canChooseCategory: false,
          chooseCategories: [cat],
          chooseingCategory: false,
          categoryName: cat.name || '',
          class_name: cat.name || '',
          name: null,
          code: null,
          rent_product_id: null,
          category_id: a.associate_id,
          memo: '',
          category: cat,
          pick_type: defaultPickType,
          atOnce,
          valid: 1,
        };
      });

      const rental = {
        id: 0,
        order_id: null,
        package_id: null,
        category_id: product.category.id,
        name: product.category.name,
        valid: 0,
        expectDays: 1,
        guaranty: deposit,
        realGuaranty: deposit,
        guaranty_discount: 0,
        start_date: startDateTime,
        startDateIsWeekend,
        priceList: priceList || [],
        memo: '',
        timeStamp: Date.now(),
        pick_type: defaultPickType,
        atOnce,
        category: product.category,
        rentItems: [mainItem].concat(associateItems),
      };
      util.createRentalDetail(rental, new Date(startDate), new Date(startDate), this.data.shop);
      this._appendRentals([rental]);
    } catch (err) {
      wx.hideLoading();
      console.warn('onAddSingleProduct failed', err);
      wx.showToast({ title: '添加失败，请重试', icon: 'error' });
    }
  },

  _appendRentals(rentals) {
    const current = (this.data.order && this.data.order.rentals) ? this.data.order.rentals.slice() : [];
    const merged = current.concat(rentals);
    this._tagRentDrafts(merged);
    this._rentRevision = (this._rentRevision || 0) + 1;
    if (this.data.order) this.data.order.rentals = merged;
    this.setData({ 'order.rentals': merged });
    Promise.resolve(this.saveRentReceptOrder()).catch(() => {});
  },

  onEditRental(e) {
    // TODO: 弹出押金 / 租金 / 起租 / 租赁形式 / 装备录入面板
    wx.showToast({ title: '编辑租赁明细（下一步迭代）', icon: 'none' });
  },

  onSortChange(e) {
    // 按时间 / 按品种切换：第一步先记录，后续在子组件中按 sort 重排
    // const { sort } = e.detail;
  },

  onCheckout(e) {
    if (this.data.bizType === 'maintain') {
      const d = (e && e.detail) || {};
      if (Array.isArray(d.cares)) {
        this.setData({ 'order.cares': d.cares });
      }
      // useDeposit：care_recept_form 传来的「使用储值支付」意向，随去结算落到订单（本期仅记录）
      this._checkoutCare(!!d.useDeposit);
      return;
    }
    const order = this.data.order;
    if (!order || !order.id) {
      wx.showToast({ title: '订单尚未生成', icon: 'none' });
      return;
    }
    wx.showLoading({ title: '下单中…', mask: true });
    // 先把最新一笔编辑落盘：用户改完押金/租金/起租后立刻点结算，
    // 之前 syncRent 触发的 saveRentReceptOrder 可能还在飞行，需等它收尾后再下单。
    Promise.resolve(this.saveRentReceptOrder()).then(() => {
      const placedOrderId = (this.data.order && this.data.order.id) || order.id;
      const placeUrl = app.globalData.requestPrefix
        + 'Order/PlaceRentOrder/' + placedOrderId
        + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '') + '&autoBenefit=true';
      return util.performWebRequest(placeUrl, null);
    }).then((rentOrder) => {
      wx.hideLoading();
      if (!rentOrder || rentOrder.valid != 1) {
        wx.showToast({ title: '下单失败', icon: 'none' });
        return;
      }
      wx.navigateTo({
        url: '/pages/payment/settle/index?orderId=' + rentOrder.id,
      });
      // 立刻把本地订单脱钩，让下一次"去结算"在后端建一个全新订单（而不是给已下单的订单累加 payment）。
      // 清空 server 端绑定的 id/code/valid，并把所有 rental / rentItem 的 id 清零，
      // 这样后续 saveRentReceptOrder 会被后端当作新订单处理。
      // 保证金记录也要清：PlaceRentOrder 刚给这单生成了保证金记录并随响应带回，留着它再保存新单，
      // 后端会按已有 id 插入而 500（2026-11-12 生产实录）。它同时挂在订单级 guarantys 和每个 rental 的
      // guaranties 两处，两处都清（11-14 杨天帅又 500：上次只清了 rental 级）。
      this.setData({
        order: {
          ...rentOrder,
          id: 0,
          code: null,
          valid: 0,
          guarantys: [],
          rentals: (rentOrder.rentals || []).map((r) => ({
            ...r,
            id: 0,
            order_id: 0,
            guaranties: [],
            rentItems: (r.rentItems || []).map((ri) => ({
              ...ri,
              id: 0,
              rental_id: 0,
            })),
          })),
        },
      });
    }).catch((err) => {
      wx.hideLoading();
      console.warn('checkout failed', err);
      wx.showToast({ title: err === '该租赁物暂不可用' ? err : '下单失败', icon: 'none' });
    });
  },

  /* ---------- 与后端同步：调 Rent/SaveRentRecept ----------
   * 返回 Promise，便于 onCheckout 等同步链接调用前 await 落盘。
   * 调用方未消费 Promise 时（fire-and-forget），异常已在 .catch 里吞掉，不会抛到外面。
   */
  saveRentReceptOrder() {
    const that = this;
    if (this._rentSaveInFlight) {
      if (!this._rentSaveQueued) {
        this._rentSaveQueued = this._rentSaveInFlight.catch(() => {}).then(() => {
          that._rentSaveQueued = null;
          return that.saveRentReceptOrder();
        });
      }
      return this._rentSaveQueued;
    }
    const clear = () => { that._rentSaveInFlight = null; };
    const request = Promise.resolve(this._doSaveRentRecept());
    this._rentSaveInFlight = request.then(r => { clear(); return r; }, e => { clear(); throw e; });
    return this._rentSaveInFlight;
  },

  _tagRentDrafts(rentals) {
    const next = () => 'rent-' + Date.now() + '-' + (this._rentClientSeq = (this._rentClientSeq || 0) + 1);
    (rentals || []).forEach(r => {
      if (!r.id && !r.rentClientKey) r.rentClientKey = next();
      (r.rentItems || []).forEach(item => { if (!item.id && !item.rentItemClientKey) item.rentItemClientKey = next(); });
    });
  },

  _doSaveRentRecept() {
    const order = this.data.order;
    const revision = this._rentRevision || 0;
    this._tagRentDrafts(order.rentals);
    if (!order.shop) {
      wx.showToast({ title: '店铺不能为空', icon: 'error' });
      return Promise.reject(new Error('店铺不能为空'));
    }
    if (!order.rentals || order.rentals.length === 0) {
      // 空购物车：仅在订单已存在（id > 0）时同步给后端清空，
      // 否则跳过避免首次进入就生成空订单
      if (!order.id) return Promise.resolve(null);
    }

    // 复制并清理 rental，避免循环引用 / 后端拒收（与旧 recept_new 一致）
    const payload = {
      ...order,
      contact_name:   this.data.customer.name || null,
      contact_gender: this.data.customer.gender || null,
      contact_num:    this.data.customer.cell || null,
      member_id:      this.data.customer.memberId || null,
      type:           '租赁',
      valid:          0,
      recepting:      1,
      // 保证金记录只由「去结算」生成，草稿保存不回传（订单级 guarantys + 每个 rental 的 guaranties）
      guarantys:      [],
      rentals: (order.rentals || []).map((r) => {
        const copy = { ...r };
        copy.rentItems = (r.rentItems || []).map(item => ({ ...item }));
        if (copy.startDate) copy.startDate = util.formatDate(new Date(copy.startDate));
        if (copy.pricePresets) {
          copy.pricePresets = copy.pricePresets.map((p) => ({ ...p, id: 0 }));
        }
        copy.details = null;
        copy.category = null;
        copy.guaranties = [];
        return copy;
      }),
    };

    const url = app.globalData.requestPrefix
      + 'Rent/SaveRentRecept?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')
      + this._receptQuery() + '&benefitOptions=true';
    return util.performWebRequest(url, payload).then((submitted) => {
      // 后端返回的最新 order，本地同步（保持 timeStamp 用于 wx:key）
      if (submitted && submitted.rentals) {
        submitted.rentals.forEach((r) => {
          r.timeStamp = (new Date(r.create_date || Date.now())).getTime();
        });
        if ((this._rentRevision || 0) !== revision) {
          const current = (this.data.order && this.data.order.rentals) || [];
          const sent = payload.rentals || [];
          submitted.rentals = current.map((local, index) => {
            let sentIndex = sent.findIndex(s => local.id && s.id === local.id);
            if (sentIndex < 0 && local.rentClientKey) sentIndex = sent.findIndex(s => s.rentClientKey === local.rentClientKey);
            if (sentIndex < 0 && !local.rentClientKey && local.timeStamp) sentIndex = sent.findIndex(s => s.timeStamp === local.timeStamp);
            const saved = sentIndex >= 0 ? submitted.rentals[sentIndex] : null;
            if (!saved) return local;
            const sentItems = sent[sentIndex].rentItems || [];
            const savedItems = saved.rentItems || [];
            const rentItems = (local.rentItems || []).map((item, itemIndex) => {
              let j = sentItems.findIndex(s => item.id && s.id === item.id);
              if (j < 0 && item.rentItemClientKey) j = sentItems.findIndex(s => s.rentItemClientKey === item.rentItemClientKey);
              const serverItem = j >= 0 ? savedItems[j] : null;
              return serverItem ? { ...item, id: item.id || serverItem.id, rental_id: serverItem.rental_id || saved.id } : item;
            });
            return { ...local, id: local.id || saved.id, order_id: local.order_id || saved.order_id || submitted.id, rentItems };
          });
        }
      }
      this._acceptReceptMember(submitted);
      this._reportShopSource(submitted);
      this.data.order = submitted;
      this.setData({ order: submitted });
      return submitted;
    }).catch((err) => {
      console.warn('saveRentReceptOrder failed', err);
      throw err;
    });
  },

  /* ---------- 与后端同步：调 Care/SaveCareRecept ----------
   * 保存串行化入口：上一笔在飞时不并发发第二笔——order.id=0 时并发的两笔都会走后端
   * create 分支重复建单（2026-07-11 生产实录：孤儿草稿成对出现，间隔 ~90ms）。
   * 在飞时排队一笔「待重存」，上一笔返回（拿到 order.id）后再用当时的最新状态重存；
   * 排队期间的多次触发合并为同一笔。返回的 Promise 始终以最后落盘的状态 resolve，
   * 供 _checkoutCare await。
   */
  saveCareReceptOrder() {
    if (this.data.careCardSubmitted) return Promise.resolve(this.data.order);
    const that = this;
    if (this._careSaveInFlight) {
      if (!this._careSaveQueued) {
        this._careSaveQueued = this._careSaveInFlight.catch(() => {}).then(() => {
          that._careSaveQueued = null;
          return that.saveCareReceptOrder();
        });
      }
      return this._careSaveQueued;
    }
    const clear = () => { that._careSaveInFlight = null; };
    const p = Promise.resolve(this._doSaveCareRecept());
    this._careSaveInFlight = p.then(
      (r) => { clear(); return r; },
      (e) => { clear(); throw e; }
    );
    return this._careSaveInFlight;
  },

  /* 实际保存逻辑。与 saveRentReceptOrder 同模式。
   * 响应合并原则（2026-07-09 重构）：以「响应时刻的最新本地状态」为基底，只从响应吸收
   * 服务端生成的 care.id / order_id / careImage.id——不能拿响应整体覆盖本地：POST 之后
   * 用户可能已继续操作（换卡/改服务项），晚到的响应整体覆盖会把新状态冲掉
   * （曾复现：选机打蜡季卡后加选修刃，季卡选择被更早一次保存的晚到响应冲掉）。
   */
  async _supplementOldCustomerCoupon(identity) {
    let saved = await this.saveCareReceptOrder();
    if (!saved) return null;
    while (this._careSaveQueued || this._careSaveInFlight) {
      saved = await (this._careSaveQueued || this._careSaveInFlight);
      if (!saved) return null;
    }
    const order = this.data.order || {};
    const care = (order.cares || []).find(c => identity.timeStamp ? c.timeStamp === identity.timeStamp : Number(c.id) === Number(identity.id));
    if (!order.id || !care || !care.id || care.ticket_code || care.use_card || care.coach_card_id) return null;
    const url = app.globalData.requestPrefix + 'Care/SupplementOldCustomerCoupon?orderId=' + encodeURIComponent(order.id)
      + '&careId=' + encodeURIComponent(care.id) + '&sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '');
    const ticket = await util.performWebRequest(url, {});
    return ticket ? { ...ticket, _careId: care.id, _orderId: order.id } : null;
  },

  _doSaveCareRecept() {
    const order = this.data.order;
    if (!order.shop) {
      wx.showToast({ title: '店铺不能为空', icon: 'error' });
      return Promise.reject(new Error('店铺不能为空'));
    }
    if (!order.cares || order.cares.length === 0) {
      // 空购物车：仅在订单已存在时同步清空，避免首次进入就生成空订单
      if (!order.id) return Promise.resolve(null);
    }

    // 装备类型（单板/双板）是每件装备的必填项：只要有一件未选类型就跳过本次保存，
    // 不把 equipment=null 的草稿落库；等类型选定后的下一次 syncCare 再整单保存。
    // 去结算路径不受影响：checkout 由组件 canCheckout 门控（每件「已录入」才可点，含类型必选）。
    const pendingRemoval = (this._removedCareCoupons || []).length > 0;
    const untyped = (order.cares || []).filter(c => !c.equipment);
    if (untyped.length && (!pendingRemoval || !order.id || untyped.some(c => c.id > 0))) {
      console.log('[saveCareReceptOrder] 存在未选类型（单板/双板）的装备，跳过 SaveCareRecept');
      return Promise.resolve(null);
    }

    // 删除已保存的装备时，即使有新加的空卡片也应及时同步删除；空卡片仍留在页面。
    const localCares = (order.cares || []).filter(c => c.equipment);
    const sentCares = localCares.slice();
    const removedCareCoupons = (this._removedCareCoupons || []).slice();
    const payload = {
      ...order,
      removedCareCoupons,
      contact_name:   this.data.customer.name || null,
      contact_gender: this.data.customer.gender || null,
      contact_num:    this.data.customer.cell || null,
      member_id:      this.data.customer.memberId || null,
      type:           '养护',
      valid:          0,
      recepting:      1,
      rentals:        [],
      cares: localCares.map((c) => {
        const copy = { ...c };
        // ticket/product 是前端展示对象，后端 Care 模型没有对应字段；ticket_code 标量已在 copy 里
        copy.ticket = null;
        copy.product = null;
        copy.tasks = null;
        copy.order = null;
        return copy;
      }),
    };

    const url = app.globalData.requestPrefix
      + 'Care/SaveCareRecept?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')
      + this._receptQuery()
      + (this._allowCareOrderReopen ? '&allowReopen=true' : '');
    return util.performWebRequest(url, payload).then((submitted) => {
      if (removedCareCoupons.length) {
        this._removedCareCoupons = (this._removedCareCoupons || []).filter(item => !removedCareCoupons.includes(item));
        const released = removedCareCoupons.filter(item => !this._removedCareCoupons.some(pending => pending.ticketCode === item.ticketCode))
          .map(item => item.ticketCode);
        const form = typeof this.selectComponent === 'function' && this.selectComponent('#careForm');
        if (form && typeof form.releaseRemovedCareCoupons === 'function') form.releaseRemovedCareCoupons(released);
      }
      this._allowCareOrderReopen = false;
      if (submitted && submitted.cares) {
        // 基底 = 响应时刻的最新本地 cares（可能比 POST 时的 localCares 更新）；
        // 先用装备 ID / 临时时间戳找到提交时的位置，再从同一位置的响应回填主键。
        const curCares = (this.data.order.cares || []);
        const srvCares = submitted.cares;
        submitted.cares = curCares.map((localC, i) => {
          let sentIndex = sentCares.findIndex(c => localC.id && c.id === localC.id);
          if (sentIndex < 0 && localC.timeStamp) sentIndex = sentCares.findIndex(c => c.timeStamp === localC.timeStamp);
          if (sentIndex < 0) sentIndex = sentCares.indexOf(localC);
          if (sentIndex < 0 && !localC.id && !localC.timeStamp && curCares.length === sentCares.length) sentIndex = i;
          const srv = sentIndex >= 0 ? srvCares[sentIndex] : null;
          if (!srv) return localC; // POST 后新增的装备：本次响应没有它，下次保存再落库
          const merged = { ...localC };
          merged.id = merged.id || srv.id;
          merged.order_id = merged.order_id || srv.order_id;
          merged.timeStamp = merged.timeStamp || (new Date(srv.create_date || Date.now())).getTime();
          // 照片保留本地展示字段（url/thumb），按 image_id 回填服务端生成的 careImage.id。
          // 若整个用本地对象覆盖，id 永远是 0 → 下次保存后端重复插行 + 删旧行时跟踪撞键 500
          const srvImgs = srv.careImages || [];
          merged.careImages = (merged.careImages || []).map((lim) => {
            const hit = srvImgs.find((s) => s.image_id === lim.image_id);
            return hit ? { ...lim, id: lim.id || hit.id, care_id: hit.care_id || lim.care_id } : lim;
          });
          return merged;
        });
        // 服务端返回的 care.id 回填到照片关联，便于后续保存
        submitted.cares.forEach((c) => {
          (c.careImages || []).forEach((im) => { im.care_id = c.id || im.care_id; });
        });
      }
      if (submitted) {
        submitted.rentals = submitted.rentals || [];
        if (!submitted.code && order.code) submitted.code = order.code;
      }
      this._acceptReceptMember(submitted);
      this._reportShopSource(submitted);
      this.setData({ order: submitted });
      return submitted;
    }).catch((err) => {
      console.warn('saveCareReceptOrder failed', err);
      throw err;
    });
  },

  // 养护去结算：await 落盘 → Order/PlaceCareOrder → settle。
  // 未立即生效（dealed != 1）的订单保留本地 order.id/cares，从结算页返回后可修改原单并沿用原单号重算；
  // 已立即生效（0 元纯质保/招待 dealed == 1）则立刻脱钩准备下一单。
  // useDeposit：店员勾选的「使用储值支付」意向，随 PlaceCareOrder 落到订单（本期仅记录，扣款后续规划）
  _checkoutCare(useDeposit) {
    if (this.data.careCardSelections.length) { return this._checkoutCareCards(); }
    const order = this.data.order;
    if (!order || !order.cares || order.cares.length === 0) {
      wx.showToast({ title: '购物车是空的', icon: 'none' });
      return;
    }
    // 0 元且未用任何权益（储值/卡/券）的单（纯质保/招待）：PlaceCareOrder 即刻生效、
    // 结算页也没有支付/核销等任何确认环节，先弹确认防误触。金额按服务端最近一次
    // CalcCareCharge 回填的 care 字段估算，与 PlaceCareOrder 的权威重算同源
    const cares = order.cares || [];
    const estTotal = cares.reduce((s, c) => s
      + (c.common_charge || 0) + (c.repair_charge || 0)
      - (c.discount || 0) - (c.ticket_discount || 0), 0);
    const usedBenefit = useDeposit
      || cares.some((c) => c.use_card || (c.ticket_code && String(c.ticket_code).trim() !== ''));
    if (Math.round(estTotal * 100) === 0 && !usedBenefit) {
      const that = this;
      wx.showModal({
        title: '确认下单',
        content: '本单金额为 ¥0.00，无需收款，确认后订单立即生效。',
        success(res) {
          if (res.confirm) that._doCheckoutCare(useDeposit);
        },
      });
      return;
    }
    return this._doCheckoutCare(useDeposit);
  },

  _doCheckoutCare(useDeposit) {
    // 不再要求进入时已有 order.id：草稿保存可能还在飞行（刚下过一单脱钩重建时尤甚），
    // 等串行化保存收尾——没有 id 时这笔保存本身就会建单——再取 id 下单
    wx.showLoading({ title: '下单中…', mask: true });
    return Promise.resolve(this.saveCareReceptOrder()).then(() => {
      const placedOrderId = (this.data.order && this.data.order.id) || 0;
      if (!placedOrderId) {
        const err = new Error('订单尚未生成，请重试');
        err._toastMsg = '订单尚未生成，请重试';
        throw err;
      }
      const placeUrl = app.globalData.requestPrefix
        + 'Order/PlaceCareOrder/' + placedOrderId
        + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')
        + '&useDeposit=' + (useDeposit ? 'true' : 'false')
        + (this._allowCareOrderReopen ? '&allowReopen=true' : '');
      return util.performWebRequest(placeUrl, null);
    }).then((careOrder) => {
      wx.hideLoading();
      if (!careOrder || careOrder.valid != 1) {
        wx.showToast({ title: '下单失败', icon: 'none' });
        return;
      }
      if (careOrder.dealed == 1) {
        this._resetCareOrderForNext();
        wx.navigateTo({
          url: '/pages/payment/settle/index?orderId=' + careOrder.id,
        });
        return;
      }
      const curOrder = this.data.order || {};
      const srvCares = careOrder.cares || [];
      const mergedCares = (curOrder.cares || []).map((localC) => {
        const hit = localC && localC.id ? srvCares.find((sc) => sc && sc.id === localC.id) : null;
        if (hit && hit.member_equipment_id && hit.member_equipment_id > 0) {
          return { ...localC, member_equipment_id: hit.member_equipment_id };
        }
        return localC;
      });
      this._pendingCareSettleOrderId = careOrder.id;
      this._allowCareOrderReopen = false;
      this.setData({
        order: {
          ...curOrder,
          id: careOrder.id,
          code: careOrder.code || curOrder.code || null,
          valid: careOrder.valid,
          recepting: 0,
          total_amount: careOrder.total_amount,
          paying_amount: careOrder.paying_amount,
          pay_with_deposit: careOrder.pay_with_deposit,
          cares: mergedCares,
        },
      });
      wx.navigateTo({
        url: '/pages/payment/settle/index?orderId=' + careOrder.id,
      });
    }).catch((err) => {
      wx.hideLoading();
      if (err && err._toastMsg) {
        wx.showToast({ title: err._toastMsg, icon: 'none' });
        return;
      }
      console.warn('care checkout failed', err);
      // performWebRequest 已 toast 后端 message（如"非雪季养护需要匹配会员"），这里不重复弹
    });
  },

  /* ---------- 零售：去结算 → Order/PlaceOrder → settle ----------
   * 零售不存草稿（2026-10-21 用户决定）：表单只在本地，点「去结算」才建单（valid=1）。
   * 订单结构与旧版 components/retail/retail_footer.placeOrder 一致：一单一笔 retails[0]，
   * 招待单不计入应收（total_amount = paying_amount = 0，结算页走「确认生效」）。
   * is_test 不传：PlaceOrder 按店员 id 判定测试单，会覆盖客户端的值。
   */
  onRetailCheckout(e) {
    const { retail, retailImages } = e.detail || {};
    if (!retail) return;
    if (this._retailPlacing) return;
    if (!this.data.shop) {
      wx.showToast({ title: '店铺不能为空', icon: 'none' });
      return;
    }
    const amount = retail.order_type === '招待' ? 0 : Math.round((retail.deal_price || 0) * 100) / 100;
    const order = {
      id: 0,
      type: '零售',
      shop: this.data.shop,
      contact_name:   this.data.customer.name || null,
      contact_gender: this.data.customer.gender || null,
      contact_num:    this.data.customer.cell || null,
      member_id:      this.data.customer.memberId || null,
      total_amount: amount,
      paying_amount: amount,
      retails: [retail],
      retailImages: retailImages || [],
    };
    this._retailPlacing = true;
    wx.showLoading({ title: '下单中…', mask: true });
    const url = app.globalData.requestPrefix
      + 'Order/PlaceOrder?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')
      + this._receptQuery();
    util.performWebRequest(url, order).then((placed) => {
      wx.hideLoading();
      this._retailPlacing = false;
      if (!placed || !placed.id || placed.valid != 1) {
        wx.showToast({ title: '下单失败', icon: 'none' });
        return;
      }
      this._reportShopSource(placed);
      wx.navigateTo({
        url: '/pages/payment/settle/index?orderId=' + placed.id,
      });
      // 表单清空：从结算页返回时是一张空白新单，避免同一笔被重复下单
      const form = this.selectComponent('#retailForm');
      if (form) form.reset();
    }).catch((err) => {
      wx.hideLoading();
      this._retailPlacing = false;
      // performWebRequest 已 toast 后端 message（如「七色米订单号重复」），这里不重复弹
      console.warn('retail checkout failed', err);
    });
  },
});
