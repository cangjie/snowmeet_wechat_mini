const cards = require('../../../utils/careCardSale.js');

const initialData = {
  careCardSelections: [], careCardPreview: null, careCardError: '', careCardMode: '', careCardSubmitted: false,
  cardSaleShow: false, cardSaleProducts: [], cardSalePreview: null,
  cardSaleLoading: false, cardSaleBusy: false, cardSaleError: ''
};

const methods = {
  _cardApi(action, body, orderId) { return cards.request(action, body, orderId); },
  async _waitCarePricing() {
    const form = typeof this.selectComponent === 'function' && this.selectComponent('#careForm');
    if (form && typeof form.waitForPrices === 'function') await form.waitForPrices();
  },

  _computeCareCardCares(cares, preview) {
    const projects = (preview && preview.projects) || [];
    return (cares || []).map(c => {
      const project = projects.find(p => p.careId === c.id);
      const { careId, ...flags } = project || {};
      return Object.assign({}, c, flags, {
        use_card: false, card_id: null, card_name: null,
        ticket_code: null, ticket: null, card_equip_lock: false, card_pending_open: false,
        common_charge: project ? project.common_charge || 0 : c.common_charge || 0,
        discount: project ? project.discount || 0 : c.discount || 0, ticket_discount: 0
      });
    });
  },

  async _loadCareCardDraftPatch(order) {
    if (!order || !order.id) return null;
    try {
      const draft = await this._cardApi('GetDraft', null, order.id);
      if (this._careCardPageUnloaded) return null;
      const selections = (draft && draft.selections) || [];
      const hadDraft = selections.length > 0;
      const preview = (draft && draft.preview) || {};
      const isSingleOrderPending = !!(draft && draft.retailOrderId
        && Number(draft.retailOrderId) === Number(draft.careOrderId) && draft.state === 'pending');
      const patch = {
        careCardSelections: selections,
        careCardMode: hadDraft ? cards.serviceMode(preview.items && preview.items[0]) : '',
        careCardPreview: null,
        careCardError: '',
        careCardSubmitted: false
      };
      let cares = order.cares || [];
      if (hadDraft) {
        if (!draft.retailOrderId || isSingleOrderPending) {
          cares = this._computeCareCardCares(cares, preview);
          patch.careCardPreview = cards.displayPreview(preview, cares);
          patch.careCardError = (preview.errors || []).join('；');
        } else {
          // 已提交单保留真实发卡/核销引用，恢复结算只更新展示，不重新清卡。
          patch.careCardPreview = cards.displayPreview(preview, cares);
          patch.careCardSubmitted = true;
          patch.careCardError = '订单已提交，请点击去结算继续付款';
        }
      } else if (draft && draft.retailOrderId && !isSingleOrderPending) {
        patch.careCardSubmitted = true;
        patch.careCardError = '订单已提交，请点击去结算继续付款';
      }
      return { draft, hadDraft, isSingleOrderPending, cares, patch };
    } catch (e) {
      console.warn('load care card draft failed', e);
      return null;
    }
  },

  _applyLoadedCareCardDraft(loaded, applyToData) {
    if (!loaded) return;
    this._hadCareCardDraft = loaded.hadDraft;
    const draft = loaded.draft || {};
    if (draft.retailOrderId) {
      if (loaded.isSingleOrderPending) {
        this._allowCareOrderReopen = true;
        this._pendingCareSettleOrderId = Number(draft.careOrderId);
        this._careCardSettlement = null;
      } else {
        this._rememberCareCardSettlement(draft.retailOrderId, draft.careOrderId);
      }
    }
    if (applyToData) {
      this.setData(Object.assign({}, loaded.patch, { 'order.cares': loaded.cares }));
    }
  },

  async _restoreCareCardDraft() {
    if (this.data.bizType !== 'maintain' || !this.data.order.id) return;
    const loaded = await this._loadCareCardDraftPatch(this.data.order);
    if (!loaded || this._careCardPageUnloaded) return;
    this._applyLoadedCareCardDraft(loaded, true);
  },

  _applyCareCardPreview(preview) {
    const cares = this._computeCareCardCares(this.data.order.cares, preview);
    this.setData({ 'order.cares': cares, careCardMode: cards.serviceMode(preview.items && preview.items[0]),
      careCardPreview: cards.displayPreview(preview, cares), careCardError: (preview.errors || []).join('；') });
  },

  _invalidateCareCardTrial() {
    this._careCardRevision = (this._careCardRevision || 0) + 1;
    if (this.data.careCardSelections.length) this.setData({ careCardPreview: null, careCardError: '装备或项目已变更，正在重新试算' });
    if (this.data.cardSaleShow) this.setData({ cardSalePreview: null, cardSaleError: '',
      cardSaleLoading: cards.selections(this.data.cardSaleProducts).length > 0 });
  },

  _cardSavePayload(orderId, selections) {
    const payload = { orderId, selections };
    if (this._allowCareOrderReopen) payload.allowReopen = true;
    return payload;
  },

  async _refreshSavedCareCards(expectedRevision) {
    if (expectedRevision != null && expectedRevision !== this._careCardRevision) return;
    if (this._careCardSubmitting || this.data.careCardSubmitted) return;
    if (this.data.cardSaleShow) { await this.onCardRecalculate(); return; }
    if (!this.data.careCardSelections.length) return;
    const revision = this._careCardRevision;
    try {
      await this._waitCarePricing();
      if (revision !== this._careCardRevision) return;
      const preview = await this._cardApi('SaveDraft', this._cardSavePayload(this.data.order.id, this.data.careCardSelections));
      this._allowCareOrderReopen = false;
      if (revision !== this._careCardRevision) return;
      this._applyCareCardPreview(preview);
    } catch (e) {
      if (revision === this._careCardRevision) this.setData({ careCardError: String(e.message || e || '请重新选择卡类') });
    }
  },

  async onAddCareCard() {
    if (this.data.cardSaleBusy) return;
    if (this.data.careCardSubmitted) { wx.showToast({ title: '本单已提交，请继续结算', icon: 'none' }); return; }
    if (!this.data.customer.memberId) { wx.showToast({ title: '请先匹配会员', icon: 'none' }); return; }
    if (!(this.data.order.cares || []).length) { wx.showToast({ title: '请先添加装备', icon: 'none' }); return; }
    this.setData({ cardSaleShow: true, cardSaleLoading: true, cardSaleError: '', cardSalePreview: null });
    try {
      await this._waitCarePricing();
      await this.saveCareReceptOrder();
      const result = await this._cardApi('GetProducts');
      if (!result.enabled) throw new Error('服务器尚未启用养护购卡，请先使用原有开单流程');
      const selected = this.data.careCardSelections;
      this.setData({ cardSaleProducts: (result.products || []).map(p => Object.assign({}, p, {
        quantity: selected.some(s => s.productId === p.id) ? 1 : 0,
        priceLabel: Number(p.price || 0).toFixed(2),
        ruleLabel: (p.total == null ? '季卡 · 不限总次数' : p.total + '次') + ' · '
          + ({ single: '单项', dual: '双项', machine: '机打蜡', wax: '热蜡' }[cards.serviceMode(p)] || ''),
        bindingLabel: p.requiresBinding ? '限本次绑定雪板' : '不绑定雪板',
        unavailable: cards.serviceMode(p) === 'machine' && this.data.order.cares.length !== 1
      })) });
      await this.onCardRecalculate();
    } catch (e) { this.setData({ cardSaleError: String(e.message || e || '加载卡类失败') }); }
    finally { this.setData({ cardSaleLoading: false }); }
  },

  onCareCardToggle(e) {
    if (this.data.cardSaleBusy) return;
    const id = Number(e.currentTarget.dataset.id);
    const target = this.data.cardSaleProducts.find(p => p.id === id);
    if (!target || target.unavailable) return;
    const products = this.data.cardSaleProducts.map(p => Object.assign({}, p, {
      quantity: p.id === id && !target.quantity ? 1 : 0
    }));
    this.setData({ cardSaleProducts: products });
    this.onCardRecalculate();
  },

  async onCardRecalculate() {
    if (this._careCardSubmitting) return;
    const revision = this._careCardRevision = (this._careCardRevision || 0) + 1;
    const selected = cards.selections(this.data.cardSaleProducts);
    this.setData({ cardSaleLoading: true, cardSalePreview: null, cardSaleError: '' });
    if (!selected.length) { this.setData({ cardSaleLoading: false }); return; }
    try {
      await this._waitCarePricing();
      await this.saveCareReceptOrder();
      if (revision !== this._careCardRevision) return;
      const preview = await this._cardApi('Preview', this._cardSavePayload(this.data.order.id, selected));
      if (revision !== this._careCardRevision || !this.data.cardSaleShow) return;
      this.setData({ cardSalePreview: cards.displayPreview(preview, this.data.order.cares) });
    } catch (e) {
      if (revision === this._careCardRevision) this.setData({ cardSaleError: String(e.message || e || '试算失败') });
    } finally {
      if (revision === this._careCardRevision) this.setData({ cardSaleLoading: false });
    }
  },

  onCareCardClose() {
    if (this.data.cardSaleBusy) return;
    this._careCardRevision = (this._careCardRevision || 0) + 1;
    this.setData({ cardSaleShow: false, cardSaleLoading: false });
  },

  async onRemoveCareCards() {
    if (this.data.cardSaleBusy) return;
    if (this.data.careCardSubmitted) { wx.showToast({ title: '本单已提交，请继续结算', icon: 'none' }); return; }
    this.setData({ cardSaleBusy: true });
    try {
      await this._waitCarePricing();
      await this.saveCareReceptOrder();
      await this._cardApi('SaveDraft', this._cardSavePayload(this.data.order.id, []));
      this._allowCareOrderReopen = false;
      this._hadCareCardDraft = false;
      const cares = (this.data.order.cares || []).map(c => (c && c.use_card && !c.card_id ? Object.assign({}, c, { use_card: false }) : c));
      this.setData({ 'order.cares': cares, careCardSelections: [], careCardPreview: null, careCardError: '', careCardMode: '', cardSaleShow: false });
    } catch (e) { wx.showToast({ title: String(e.message || e || '移除失败'), icon: 'none' }); }
    finally { this.setData({ cardSaleBusy: false }); }
  },

  async onCareCardConfirm() {
    if (this.data.cardSaleBusy || this.data.cardSaleLoading || !this.data.cardSalePreview || this.data.cardSaleError) return;
    const displayed = this.data.cardSalePreview;
    const selected = cards.selections(this.data.cardSaleProducts);
    this._careCardSubmitting = true;
    this.setData({ cardSaleBusy: true });
    try {
      await this._waitCarePricing();
      await this.saveCareReceptOrder();
      const orderId = this.data.order.id;
      const saved = await this._cardApi('SaveDraft', this._cardSavePayload(orderId, selected));
      this._allowCareOrderReopen = false;
      this._hadCareCardDraft = true;
      this.setData({ careCardSelections: selected });
      this._applyCareCardPreview(saved);
      if (cards.signature(saved) !== cards.signature(displayed)) {
        this.setData({ cardSalePreview: cards.displayPreview(saved, this.data.order.cares) });
        wx.showToast({ title: '试算已更新，请重新确认', icon: 'none' }); return;
      }
      this.setData({ cardSaleShow: false });
    } catch (e) {
      this.setData({ cardSaleError: String(e.message || e || '保存选卡失败，请重试') });
    }
    finally { this._careCardSubmitting = false; this.setData({ cardSaleBusy: false }); }
  },

  async _checkoutCareCards() {
    if (this.data.cardSaleBusy || this._careCardSubmitting) return;
    this._careCardSubmitting = true;
    this.setData({ cardSaleBusy: true });
    let submitting = false;
    try {
      if (this._careCardSettlement) {
        await this._openCareCardSettlement(this._careCardSettlement.orderId, this._careCardSettlement.careOrderId);
        return;
      }
      await this._waitCarePricing();
      await this.saveCareReceptOrder();
      const displayed = this.data.careCardPreview;
      const orderId = this.data.order.id;
      const saved = await this._cardApi('SaveDraft', this._cardSavePayload(orderId, this.data.careCardSelections));
      this._allowCareOrderReopen = false;
      this._applyCareCardPreview(saved);
      if (saved.canCheckout === false) throw new Error((saved.errors || []).join('；') || '请完整选择养护项目');
      if (!displayed || cards.signature(saved) !== cards.signature(displayed)) {
        this.setData({ cardSaleShow: true, cardSalePreview: cards.displayPreview(saved, this.data.order.cares) });
        wx.showToast({ title: '试算已更新，请重新确认选卡', icon: 'none' });
        // 重新打开选择器，以最新售价和权益再次确认。
        this._careCardSubmitting = false;
        this.setData({ cardSaleBusy: false });
        await this.onAddCareCard(); return;
      }
      submitting = true;
      const result = await this._cardApi('Submit', { orderId });
      await this._openCareCardSettlement(result.orderId, result.careOrderId);
    } catch (e) {
      if (submitting) {
        try {
          const draft = await this._cardApi('GetDraft', null, this.data.order.id);
          if (draft.retailOrderId) { await this._openCareCardSettlement(draft.retailOrderId, draft.careOrderId); return; }
        } catch (lookupError) { console.warn('recover card sale submission failed', lookupError); }
      }
      const message = String(e.message || e || '下单失败，请重试');
      this.setData({ careCardError: message });
      wx.showToast({ title: message, icon: 'none' });
    } finally {
      this._careCardSubmitting = false;
      if (!this._careCardPageUnloaded) this.setData({ cardSaleBusy: false });
    }
  },

  _rememberCareCardSettlement(retailOrderId, careOrderId) {
    const orderId = Number(retailOrderId);
    const careId = Number(careOrderId);
    if (!Number.isInteger(orderId) || orderId <= 0 || !Number.isInteger(careId) || careId <= 0)
      throw new Error('未获取到结算订单，请重试');
    this._careCardSettlement = { orderId, careOrderId: careId };
    this._careCardRevision = (this._careCardRevision || 0) + 1;
    this.setData({ careCardSubmitted: true, cardSaleShow: false, careCardError: '' });
  },

  _openCareCardSettlement(retailOrderId, careOrderId) {
    this._rememberCareCardSettlement(retailOrderId, careOrderId);
    const isSingleOrder = Number(retailOrderId) === Number(careOrderId);
    const url = '/pages/payment/settle/index?orderId=' + retailOrderId + '&careOrderId=' + careOrderId;
    return new Promise(resolve => {
      const success = () => {
        if (!this._careCardPageUnloaded) {
          if (isSingleOrder) {
            // 购卡并用于本次养护（单订单）未收款前保留原单号与明细，从结算页退回可直接修改重算。
            this._hadCareCardDraft = true;
            this._pendingCareSettleOrderId = Number(careOrderId);
            this._allowCareOrderReopen = false;
            this.setData({ cardSaleShow: false, careCardError: '', careCardSubmitted: false });
          } else {
            // 页面跳转确认成功后，才脱钩旧两单结构，避免跳转失败时把装备和原订单一起清空。
            this.setData({ cardSaleShow: false, careCardSelections: [], careCardPreview: null, careCardError: '',
              careCardMode: '', careCardSubmitted: false,
              order: Object.assign({}, this.data.order, { id: 0, code: null, valid: 0, recepting: 1, cares: [], retails: [] }) });
            this._hadCareCardDraft = false;
          }
        }
        this._careCardSettlement = null;
        resolve(true);
      };
      const failed = error => {
        if (this._careCardPageUnloaded) { resolve(false); return; }
        console.warn('open care card settlement failed', error);
        const message = '订单已创建，结算页打开失败，请点击去结算重试';
        this.setData({ careCardError: message });
        wx.showToast({ title: '结算页打开失败，请重试', icon: 'none' });
        resolve(false);
      };
      const open = (method, fail) => {
        try { wx[method]({ url, success, fail }); }
        catch (error) { fail(error); }
      };
      open('navigateTo', error => {
        if (this._careCardPageUnloaded) { resolve(false); return; }
        console.warn('navigate to care card settlement failed, try redirect', error);
        // 页面栈已满时用替换页面继续原订单；两种跳转都失败则保留装备，允许只重试跳转。
        open('redirectTo', failed);
      });
    });
  }
};

module.exports = { initialData, methods };
