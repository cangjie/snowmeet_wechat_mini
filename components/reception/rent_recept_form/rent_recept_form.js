// components/reception/rent_recept_form/rent_recept_form.js
// 租赁接待开单表单
// 视觉参考：Alpine Operational Minimalist stitch _4
// 数据契约：
//   - properties.rentals  父页购物车，每项保留旧版结构（rentItems/pricePresets/pick_type/...）
//   - triggerEvent('syncRent', { rentals, needUpdate })  购物车结构/字段变化时同步给父页
//   - triggerEvent('addAction', { action })              4 个快捷入口
//   - triggerEvent('checkout', { rentals })              点击去结算

const RENT_MODES = [
  { key: 'now',   name: '立即租赁' },
  { key: 'later', name: '先租后取' },
  { key: 'delay', name: '延时租赁' },
  { key: 'cross', name: '异店租赁' },
];

const PT_TO_KEY = { '立即租赁': 'now', '先租后取': 'later', '延时租赁': 'delay', '异店租赁': 'cross' };
const KEY_TO_PT = { now: '立即租赁', later: '先租后取', delay: '延时租赁', cross: '异店租赁' };
const { destinations } = require('../../../utils/cross_shop_rent.js');

const { repricePreset, modeForDateChange, catalogPriceFor, isMultiDayShop, isMultiDayPreset } = require('../../../utils/rent_date_price.js');
const rentBenefit = require('../../../utils/rent_benefit.js');
const { isUnavailable } = require('../../../utils/rent_product_availability.js');
const trialApi = require('../../../utils/trial_api.js');
const AUTO_SNOWBOARD_CODES = new Set(['108', '109', '110', '111', '112']);
const ORDINARY_SNOWBOARD_CATEGORY_ID = 69;
function isTrialBoard(item) {
  return item && Number(item.category_id) === ORDINARY_SNOWBOARD_CATEGORY_ID
    && AUTO_SNOWBOARD_CODES.has(String(item.barcode || item.code || '').trim());
}

// 开单生效时是否当场把装备发给顾客（后端 EffectRental 按 rentItem.atOnce 发放并把租赁物标记为「租赁中」）。
//   立即租赁：当场发放，从现在起计费。
//   延时租赁：也当场发放——装备当晚就交给顾客，起租日期（默认明天 00:00）才开始计费，和旧版延时租赁一致。
//   先租后取：不发放，全部装备领取后开始计租。
// 起租日期只管从哪天计费，不管装备什么时候发出去。
function atOnceForMode(mode) {
  return mode === 'now' || mode === 'delay';
}

// 租赁模式存在 pick_type（落库、保存往返不丢），装备是否当场发放按它派生，口径同 atOnceForMode / 追加租赁页。
// 不能读 rental.atOnce：租赁表没有这一列，草稿保存再读回来就丢了（2026-11-10 WT_ZL_261110_00001，见 _applyCategoryChange）。
function atOnceForPickType(pickType) {
  return pickType === '立即租赁' || pickType === '延时租赁';
}

// 套餐的租赁模式变了（点模式、或改日期自动切模式），套餐里的装备要不要跟着变：
//   没选过模式 → 跟；
//   这次在装备上手动选过（onItemModeTap 写 _modeFromPkg=false）→ 不跟；
//   其它情况（开单时带的默认值、保存往返后前端标记丢了、上次也是跟着套餐变的）：
//     装备的模式和套餐原来的模式一致，说明它一直跟着套餐 → 跟；不一致，说明是单独选的 → 不跟。
// 不能只看 _modeFromPkg：开单时装备带的是默认模式、没有这个标记，保存往返还会把它清掉，
// 以前这样判断会把它们都当成「自己选的」，套餐变了装备不变。
function itemFollowsPackage(item, pkgPickType) {
  if (!item.pick_type) return true;
  if (item._modeFromPkg === true) return true;
  if (item._modeFromPkg === false) return false;
  return item.pick_type === pkgPickType;
}

// 商品按钮优先反映实际需要的租赁物；未选模式也参与比较，避免部分未选时误显示一致。
function rentalModeDisplay(rental, items) {
  const modes = new Set((items || []).filter(it => !it.noNeed).map(it => it.pick_type || ''));
  const onlyMode = modes.size === 1 ? modes.values().next().value : '';
  return {
    key: PT_TO_KEY[onlyMode] || PT_TO_KEY[rental.pick_type] || '',
    mixed: modes.size > 1,
  };
}

// 租赁商品实际生效的租赁模式：商品自己有就用商品的；没有但应领装备的模式一致（店员在装备上选的），就按装备的——
// 商品按钮正是这样亮起来的（rentalModeDisplay）。录入校验、新增配套项的发放标记都要和按钮一致，
// 否则按钮亮着「立即租赁」，状态却报「模式未选」、结算被拦（2026-11-14 用户截图）。装备模式不一致且商品没选过则为空。
function effectivePickType(rental, items) {
  if (rental && rental.pick_type) return rental.pick_type;
  const modes = new Set(((items || (rental && rental.rentItems)) || []).filter(it => !it.noNeed).map(it => it.pick_type || ''));
  if (modes.size !== 1) return '';
  return modes.values().next().value || '';
}

// 这个租赁的租金按门市价还是预约价：价格预设（第一条）的 scene；不是「预约」的（含历史上的 会员、空值）都按门市显示
// 崇礼旗舰店没有「预约价」选项，换成「连租价」：预设的 rent_type 是「多日」就是选了连租
function priceSceneOf(r, shop) {
  const p = ((r && r.pricePresets) || [])[0];
  if (isMultiDayShop(shop)) return isMultiDayPreset(p) ? '连租' : '门市';
  return p && String(p.scene || '').trim() === '预约' ? '预约' : '门市';
}

function pkgKey(r, idx) {
  if (r.id) return 'id_' + r.id;
  if (r.timeStamp) return 'ts_' + r.timeStamp;
  return 'idx_' + idx;
}
function itemKey(item, ridx, iidx) {
  if (item.id) return 'iid_' + item.id;
  return 'ri_' + ridx + '_' + iidx;
}
function getDailyRate(rental) {
  const presets = rental.pricePresets || [];
  if (presets.length > 0 && presets[0].price != null) return Number(presets[0].price);
  return 0;
}
// 录入完整性判定：
//   - noNeed=true → 不显示 chip（label 留空）
//   - 主项（!is_associate）必须有 category_id（无码物品入口创建时为 null，需用户选分类）
//   - 否则按 noCode 决定校验 code 还是 name；并且 pick_type 必选
//   - 完整 → "已录入"；缺项 → "分类未选 / 编码未填 / 模式未选" 等
//   - 附件项（is_associate=true）走同一套校验：noCode 默认 true → 必须录名称
function evalEntry(item) {
  if (item && item.noNeed) return { ok: true, label: '' };
  if (item && !item.is_associate && !item.category_id) {
    return { ok: false, label: '分类未选' };
  }
  if (item && item.noCode && Number(item.category_id) === ORDINARY_SNOWBOARD_CATEGORY_ID
      && AUTO_SNOWBOARD_CODES.has(String(item.name || ''))) {
    return { ok: false, label: '单板编码待确认' };
  }
  if (item && item.pick_type === '异店租赁') {
    return item.pickup_shop ? { ok: true, label: '异店待领取' } : { ok: false, label: '领取门店未选' };
  }
  const missing = [];
  if (item && item.noCode) {
    if (!String((item && item.name) || '').trim()) missing.push('名称未填');
  } else {
    if (!String((item && item.code) || '').trim()) missing.push('编码未填');
  }
  if (!item || !item.pick_type) missing.push('模式未选');
  if (missing.length === 0) return { ok: true, label: '已录入' };
  return { ok: false, label: missing[0] };
}

// rental（购物车套餐项）级录入完整性判定，按优先级返回第一个缺项：
//   1. 没选租赁模式 → 「模式未选」
//   2. 没填起租日期 → 「起租时间未填」（startTime 有默认值不参与判定）
//   3. rentItems 有 N 件未录入（noNeed 不计） → 「N 件未录入」
//   4. 全齐 → 「已录入」
function evalRental(rental) {
  if (!rental || !effectivePickType(rental)) return { ok: false, label: '模式未选' };
  if (!rental.startDate && !rental.start_date) return { ok: false, label: '起租时间未填' };
  const items = rental.rentItems || [];
  const unfinished = items.filter(it => !it.noNeed && !evalEntry(it).ok).length;
  if (unfinished > 0) return { ok: false, label: `${unfinished} 件未录入` };
  return { ok: true, label: '已录入' };
}

// 估算字符串视觉宽度（汉字/全角=1，半角=0.5）。卡片标题列宽度大约能放 11~12 个汉字宽度。
function visualLen(s) {
  let n = 0;
  const str = String(s || '');
  for (let i = 0; i < str.length; i++) {
    n += (str.charCodeAt(i) < 128) ? 0.5 : 1;
  }
  return n;
}
const TITLE_MARQUEE_THRESHOLD = 11;
// rental 名称在展开态独占一行，容器宽度比 rentItem 宽 → 阈值更大
const RENTAL_TITLE_THRESHOLD = 18;

function formatDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function trialStartDate(rental, item) {
  const today = formatDate(new Date());
  const start = rental ? (splitISODateTime(rental.start_date).date || today) : today;
  return item && (item.atOnce || atOnceForPickType(item.pick_type)) && start > today ? today : start;
}

function formatTime(d) {
  const h = String(d.getHours()).padStart(2, '0');
  const m = String(d.getMinutes()).padStart(2, '0');
  return `${h}:${m}`;
}

function dateTimeForMode(mode) {
  const now = new Date();
  if (mode === 'delay') {
    const tmrw = new Date(); tmrw.setDate(tmrw.getDate() + 1);
    return { date: formatDate(tmrw), time: '00:00' };
  }
  return { date: formatDate(now), time: formatTime(now) };
}

// 后端 Rental 模型只有一个 start_date (DateTime?)；前端把日期 + 时间合并写入 start_date 持久化。
function combineDateTime(date, time) {
  const d = date || formatDate(new Date());
  const t = time || '09:00';
  return `${d}T${t}:00`;
}

// 拆 r.start_date（C# DateTime 序列化为 ISO 8601 'YYYY-MM-DDTHH:mm:ss[.fff]'，也兼容 'YYYY-MM-DD HH:mm:ss'）
function splitISODateTime(sd) {
  if (!sd) return { date: '', time: '' };
  const s = String(sd);
  const date = s.slice(0, 10);
  const time = s.length >= 16 ? s.slice(11, 16) : '';
  return { date, time };
}

// 购物车「添加时间正序」排序键：已保存项（id>0，自增=创建先后）按 id 升序；
// 未保存的新建项（id=0）按 timeStamp 升序，并整体排在已保存项之后（刚加的在最下）。
function byAddedTime(a, b) {
  const ai = a.id || 0;
  const bi = b.id || 0;
  if (ai && bi) return ai - bi;
  if (!ai && !bi) return (a.timeStamp || 0) - (b.timeStamp || 0);
  return ai ? -1 : 1;
}

// 「按品种」排序：主排序套餐(package_id 非空)在前、单品在后；次排序同组内按添加时间正序。
function byCategoryThenTime(a, b) {
  const ag = a.package_id ? 0 : 1;
  const bg = b.package_id ? 0 : 1;
  if (ag !== bg) return ag - bg;
  return byAddedTime(a, b);
}

function stripUI(arr) {
  return (arr || []).map(r => {
    const out = {};
    Object.keys(r).forEach(k => { if (k.charAt(0) !== '_') out[k] = r[k]; });
    if (Array.isArray(out.rentItems)) {
      out.rentItems = out.rentItems.map(it => {
        const o = {};
        Object.keys(it).forEach(k => { if (k.charAt(0) !== '_') o[k] = it[k]; });
        return o;
      });
    }
    return out;
  });
}

Component({
  options: { addGlobalClass: true, multipleSlots: false },

  properties: {
    shop: { type: String, value: '' },
    orderId: { type: Number, value: 0, observer() { if (this._scheduleBenefitQuote) this._scheduleBenefitQuote(); } },
    // 会员变了，已选的学员卡不属于新会员，全部清掉（服务端保存时也会校验）
    memberId: { type: Number, value: 0, observer(n, o) { if (o && n !== o && this._clearCoachCards) this._clearCoachCards(); if (this._scheduleBenefitQuote) this._scheduleBenefitQuote(); } },
    rentals: {
      type: Array,
      value: [],
      observer(newVal) { this._refreshRentals(newVal || []); },
    },
  },

  data: {
    sort: 'time',
    coachPopup: { show: false, ridx: -1, selectedCoachCardId: null, rentalAmount: 0 },
    rentModes: RENT_MODES,
    displayRentals: [],
    benefitQuote: null,
    expandedPkg: {},
    expandedItem: {},
    summary: {
      depositLabel: '0',
      depositReduce: 0,
      depositReduceLabel: '0',
      rentLabel: '0.00',
      count: 0,
      canCheckout: false,
    },
    calendarShow: false,
    calendarRidx: -1,
    calendarDefault: Date.now(),
    calendarMin: Date.now(),
    calendarMax: Date.now() + 365 * 24 * 60 * 60 * 1000,
    searchShow: false,
    searchRidx: -1,
    searchIidx: -1,
    searchCategoryId: null,
    searchCategoryName: '',
    // 区分 modal 触发来源：true=底部"搜索单品"入口（全库搜，选中后新增 rental）
    //                      false=rentItem 编码区点击（按品类搜，选中后填充已存在槽位）
    searchAddNew: false,

    // 分类选择 modal（用于无码物品 rentItem 选分类，及修改主项分类时联动重建附件）
    categoryShow: false,
    categoryRidx: -1,
    categoryIidx: -1,
    categoryItems: [],            // van-tree-select 数据：[{ text, id, children: [{text,id}] }]
    categoryRaw: [],              // 与 categoryItems 同序的完整分类对象，confirm 时按 activeId 取
    categoryMainActiveIndex: 0,
    categoryActiveId: null,

    // 金额输入 modal（押金 / 租金/日）。原本用 wx.showModal({editable:true})，
    // 但 wx.showModal 的输入框只能用系统默认键盘，没法切到带小数点的数字键盘。
    // 改成自建 van-popup + <input type="digit">，键盘原生支持小数点。
    amountModal: {
      show: false,
      title: '',
      placeholder: '',
      value: '',
      ridx: -1,
      field: '', // 'deposit' | 'rate'
    },
  },

  lifetimes: {
    attached() {
      this._refreshRentals(this.properties.rentals || []);
      this._trialTimer = setInterval(() => {
        if (this._trialCheckKey && this._trialCheckKey !== '[]') {
          this._trialCheckKey = null;
          this._refreshSummary();
        }
      }, 10000);
    },
    detached() {
      if (this._benefitTimer) clearTimeout(this._benefitTimer);
      if (this._trialTimer) clearInterval(this._trialTimer);
      this._trialCheckKey = null;
      this._trialCheckSeq = (this._trialCheckSeq || 0) + 1;
      this._benefitSeq = (this._benefitSeq || 0) + 1;
      Object.keys(this._snowboardLookups || {}).forEach(id => this._cancelSnowboardLookup(id));
    },
  },

  methods: {
    /* ---------- 数据增强：原始 rentals → 渲染用 rentals ---------- */
    _refreshRentals(raw) {
      // 购物车排序：按时间=添加时间正序（先添加在上）；按品种=套餐在前/单品在后，组内再按添加时间。
      // 覆盖找回中断单时 GetReceptingOrder 返回的顺序，保证稳定。新建未保存项排在（同组）最下。
      const sorter = this.data.sort === 'category' ? byCategoryThenTime : byAddedTime;
      raw = (raw || []).slice().sort(sorter);
      const expandedPkg = { ...(this.data.expandedPkg || {}) };
      const expandedItem = { ...(this.data.expandedItem || {}) };
      const today = formatDate(new Date());
      const tmrwDate = new Date(); tmrwDate.setDate(tmrwDate.getDate() + 1);
      const tmrw = formatDate(tmrwDate);
      const previousRentals = this.data.displayRentals || [];

      const augmented = raw.map((r, idx) => {
        const key = pkgKey(r, idx);
        const previous = previousRentals.find(old =>
          (r.id && old.id === r.id) || (r.rentClientKey && old.rentClientKey === r.rentClientKey));
        if (expandedPkg[key] === undefined) expandedPkg[key] = (idx === 0);

        const dailyRate = getDailyRate(r);
        const realGuaranty = Number(r.realGuaranty != null ? r.realGuaranty : (r.guaranty || 0));
        const guarantyDiscount = Number(r.guaranty_discount || 0);
        // 押金显示 = realGuaranty - guaranty_discount（实际收取的押金 = 押金 - 已减免）
        const netDeposit = realGuaranty > 0
          ? Math.round((realGuaranty - guarantyDiscount) * 100) / 100
          : 0;

        const items = (r.rentItems || []).map((it, iidx) => {
          const ikey = itemKey(it, idx, iidx);
          const previousItem = previous && (previous.rentItems || []).find(old =>
            (it.id && old.id === it.id) || (it.rentItemClientKey && old.rentItemClientKey === it.rentItemClientKey));
          const pendingLookup = previousItem && (this._snowboardLookups || {})[previousItem._snowboardLookupId];
          const preserveLookup = pendingLookup && previousItem.name === pendingLookup.value
            && previousItem.category_id === it.category_id && it.noCode && !it.noNeed;
          const displayItem = preserveLookup ? { ...it, name: previousItem.name } : it;
          // 待选分类的主项（无码物品入口创建时）默认展开，让用户立刻看到分类入口
          const needsCategory = !displayItem.is_associate && !displayItem.category_id && !displayItem.noNeed;
          if (expandedItem[ikey] === undefined) expandedItem[ikey] = needsCategory;
          const catName = displayItem.class_name || displayItem.categoryName || (displayItem.category && displayItem.category.name) || '';
          const title = catName || displayItem.name || (needsCategory ? '待选分类' : '待录入');
          const entry = evalEntry(displayItem);
          return {
            ...displayItem,
            _snowboardLookupId: preserveLookup ? previousItem._snowboardLookupId : null,
            _key: ikey,
            _expanded: expandedItem[ikey],
            _title: title,
            _marquee: visualLen(title) > TITLE_MARQUEE_THRESHOLD,
            _entered: entry.ok,
            _statusLabel: entry.label,
            _modeKey: PT_TO_KEY[it.pick_type] || '',
          };
        });

        const modeDisplay = rentalModeDisplay(r, items);

        const rentalEntry = evalRental({ ...r, rentItems: items });
        const displayName = r.name || (r.category && r.category.name) || '';
        const sd = splitISODateTime(r.start_date);
        const startDate = sd.date || r.startDate || '';
        const startTime = sd.time || r.startTime || '';

        return {
          ...r,
          _key: key,
          _expanded: expandedPkg[key],
          _displayName: displayName,
          _displayMarquee: visualLen(displayName) > RENTAL_TITLE_THRESHOLD,
          _kindLabel: r.package_id ? '套装' : '单品',
          _depositLabel: netDeposit,
          _dailyRate: dailyRate,
          _depositInput: realGuaranty > 0 ? String(netDeposit) : '',
          _dailyRateInput: dailyRate ? dailyRate.toFixed(2) : '',
          _startDate: startDate,
          _startTime: startTime || '09:00',
          _dateIsToday: !!startDate && startDate === today,
          _dateIsTomorrow: !!startDate && startDate === tmrw,
          _modeKey: modeDisplay.key,
          _modeMixed: modeDisplay.mixed,
          _rentalEntered: rentalEntry.ok,
          _rentalStatusLabel: rentalEntry.label,
          // 租金按门市价还是预约价（价格预设的 scene）；预约价单选项要这个商品有预约价才可点（价目缓存里查）
          _priceScene: priceSceneOf(r, this.properties.shop),
          _reserveAvailable: this._reserveAvailableFromCache(r),
          rentItems: items,
        };
      });

      this.setData({ displayRentals: augmented, expandedPkg, expandedItem }, () => {
        this._refreshSummary();
        this._ensureReserveLists();
        this._scheduleBenefitQuote();
      });
    },

    _scheduleBenefitQuote() {
      if (this._benefitTimer) clearTimeout(this._benefitTimer);
      const seq = this._benefitSeq = (this._benefitSeq || 0) + 1;
      const orderId = Number(this.properties.orderId) || 0;
      if (!orderId || !this.properties.memberId) { this.setData({ benefitQuote: null }); return; }
      this._benefitTimer = setTimeout(() => {
        const benefitData = require('../../../utils/data.js');
        benefitData.getRentalBenefitQuotePromise(orderId, getApp().globalData.sessionKey, true).then((result) => {
          if (seq !== this._benefitSeq) return;
          const q = result && result.quote;
          const raw = result && result.units ? result.units.reduce((sum, u) => sum + Number(u.gross || 0), 0) : 0;
          this.setData({ benefitQuote: q ? { payable: Number(q.payable || 0).toFixed(2),
            saved: Math.max(0, raw - Number(q.payable || 0)).toFixed(2), label: rentBenefit.describe(result) } : null });
        }).catch(() => { if (seq === this._benefitSeq) this.setData({ benefitQuote: null }); });
      }, 300);
    },

    /* ---------- 门市价 / 预约价 ----------
       2026-11-15 用户要求：租金下面加单选「门市价 / 预约价」；租金预设（pricePresets[].scene）记下选的是哪种，
       后端据此生成每天的日租金记录并记 scene。价目表里没有这个商品的预约价时，「预约价」保持灰色不可选。 */

    // 租赁商品的价目所有者：套餐按套餐价目，单品按分类价目
    _priceOwner(r) {
      if (r && r.package_id) return { type: '套餐', id: r.package_id };
      if (r && r.category_id) return { type: '分类', id: r.category_id };
      return null;
    },
    _sceneCacheKey(r, scene) {
      const owner = this._priceOwner(r);
      if (!owner) return '';
      const shop = ((this.properties && this.properties.shop) || '').trim();
      return [shop, scene, owner.type, owner.id].join('|');
    },
    // 「预约价」（崇礼旗舰店是「连租价」）能不能选
    _reserveAvailableFromCache(r) {
      const shop = (this.properties && this.properties.shop) || '';
      if (isMultiDayShop(shop)) {
        const shopKey = this._sceneCacheKey(r, '门市');
        const prices = r.priceList && r.priceList.length ? r.priceList : (this._sceneLists || {})[shopKey];
        const date = splitISODateTime(r.start_date).date || r._startDate || formatDate(new Date());
        return !!catalogPriceFor(prices, date, new Date(), shop, '连租');
      }
      const key = this._sceneCacheKey(r, '预约');
      const list = key && this._sceneLists ? this._sceneLists[key] : null;
      return !!(list && list.length);
    },
    // 取某个场景的价目表（带缓存；查到才缓存，失败返回空表、下次再试）。门市价优先用租赁自带的 priceList。
    async _scenePriceList(r, scene) {
      if (scene === '连租') scene = '门市';   // 连租价是门市价目里的「多日」价
      const owner = this._priceOwner(r);
      if (!owner) return [];
      if (scene === '门市' && r.priceList && r.priceList.length) return r.priceList;
      const key = this._sceneCacheKey(r, scene);
      this._sceneLists = this._sceneLists || {};
      if (this._sceneLists[key]) return this._sceneLists[key];
      try {
        const dataLib = require('../../../utils/data.js');
        const shopObj = await dataLib.getShopByNamePromise(((this.properties && this.properties.shop) || ''));
        if (!shopObj || !shopObj.id) return [];
        const list = (await dataLib.getRentPriceListPromise(shopObj.id, owner.type, owner.id, scene, true)) || [];
        this._sceneLists[key] = list;
        return list;
      } catch (err) {
        return [];
      }
    },
    // 购物车里每个商品都把预约价目查一遍（缓存里有的不再查），查完刷新「预约价」是否可点
    async _ensureReserveLists() {
      const rentals = this.data.displayRentals || [];
      const multiDay = isMultiDayShop(this.properties && this.properties.shop);
      const scene = multiDay ? '门市' : '预约';
      const pending = rentals.filter(r => {
        if (multiDay && r.priceList && r.priceList.length) return false;
        const key = this._sceneCacheKey(r, scene);
        return key && !(this._sceneLists && this._sceneLists[key]);
      });
      if (!pending.length) return;
      await Promise.all(pending.map(r => this._scenePriceList(r, scene)));
      const patch = {};
      (this.data.displayRentals || []).forEach((r, i) => {
        const available = this._reserveAvailableFromCache(r);
        if (!!r._reserveAvailable !== available) patch[`displayRentals[${i}]._reserveAvailable`] = available;
      });
      if (Object.keys(patch).length) this.setData(patch);
    },
    onPkgSceneTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const alt = isMultiDayShop(this.properties && this.properties.shop) ? '连租' : '预约';
      const scene = e.currentTarget.dataset.scene === alt ? alt : '门市';
      const r = this.data.displayRentals[ridx];
      if (!r) return;
      if (scene === (r._priceScene || '门市')) return;
      if (scene === alt && !r._reserveAvailable) return;   // 没有预约价（连租价）：单选项是灰的，点了没反应
      this._applyPkgScene(ridx, scene);
    },
    // 切换价目场景：租金/日换成该场景当天的价目价（店员手改过的租金不动，只记下场景）
    async _applyPkgScene(ridx, scene) {
      const r = this.data.displayRentals[ridx];
      if (!r) return;
      const key = pkgKey(r, ridx);
      const list = await this._scenePriceList(r, scene);
      const shop = ((this.properties && this.properties.shop) || '').trim();
      const cur = this.data.displayRentals[ridx];
      if (!cur || pkgKey(cur, ridx) !== key || (cur._priceScene || '门市') === scene) return;
      const dateStr = splitISODateTime(cur.start_date).date || cur._startDate || formatDate(new Date());
      const presets = (cur.pricePresets || []).slice();
      const preset0 = presets[0] || null;
      const manual = !!(preset0 && preset0.manual);
      if (!manual && !catalogPriceFor(list, dateStr, new Date(), shop, scene)) {
        wx.showToast({ title: `这一天没有${scene}价`, icon: 'none' });
        return;
      }
      // 崇礼旗舰店：预设的 scene 都是门市，选没选连租记在 rent_type（多日 / 日场）
      const picked = isMultiDayShop(shop)
        ? { scene: '门市', rent_type: scene === '连租' ? '多日' : '日场' } : { scene };
      const next = manual
        ? Object.assign({}, preset0, picked)
        : Object.assign({}, repricePreset(preset0, list, dateStr, new Date(), shop, scene), picked);
      if (presets.length) presets[0] = next; else presets.push(next);
      const rate = Number(next.price) || 0;
      this.setData({
        [`displayRentals[${ridx}].pricePresets`]: presets,
        [`displayRentals[${ridx}]._dailyRate`]: rate,
        [`displayRentals[${ridx}]._dailyRateInput`]: rate ? rate.toFixed(2) : '',
        [`displayRentals[${ridx}]._priceScene`]: scene,
      });
      this._refreshSummary();
      this._emitSync(false);
    },

    _refreshSummary() {
      let deposit = 0, rent = 0, depositReduce = 0, rentReduce = 0, hasEntertain = false;
      const list = this.data.displayRentals || [];
      list.forEach(r => {
        deposit += Number(r._depositLabel) || 0;
        const dailyRate = Number(r._dailyRate) || 0;
        rent += dailyRate;
        if (r.entertain) {
          hasEntertain = true;
          rentReduce += dailyRate;
        }
        depositReduce += Number(r.guaranty_discount) || 0;
      });
      deposit = Math.round(deposit * 100) / 100;
      depositReduce = Math.round(depositReduce * 100) / 100;
      rent = Math.round(rent * 100) / 100;
      rentReduce = Math.round(rentReduce * 100) / 100;
      const count = list.length;
      const trials = [];
      list.forEach(r => (r.rentItems || []).forEach(item => {
        if (!item.noNeed && item.rent_product_id && isTrialBoard(item)) trials.push({
          productId: item.rent_product_id,
          date: trialStartDate(r, item)
        });
      }));
      const key = JSON.stringify(trials);
      if (key !== this._trialCheckKey) {
        this._trialCheckKey = key;
        const seq = this._trialCheckSeq = (this._trialCheckSeq || 0) + 1;
        this._trialBlocked = trials.length > 0;
        this._trialMessage = trials.length ? '正在检查试滑预约…' : '';
        if (trials.length) Promise.all(trials.map(t => trialApi.request('RentalAvailability', t))).then(results => {
          if (this._trialCheckKey !== key || this._trialCheckSeq !== seq) return;
          this._trialBlocked = results.some(r => !r.available);
          this._trialMessage = this._trialBlocked ? '该租赁物暂不可用，请更换租赁物' : '';
          this._refreshSummary();
        }).catch(() => {
          if (this._trialCheckKey !== key || this._trialCheckSeq !== seq) return;
          this._trialBlocked = true;
          this._trialMessage = '查询试滑预约失败，请重新选择租赁物';
          this._refreshSummary();
        });
      }
      const canCheckout = count > 0 && list.every(r => evalRental(r).ok) && !this._trialBlocked;
      this.setData({
        trialMessage: this._trialMessage || '',
        summary: {
          depositLabel: deposit.toLocaleString('en-US'),
          depositReduce: depositReduce,
          depositReduceLabel: depositReduce.toLocaleString('en-US'),
          rentLabel: rent.toFixed(2),
          rentReduce: rentReduce,
          rentReduceLabel: rentReduce.toFixed(2),
          rentPayableLabel: Math.max(0, rent - rentReduce).toFixed(2),
          hasEntertain,
          count,
          canCheckout,
        },
      });
    },

    /* ---------- 学员卡（某某教练的学员卡） ----------
       租赁开单页原来没有「优惠券/卡」一行。新增同样的一行，弹层里只列该会员的学员卡；选中后写 rental.coach_card_id，
       服务端在租赁生效 / 每日续租时按卡内租赁折扣率强制优惠（店员手改过价的不叠加）。
       租金在归还结算时才收，所以这里不预填 preset.discount，只提示预计优惠。 */
    onPkgCoachCardTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const pkg = this.data.displayRentals[ridx];
      if (!pkg) return;
      if (!this.properties.memberId) { wx.showToast({ title: '散客无可用学员卡', icon: 'none' }); return; }
      this.setData({ coachPopup: { show: true, ridx, selectedCoachCardId: pkg.coach_card_id || null, rentalAmount: Number(pkg._dailyRate) || 0 } });
    },
    onCoachSelectorEvent(e) {
      const ridx = this.data.coachPopup.ridx;
      if (e.detail.action !== 'confirm') { this.setData({ 'coachPopup.show': false }); return; }
      const card = e.detail.selectedCoachCard || null;
      const patch = { 'coachPopup.show': false };
      patch[`displayRentals[${ridx}].coach_card_id`] = card ? card.cardId : null;
      patch[`displayRentals[${ridx}].benefit_mode`] = card ? 'manual' : 'none';
      patch[`displayRentals[${ridx}]._coachCardName`] = card ? (card.coachName || '') : '';
      patch[`displayRentals[${ridx}]._coachCardLabel`] = card ? (card.cardName || '') : '';
      patch[`displayRentals[${ridx}]._coachHint`] = card
        ? (card.estimatedDiscount > 0 ? card.benefitText + '，日租金预计优惠 ¥' + card.estimatedDiscount + ' / 天' : card.benefitText)
        : '';
      this.setData(patch);
      this._emitSync(true);
    },
    onPkgAutoBenefitTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const patch = {};
      patch[`displayRentals[${ridx}].coach_card_id`] = null;
      patch[`displayRentals[${ridx}].benefit_mode`] = 'auto';
      patch[`displayRentals[${ridx}]._coachCardName`] = '';
      patch[`displayRentals[${ridx}]._coachCardLabel`] = '';
      patch[`displayRentals[${ridx}]._coachHint`] = '';
      this.setData(patch);
      this._emitSync(true);
    },
    _clearCoachCards() {
      const patch = {};
      let any = false;
      (this.data.displayRentals || []).forEach((r, i) => {
        if (!r.coach_card_id && !r.benefit_mode) return;
        any = true;
        patch[`displayRentals[${i}].coach_card_id`] = null;
        patch[`displayRentals[${i}].benefit_mode`] = 'auto';
        patch[`displayRentals[${i}]._coachCardName`] = '';
        patch[`displayRentals[${i}]._coachHint`] = '';
      });
      if (any) { this.setData(patch); this._emitSync(true); }
    },

    _emitSync(needUpdate) {
      this.triggerEvent('syncRent', { rentals: stripUI(this.data.displayRentals), needUpdate: !!needUpdate });
    },

    _updateRentalChip(ridx) {
      const r = this.data.displayRentals[ridx];
      if (!r) return;
      const entry = evalRental(r);
      const modeDisplay = rentalModeDisplay(r, r.rentItems);
      this.setData({
        [`displayRentals[${ridx}]._modeKey`]: modeDisplay.key,
        [`displayRentals[${ridx}]._modeMixed`]: modeDisplay.mixed,
        [`displayRentals[${ridx}]._rentalEntered`]: entry.ok,
        [`displayRentals[${ridx}]._rentalStatusLabel`]: entry.label,
      });
      this._refreshSummary();
    },

    /* ---------- 排序 ---------- */
    onSortChange(e) {
      const sort = e.currentTarget.dataset.value;
      if (sort === this.data.sort) return;
      // 先落 sort（setData 同步更新 this.data），再用当前购物车数据按新规则重排显示。
      // 仅本地重排，不 _emitSync，避免无意义的后端保存往返。
      this.setData({ sort });
      this._refreshRentals(stripUI(this.data.displayRentals));
      this.triggerEvent('sortChange', { sort });
    },

    /* ---------- 折叠 / 展开 ---------- */
    onTogglePkg(e) {
      const key = e.currentTarget.dataset.key;
      const idx = Number(e.currentTarget.dataset.idx);
      const next = !this.data.expandedPkg[key];
      this.setData({
        [`expandedPkg.${key}`]: next,
        [`displayRentals[${idx}]._expanded`]: next,
      });
    },
    onToggleItem(e) {
      const key = e.currentTarget.dataset.key;
      const ridx = Number(e.currentTarget.dataset.ridx);
      const iidx = Number(e.currentTarget.dataset.iidx);
      const next = !this.data.expandedItem[key];
      this.setData({
        [`expandedItem.${key}`]: next,
        [`displayRentals[${ridx}].rentItems[${iidx}]._expanded`]: next,
      });
    },

    /* ---------- 套餐字段 ---------- */
    onPkgModeTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const mode = e.currentTarget.dataset.mode;
      if (mode === 'cross') {
        const shops = destinations(this.data.shop);
        if (!shops.length) { wx.showToast({ title: '当前门店不支持异店租赁', icon: 'none' }); return; }
        wx.showActionSheet({ itemList: shops, success: res => this._applyPkgMode(ridx, mode, null, shops[res.tapIndex]) });
        return;
      }
      this._applyPkgMode(ridx, mode);
    },
    // 套餐选定租赁模式：改套餐和跟随的装备的模式、发放标记，同时按模式定起租日期和时间。
    // dateOverride 是店员自己选的起租日期（改日期时自动切模式用），模式只决定钟点，不再改日期。
    _applyPkgMode(ridx, mode, dateOverride, pickupShop) {
      const pickType = KEY_TO_PT[mode];
      const modeDateTime = dateTimeForMode(mode);
      const date = dateOverride || modeDateTime.date;
      const time = modeDateTime.time;
      const today = formatDate(new Date());
      const tmrwDate = new Date(); tmrwDate.setDate(tmrwDate.getDate() + 1);
      const tmrw = formatDate(tmrwDate);
      const oldPkgPickType = this.data.displayRentals[ridx].pick_type;
      const items = (this.data.displayRentals[ridx].rentItems || []).map(it => {
        if (it.noNeed) return it;
        // 跟随规则见 itemFollowsPackage；单独选过模式的装备保持不动。
        if (mode !== 'cross' && !itemFollowsPackage(it, oldPkgPickType)) return it;
        const next = { ...it, pick_type: pickType, pickup_shop: mode === 'cross' ? pickupShop : null, atOnce: atOnceForMode(mode), _modeKey: mode, _modeFromPkg: true };
        if (!it.noCode && (it.pickup_shop || null) !== (next.pickup_shop || null)) {
          next.code = ''; next.name = ''; next.rent_product_id = null;
        }
        const entry = evalEntry(next);
        next._entered = entry.ok;
        next._statusLabel = entry.label;
        return next;
      });
      this.setData({
        [`displayRentals[${ridx}].pick_type`]: pickType,
        // 套餐级 atOnce 跟着模式走：之后换品类重建的附件按它取值（见 _applyCategoryChange）
        [`displayRentals[${ridx}].atOnce`]: atOnceForMode(mode),
        [`displayRentals[${ridx}]._modeKey`]: mode,
        [`displayRentals[${ridx}].rentItems`]: items,
        [`displayRentals[${ridx}].start_date`]: combineDateTime(date, time),
        [`displayRentals[${ridx}]._startDate`]: date,
        [`displayRentals[${ridx}]._dateIsToday`]: date === today,
        [`displayRentals[${ridx}]._dateIsTomorrow`]: date === tmrw,
        [`displayRentals[${ridx}]._startTime`]: time,
      });
      this._updateRentalChip(ridx);
      this._emitSync(false);
      this._repriceForDate(ridx, date);
    },
    onPkgModeMixedTap() {
      wx.showToast({ title: '套餐内装备模式不一致', icon: 'none' });
    },
    // 押金：点击 → 输入 modal（带小数点数字键盘） → 确认 modal → 应用
    onPkgDepositTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const current = this.data.displayRentals[ridx]._depositInput || '';
      this.setData({
        amountModal: {
          show: true,
          title: '修改押金',
          // 当前金额放 placeholder 作参照，输入框留空：点开即可直接输新值，不用先手删旧值
          placeholder: current ? ('原 ¥' + current) : '请输入押金金额',
          value: '',
          ridx,
          field: 'deposit',
        },
      });
    },
    _applyPkgDeposit(ridx, v, noGuaranty) {
      // 同时更新 guaranty 与 realGuaranty：服务端往返不一定保留 realGuaranty，
      // 而 _refreshRentals 会在 realGuaranty 缺失时回退到 guaranty，
      // 若不同步更新 guaranty，UI 会被刷回旧值。
      // modal 编辑是绝对覆盖，把 guaranty_discount 清零；外部减免（如会员/券）需走各自的路径。
      // noGuaranty = rental.noGuaranty（免押金标志，后端 PlaceRentOrder 据此不生成押金记录）：
      //   显式传入就照写；没传时，店员手输了正数押金说明要收，顺手清掉标志，避免「标志位 + 有金额」互相矛盾。
      const patch = {
        [`displayRentals[${ridx}].guaranty`]: v,
        [`displayRentals[${ridx}].realGuaranty`]: v,
        [`displayRentals[${ridx}].guaranty_discount`]: 0,
        [`displayRentals[${ridx}]._depositLabel`]: v,
        [`displayRentals[${ridx}]._depositInput`]: String(v),
      };
      if (noGuaranty !== undefined) {
        patch[`displayRentals[${ridx}].noGuaranty`] = !!noGuaranty;
      } else if (v > 0 && (this.data.displayRentals[ridx] || {}).noGuaranty) {
        patch[`displayRentals[${ridx}].noGuaranty`] = false;
      }
      this.setData(patch);
      this._refreshSummary();
      this._emitSync(false);
    },
    // 免押金：勾选 → 押金归零并设 noGuaranty；取消 → 清标志，押金恢复成该商品/套餐的标准押金。
    onPkgFreeDepositToggle(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const checked = e.detail.value.length > 0;
      if (checked) {
        this._applyPkgDeposit(ridx, 0, true);
      } else {
        this._restoreStandardDeposit(ridx);
      }
    },
    // 标准押金不留在库里（勾选免押金时 guaranty 已写成 0），取消时按套餐 / 分类重新取：
    // 套餐取 getPackagePromise().deposit，单品取 getRentCategoryPromise().deposit。店员之前手改过的押金不会找回。
    // 取不到就保持 0 并提示手填，不拦着取消。异步期间用 loading 遮罩挡住操作，返回后核对这一项还在原位。
    async _restoreStandardDeposit(ridx) {
      const r = this.data.displayRentals[ridx];
      if (!r) return;
      const key = pkgKey(r, ridx);
      this.setData({ [`displayRentals[${ridx}].noGuaranty`]: false });
      wx.showLoading({ title: '加载中...', mask: true });
      let standard = null;
      try {
        const dataLib = require('../../../utils/data.js');
        const full = r.package_id
          ? await dataLib.getPackagePromise(r.package_id)
          : (r.category_id ? await dataLib.getRentCategoryPromise(r.category_id) : null);
        if (full && full.deposit != null) standard = Number(full.deposit) || 0;
      } catch (err) {
        console.warn('取标准押金失败', err);
      }
      wx.hideLoading();
      const cur = this.data.displayRentals[ridx];
      if (!cur || pkgKey(cur, ridx) !== key) return;
      if (standard === null) {
        wx.showToast({ title: '没取到标准押金，请点「押金」手动填写', icon: 'none' });
        this._refreshSummary();
        this._emitSync(false);
        return;
      }
      this._applyPkgDeposit(ridx, standard, false);
    },

    // 租金/日：点击 → 输入 modal（带小数点数字键盘） → 确认 modal → 应用
    onPkgRateTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const current = this.data.displayRentals[ridx]._dailyRateInput || '';
      this.setData({
        amountModal: {
          show: true,
          title: '修改租金/日',
          // 当前金额放 placeholder 作参照，输入框留空：点开即可直接输新值，不用先手删旧值
          placeholder: current ? ('原 ¥' + current) : '请输入每日租金',
          value: '',
          ridx,
          field: 'rate',
        },
      });
    },

    // ---------- 金额输入 modal（替代 wx.showModal({editable:true}) 以支持小数点数字键盘） ----------
    onAmountModalInput(e) {
      this.setData({ 'amountModal.value': e.detail.value });
    },
    onAmountModalCancel() {
      this.setData({ 'amountModal.show': false });
    },
    onAmountModalConfirm() {
      const m = this.data.amountModal;
      const raw = (m.value == null ? '' : String(m.value)).trim();
      // 输入框留空 = 不修改，直接关闭（点开看一眼又不改时不报错，金额保持原值）
      if (raw === '') {
        this.setData({ 'amountModal.show': false });
        return;
      }
      const v = parseFloat(raw);
      if (Number.isNaN(v) || v < 0) {
        wx.showToast({ title: '请输入有效金额', icon: 'none' });
        return;
      }
      const ridx = m.ridx;
      const field = m.field;
      const label = field === 'deposit' ? '押金' : '租金/日';
      const that = this;
      this.setData({ 'amountModal.show': false });
      wx.showModal({
        title: '确认修改',
        content: `${label} 将修改为 ¥${v.toFixed(2)}，是否确认？`,
        success(c) {
          if (!c.confirm) return;
          if (field === 'deposit') that._applyPkgDeposit(ridx, v);
          else that._applyPkgRate(ridx, v);
        },
      });
    },
    _applyPkgRate(ridx, v) {
      const r = this.data.displayRentals[ridx] || {};
      const presets = (r.pricePresets || []).slice();
      if (presets.length > 0) {
        presets[0] = { ...presets[0], price: v, manual: true };
      } else {
        // 该 rental 在库里没有任何 pricePreset（如雪杖等类目在本店没配置租金价格，
        // createRentalDetail 因 priceList 空而没生成 preset）。此时若不新建，改租金只会
        // 短暂更新 _dailyRate 显示，pricePresets 仍为空 → round-trip 后 getDailyRate 读回 0，
        // 表现为「租金改不了」。这里手动补一条 preset，让修改真正写入并落库。
        const sd = splitISODateTime(r.start_date);
        const startDateStr = sd.date || formatDate(new Date());
        const parts = startDateStr.split('-');
        const dow = new Date(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])).getDay();
        presets.push({
          id: 0,
          rental_id: r.id || 0,
          rent_type: '日场',
          day_type: (dow === 0 || dow === 6) ? '周末' : '平日',
          scene: r._priceScene === '预约' ? '预约' : '门市',
          price: v,
          discount: 0,
          rent_date: startDateStr,
          manual: true,
        });
      }
      this.setData({
        [`displayRentals[${ridx}].pricePresets`]: presets,
        [`displayRentals[${ridx}]._dailyRate`]: v,
        [`displayRentals[${ridx}]._dailyRateInput`]: v.toFixed(2),
      });
      this._refreshSummary();
      this._emitSync(false);
    },

    // 招待：勾选后后端按 entertain 免租；本地保留日租原价供界面显示减免和实付。
    // 押金不再悄悄归零：还没免押金时弹窗问「是否同时免押金」，选「免押金」等同勾选免押金，选「收押金」押金照收。
    // 取消招待：免押金如果勾着，同时取消，押金恢复成标准押金（2026-11-13 用户要求）。
    onPkgEntertainToggle(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const checked = e.detail.value.length > 0;
      this.setData({ [`displayRentals[${ridx}].entertain`]: checked });
      if (!checked && (this.data.displayRentals[ridx] || {}).noGuaranty) {
        this._restoreStandardDeposit(ridx); // 清标志、取标准押金，完成后自己会刷新汇总并同步（带上 entertain=false）
        return;
      }
      if (checked && !(this.data.displayRentals[ridx] || {}).noGuaranty) {
        wx.showModal({
          title: '招待',
          content: '是否同时免押金？',
          confirmText: '免押金',
          cancelText: '收押金',
          success: (res) => {
            if (res.confirm) {
              this._applyPkgDeposit(ridx, 0, true);
            } else {
              this._refreshSummary();
              this._emitSync(false);
            }
          },
        });
      } else {
        this._refreshSummary();
        this._emitSync(false);
      }
    },

    _setPkgDate(ridx, date) {
      const today = formatDate(new Date());
      const tmrwDate = new Date(); tmrwDate.setDate(tmrwDate.getDate() + 1);
      const tmrw = formatDate(tmrwDate);
      const r = this.data.displayRentals[ridx] || {};
      // 改起租日期：晚于今天 → 自动切成延时租赁、起租钟点 00:00；改回今天且原来是延时租赁 → 回立即租赁、钟点是现在
      const autoMode = r.pick_type === '异店租赁' ? null : modeForDateChange(date, r.pick_type, today);
      if (autoMode) {
        this._applyPkgMode(ridx, autoMode, date);
        return;
      }
      // 没有自动切模式的情况（异店租赁、立即租赁/先租后取改到别的日期…）：只要起租日期真的变了，起租时间就设成当天 00:00，
      // 不管是延时租赁还是异店租赁（2026-11-15 用户要求；自动切成延时租赁的分支上面已经是 00:00）。
      // 日期没变（比如点「今」时本来就是今天）不动原来的钟点；店员之后仍可以在时间选择器里改。
      const split = splitISODateTime(r.start_date);
      const oldDate = split.date || r._startDate || '';
      const startTime = date !== oldDate ? '00:00' : (split.time || r._startTime || '09:00');
      this.setData({
        [`displayRentals[${ridx}].start_date`]: combineDateTime(date, startTime),
        [`displayRentals[${ridx}]._startTime`]: startTime,
        [`displayRentals[${ridx}]._startDate`]: date,
        [`displayRentals[${ridx}]._dateIsToday`]: date === today,
        [`displayRentals[${ridx}]._dateIsTomorrow`]: date === tmrw,
      });
      this._updateRentalChip(ridx);
      this._emitSync(false);
      this._repriceForDate(ridx, date);
    },

    // 起租日期变了：租金/日按新日期重新取价（规则见 utils/rent_date_price.js：店员手改过的价不动，只挪日期）。
    // 价目表优先用 rental.priceList；保存往返后后端会把它清空，这时按套餐/分类现取一次。
    // 取价目表是异步的：期间又改了起租日期（后发的请求会写自己的日期）、或套餐已不在这个位置，这次结果作废。
    async _repriceForDate(ridx, dateStr) {
      const r = this.data.displayRentals[ridx];
      if (!r || !dateStr) return;
      const key = pkgKey(r, ridx);
      let priceList = r.priceList || [];
      const owner = r.package_id ? { type: '套餐', id: r.package_id }
        : (r.category_id ? { type: '分类', id: r.category_id } : null);
      const preset0 = (r.pricePresets || [])[0] || null;
      const isServiceCenter = ((this.properties && this.properties.shop) || '').trim() === '万龙服务中心';
      const shop = ((this.properties && this.properties.shop) || '').trim();
      // 租金按预约价的租赁，换日期后按预约价目重算；那天没有预约价就退回门市价（提示一下），不能留着门市价却标预约价
      // 崇礼旗舰店的连租价同理：按新日期的多日价重算，没有就退回门市价
      let scene = r._priceScene === '预约' || r._priceScene === '连租' ? r._priceScene : '门市';
      let fellBack = false;
      if (scene !== '门市') {
        priceList = await this._scenePriceList(r, scene);
        if (!(preset0 && preset0.manual) && !catalogPriceFor(priceList, dateStr, new Date(), shop, scene)) {
          wx.showToast({ title: `这一天没有${scene}价，已改回门市价`, icon: 'none' });
          scene = '门市';
          fellBack = true;
          priceList = await this._scenePriceList(r, '门市');
        }
      } else if ((!priceList.length || isServiceCenter) && owner && !(preset0 && preset0.manual)) {
        try {
          const dataLib = require('../../../utils/data.js');
          const shopObj = await dataLib.getShopByNamePromise(this.properties.shop || '');
          if (shopObj && shopObj.id) {
            priceList = (await dataLib.getRentPriceListPromise(shopObj.id, owner.type, owner.id, '门市', true)) || [];
          }
        } catch (err) {
          console.warn('取价目表失败，只挪日期不改价', err);
        }
      }
      const cur = this.data.displayRentals[ridx];
      if (!cur || pkgKey(cur, ridx) !== key || splitISODateTime(cur.start_date).date !== dateStr) return;
      const presets = (cur.pricePresets || []).slice();
      const next = repricePreset(presets[0] || null, priceList, dateStr, new Date(), shop, scene);
      if (!next) return;
      if (scene === '预约' || fellBack) next.scene = scene;
      if (presets.length) presets[0] = next; else presets.push(next);
      const rate = Number(next.price) || 0;
      this.setData({
        [`displayRentals[${ridx}].pricePresets`]: presets,
        [`displayRentals[${ridx}].priceList`]: scene === '预约' ? (cur.priceList || []) : priceList,
        [`displayRentals[${ridx}]._dailyRate`]: rate,
        [`displayRentals[${ridx}]._dailyRateInput`]: rate.toFixed(2),
        [`displayRentals[${ridx}]._priceScene`]: scene,
      });
      this._refreshSummary();
      this._emitSync(false);
    },
    onPkgDateTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const r = this.data.displayRentals[ridx];
      let defaultDate = Date.now();
      if (r && r._startDate) {
        const t = new Date(r._startDate).getTime();
        if (!isNaN(t)) defaultDate = t;
      }
      this.setData({
        calendarShow: true,
        calendarRidx: ridx,
        calendarDefault: defaultDate,
      });
    },
    onPkgDateQuick(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const offset = Number(e.currentTarget.dataset.day);
      const d = new Date();
      d.setDate(d.getDate() + offset);
      this._setPkgDate(ridx, formatDate(d));
    },
    onCalendarClose() {
      this.setData({ calendarShow: false, calendarRidx: -1 });
    },
    onCalendarConfirm(e) {
      const ts = e.detail;
      const ridx = this.data.calendarRidx;
      this.setData({ calendarShow: false, calendarRidx: -1 });
      if (ridx < 0 || !ts) return;
      this._setPkgDate(ridx, formatDate(new Date(ts)));
    },
    onPkgTimeChange(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const time = e.detail.value;
      const r = this.data.displayRentals[ridx] || {};
      const oldDate = splitISODateTime(r.start_date).date || r._startDate || formatDate(new Date());
      this.setData({
        [`displayRentals[${ridx}].start_date`]: combineDateTime(oldDate, time),
        [`displayRentals[${ridx}]._startTime`]: time,
      });
      this._updateRentalChip(ridx);
      this._emitSync(false);
    },
    onPkgMemoBlur(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const value = e.detail.value;
      this.setData({
        [`displayRentals[${ridx}].memo`]: value,
      });
      this._emitSync(false);
    },

    /* ---------- 单品字段 ---------- */
    _cancelSnowboardLookup(id) {
      const lookup = (this._snowboardLookups || {})[id];
      if (!lookup) return;
      if (lookup.timer) clearTimeout(lookup.timer);
      delete this._snowboardLookups[id];
    },
    _findSnowboardLookupItem(id) {
      for (let ridx = 0; ridx < this.data.displayRentals.length; ridx++) {
        const items = this.data.displayRentals[ridx].rentItems || [];
        for (let iidx = 0; iidx < items.length; iidx++) {
          if (items[iidx]._snowboardLookupId === id) return { ridx, iidx, item: items[iidx] };
        }
      }
      return null;
    },
    _searchSnowboard(code) {
      return require('../../../utils/data.js').searchBarCodeFuzzyPromise(code, ORDINARY_SNOWBOARD_CATEGORY_ID);
    },
    _scheduleSnowboardLookup(ridx, iidx, value) {
      const item = this.data.displayRentals[ridx].rentItems[iidx];
      this._cancelSnowboardLookup(item._snowboardLookupId);
      const id = String(this._snowboardLookupSeq = (this._snowboardLookupSeq || 0) + 1);
      this.setData({ [`displayRentals[${ridx}].rentItems[${iidx}]._snowboardLookupId`]: null });
      if (Number(item.category_id) !== ORDINARY_SNOWBOARD_CATEGORY_ID || !item.noCode || item.noNeed || !AUTO_SNOWBOARD_CODES.has(value)) return;
      this._snowboardLookups = this._snowboardLookups || {};
      this._snowboardLookups[id] = { value, blurred: false };
      this.setData({ [`displayRentals[${ridx}].rentItems[${iidx}]._snowboardLookupId`]: id });
      this._snowboardLookups[id].timer = setTimeout(() => this._lookupSnowboard(id), 1000);
    },
    async _lookupSnowboard(id) {
      const lookup = (this._snowboardLookups || {})[id];
      if (!lookup) return;
      let target = this._findSnowboardLookupItem(id);
      if (!target || target.item.name !== lookup.value || !target.item.noCode || target.item.noNeed
          || Number(target.item.category_id) !== ORDINARY_SNOWBOARD_CATEGORY_ID) {
        this._cancelSnowboardLookup(id);
        return;
      }
      try {
        const products = await this._searchSnowboard(lookup.value);
        if (!(this._snowboardLookups || {})[id]) return;
        target = this._findSnowboardLookupItem(id);
        if (!target || target.item.name !== lookup.value || !target.item.noCode || target.item.noNeed
            || Number(target.item.category_id) !== ORDINARY_SNOWBOARD_CATEGORY_ID) {
          this._cancelSnowboardLookup(id);
          return;
        }
        const matches = (products || []).filter(p => Number(p.category_id) === ORDINARY_SNOWBOARD_CATEGORY_ID
          && String(p.barcode || '').trim() === lookup.value);
        if (matches.length !== 1) {
          wx.showToast({ title: matches.length ? '编码存在重复，请手动选择' : '未找到该编码的单板', icon: 'none' });
        } else if (isUnavailable(matches[0])) {
          wx.showToast({ title: '该租赁物暂不可用', icon: 'none' });
        } else {
          const startDate = this.data.displayRentals[target.ridx].start_date;
          const available = await this._trialProductAvailable(matches[0], target.ridx, target.iidx);
          if (!(this._snowboardLookups || {})[id]) return;
          target = this._findSnowboardLookupItem(id);
          if (!target || target.item.name !== lookup.value || !target.item.noCode || target.item.noNeed
              || Number(target.item.category_id) !== ORDINARY_SNOWBOARD_CATEGORY_ID) {
            this._cancelSnowboardLookup(id);
            return;
          }
          if (this.data.displayRentals[target.ridx].start_date !== startDate) {
            this._cancelSnowboardLookup(id);
            wx.showToast({ title: '起租日期已变更，请重新选择单板', icon: 'none' });
            return;
          }
          if (!available) wx.showToast({ title: '该租赁物暂不可用', icon: 'none' });
          else if (this._applyProductToItem(target.ridx, target.iidx, matches[0], false)) {
            this._cancelSnowboardLookup(id);
            this._emitSync(false);
            return;
          }
        }
      } catch (err) {
        if (!(this._snowboardLookups || {})[id]) return;
        if (!this._findSnowboardLookupItem(id)) { this._cancelSnowboardLookup(id); return; }
        console.warn('查询普通单板失败', err);
        wx.showToast({ title: '查询单板失败，请重试', icon: 'none' });
      }
      const blurred = lookup.blurred;
      this._cancelSnowboardLookup(id);
      if (blurred && this._findSnowboardLookupItem(id)) this._emitSync(false);
    },
    onItemFieldInput(e) {
      const { ridx, iidx, field } = e.currentTarget.dataset;
      const value = e.detail.value;
      const map = { itemName: 'name', code: 'code', note: 'memo' };
      const fld = map[field];
      if (!fld) return;
      const cur = this.data.displayRentals[ridx].rentItems[iidx];
      if (fld === 'name' && !cur.noCode) return;
      const changed = cur[fld] !== value;
      const entry = evalEntry({ ...cur, [fld]: value });
      this.setData({
        [`displayRentals[${ridx}].rentItems[${iidx}].${fld}`]: value,
        [`displayRentals[${ridx}].rentItems[${iidx}]._entered`]: entry.ok,
        [`displayRentals[${ridx}].rentItems[${iidx}]._statusLabel`]: entry.label,
      });
      this._updateRentalChip(Number(ridx));
      if (fld === 'name' && changed) this._scheduleSnowboardLookup(Number(ridx), Number(iidx), value);
    },
    onItemFieldBlur(e) {
      this.onItemFieldInput(e);
      const { ridx, iidx, field } = e.currentTarget.dataset;
      const item = ((this.data.displayRentals[ridx] || {}).rentItems || [])[iidx];
      let lookup = item && (this._snowboardLookups || {})[item._snowboardLookupId];
      if (field === 'itemName' && item && !lookup && item.noCode && !item.noNeed
          && Number(item.category_id) === ORDINARY_SNOWBOARD_CATEGORY_ID && AUTO_SNOWBOARD_CODES.has(item.name)) {
        this._scheduleSnowboardLookup(Number(ridx), Number(iidx), item.name);
        lookup = (this._snowboardLookups || {})[item._snowboardLookupId];
      }
      if (field === 'itemName' && lookup) { lookup.blurred = true; return; }
      this._emitSync(false);
    },
    onItemCodeFlag(e) {
      const { ridx, iidx, flag } = e.currentTarget.dataset;
      const item = this.data.displayRentals[ridx].rentItems[iidx];
      const path = `displayRentals[${ridx}].rentItems[${iidx}]`;
      const patch = {};

      let nextNoCode = !!item.noCode;
      let nextNoNeed = !!item.noNeed;
      let nextCode = item.code || '';
      let nextName = item.name || '';

      if (flag === 'no_code') {
        nextNoCode = !item.noCode;
        patch[`${path}.noCode`] = nextNoCode;
        if (nextNoCode) {
          nextCode = '';
          patch[`${path}.code`] = '';
        } else {
          nextName = '';
          patch[`${path}.name`] = '';
        }
        patch[`${path}.rent_product_id`] = null;
      } else if (flag === 'not_required') {
        nextNoNeed = !item.noNeed;
        patch[`${path}.noNeed`] = nextNoNeed;
        if (nextNoNeed) {
          nextName = '';
          nextCode = '';
          patch[`${path}.name`] = '';
          patch[`${path}.code`] = '';
          patch[`${path}.rent_product_id`] = null;
        }
      }

      const entry = evalEntry({ ...item, noCode: nextNoCode, noNeed: nextNoNeed, code: nextCode, name: nextName });
      patch[`${path}._entered`] = entry.ok;
      patch[`${path}._statusLabel`] = entry.label;

      this.setData(patch);
      this._updateRentalChip(Number(ridx));
      this._emitSync(false);
    },
    onItemModeTap(e) {
      const { ridx, iidx, mode } = e.currentTarget.dataset;
      const item = this.data.displayRentals[ridx].rentItems[iidx];
      if (item.noNeed) return;
      if (mode === 'cross') {
        const shops = destinations(this.data.shop);
        if (!shops.length) { wx.showToast({ title: '当前门店不支持异店租赁', icon: 'none' }); return; }
        wx.showActionSheet({ itemList: shops, success: res => this._applyItemMode(ridx, iidx, mode, shops[res.tapIndex]) });
        return;
      }
      this._applyItemMode(ridx, iidx, mode, null);
    },
    _applyItemMode(ridx, iidx, mode, pickupShop) {
      const item = this.data.displayRentals[ridx].rentItems[iidx];
      const pickType = KEY_TO_PT[mode];
      const changedShop = !item.noCode && (item.pickup_shop || null) !== (pickupShop || null);
      const entry = evalEntry({ ...item, code: changedShop ? '' : item.code, name: changedShop ? '' : item.name, pick_type: pickType, pickup_shop: pickupShop });
      const patch = {
        [`displayRentals[${ridx}].rentItems[${iidx}].pick_type`]: pickType,
        [`displayRentals[${ridx}].rentItems[${iidx}].pickup_shop`]: pickupShop,
        [`displayRentals[${ridx}].rentItems[${iidx}].atOnce`]: atOnceForMode(mode),
        [`displayRentals[${ridx}].rentItems[${iidx}]._modeKey`]: mode,
        [`displayRentals[${ridx}].rentItems[${iidx}]._modeFromPkg`]: false,
        [`displayRentals[${ridx}].rentItems[${iidx}]._entered`]: entry.ok,
        [`displayRentals[${ridx}].rentItems[${iidx}]._statusLabel`]: entry.label,
      };
      if (changedShop) {
        patch[`displayRentals[${ridx}].rentItems[${iidx}].code`] = '';
        patch[`displayRentals[${ridx}].rentItems[${iidx}].name`] = '';
        patch[`displayRentals[${ridx}].rentItems[${iidx}].rent_product_id`] = null;
      }
      this.setData(patch);
      // 商品没选过模式、装备选完后模式一致：商品按钮已按装备亮起来，数据也跟上（保存下来、之后换品类的配套项按它发放）。
      // 只补 pick_type / atOnce，起租日期不动（日期随商品自己点模式或改日期才变）。
      const rentalNow = this.data.displayRentals[ridx];
      if (!rentalNow.pick_type) {
        const effective = effectivePickType(rentalNow, rentalNow.rentItems);
        if (effective) {
          this.setData({
            [`displayRentals[${ridx}].pick_type`]: effective,
            [`displayRentals[${ridx}].atOnce`]: atOnceForPickType(effective),
          });
        }
      }
      this._updateRentalChip(Number(ridx));
      this._emitSync(false);
    },
    onItemScan(e) {
      const { ridx, iidx } = e.currentTarget.dataset;
      const item = this.data.displayRentals[ridx].rentItems[iidx];
      if (item.noNeed || item.noCode) return;
      wx.scanCode({
        success: (res) => {
          const code = res.result || '';
          const cur = this.data.displayRentals[ridx].rentItems[iidx];
          const entry = evalEntry({ ...cur, code });
          this.setData({
            [`displayRentals[${ridx}].rentItems[${iidx}].code`]: code,
            [`displayRentals[${ridx}].rentItems[${iidx}].rent_product_id`]: null,
            [`displayRentals[${ridx}].rentItems[${iidx}]._entered`]: entry.ok,
            [`displayRentals[${ridx}].rentItems[${iidx}]._statusLabel`]: entry.label,
          });
          this._updateRentalChip(Number(ridx));
          this._emitSync(false);
        },
      });
    },

    /* ---------- 编码搜索 modal ---------- */
    onItemCodeTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const iidx = Number(e.currentTarget.dataset.iidx);
      const item = (this.data.displayRentals[ridx] || {}).rentItems[iidx] || {};
      if (item.noNeed || item.noCode) return;
      const cat = item.category || {};
      this.setData({
        searchShow: true,
        searchRidx: ridx,
        searchIidx: iidx,
        searchCategoryId: item.category_id || cat.id || null,
        searchCategoryName: cat.name || item.class_name || '',
      });
    },
    onSearchClose() {
      this.setData({ searchShow: false, searchRidx: -1, searchIidx: -1, searchAddNew: false });
    },
    async _trialProductAvailable(product, ridx, iidx) {
      if (!isTrialBoard(product)) return true;
      const rental = this.data.displayRentals[ridx];
      const item = rental && (rental.rentItems || [])[iidx];
      const date = trialStartDate(rental, item);
      const result = await trialApi.request('RentalAvailability', { productId: product.id, date });
      return result.available;
    },
    async onProductConfirm(e) {
      const product = e.detail && e.detail.product;
      if (!product) {
        this.setData({ searchShow: false, searchRidx: -1, searchIidx: -1, searchAddNew: false });
        return;
      }
      if (isUnavailable(product)) {
        wx.showToast({ title: '该租赁物暂不可用', icon: 'none' });
        return;
      }
      if (isTrialBoard(product)) {
        const searchRidx = this.data.searchRidx;
        const searchIidx = this.data.searchIidx;
        const rental = this.data.displayRentals[searchRidx];
        const startDate = rental && rental.start_date;
        try {
          if (!await this._trialProductAvailable(product, searchRidx, searchIidx)) {
            wx.showToast({ title: '该租赁物暂不可用', icon: 'none' });
            return;
          }
          if (searchRidx !== this.data.searchRidx || searchIidx !== this.data.searchIidx
              || (rental && this.data.displayRentals[searchRidx]?.start_date !== startDate)) return;
        } catch (err) {
          wx.showToast({ title: '查询试滑预约失败，请重试', icon: 'none' });
          return;
        }
      }
      const code = String(product.barcode || '');
      // 「搜索单品」底部入口：选中后由 page 构造 rental 追加到购物车
      if (this.data.searchAddNew) {
        const dupAddNew = (this.data.displayRentals || []).some(r =>
          (r.rentItems || []).some(it =>
            !it.noNeed && !it.noCode && it.code && it.code === code
          )
        );
        if (dupAddNew) {
          wx.showToast({ title: '编码已被占用', icon: 'none' });
          return;
        }
        this.setData({ searchShow: false, searchRidx: -1, searchIidx: -1, searchAddNew: false });
        this.triggerEvent('addSingleProduct', { product });
        return;
      }
      // rentItem 编码区点击：填充已存在槽位
      const ridx = this.data.searchRidx;
      const iidx = this.data.searchIidx;
      if (ridx < 0 || iidx < 0) {
        this.setData({ searchShow: false, searchRidx: -1, searchIidx: -1 });
        return;
      }
      if (!this._applyProductToItem(ridx, iidx, product, true)) return;
      this.setData({ searchShow: false, searchRidx: -1, searchIidx: -1 });
      this._emitSync(false);
    },
    _applyProductToItem(ridx, iidx, product, clearMemo) {
      if (isUnavailable(product)) {
        wx.showToast({ title: '该租赁物暂不可用', icon: 'none' });
        return false;
      }
      const code = String(product.barcode || '').trim();
      // 重复编码校验：同一购物车内除自己以外不允许相同编码
      const dup = (this.data.displayRentals || []).some((r, ri) =>
        (r.rentItems || []).some((it, ii) =>
          !it.noNeed && !it.noCode && it.code && it.code === code && !(ri === ridx && ii === iidx)
        )
      );
      if (dup) {
        wx.showToast({ title: '编码已被占用', icon: 'none' });
        return false;
      }
      const cur = this.data.displayRentals[ridx].rentItems[iidx];
      const next = {
        ...cur,
        noCode: false,
        code,
        name: product.name || '',
        category_id: product.category_id != null ? product.category_id : cur.category_id,
        rent_product_id: product.id,
        class_name: (product.category && product.category.name) || cur.class_name || '',
        memo: clearMemo ? '' : cur.memo,
      };
      const entry = evalEntry(next);
      this.setData({
        [`displayRentals[${ridx}].rentItems[${iidx}].code`]: next.code,
        [`displayRentals[${ridx}].rentItems[${iidx}].noCode`]: false,
        [`displayRentals[${ridx}].rentItems[${iidx}].name`]: next.name,
        [`displayRentals[${ridx}].rentItems[${iidx}].category_id`]: next.category_id,
        [`displayRentals[${ridx}].rentItems[${iidx}].rent_product_id`]: next.rent_product_id,
        [`displayRentals[${ridx}].rentItems[${iidx}].class_name`]: next.class_name,
        [`displayRentals[${ridx}].rentItems[${iidx}].memo`]: next.memo,
        [`displayRentals[${ridx}].rentItems[${iidx}]._entered`]: entry.ok,
        [`displayRentals[${ridx}].rentItems[${iidx}]._statusLabel`]: entry.label,
      });
      this._updateRentalChip(Number(ridx));
      return true;
    },

    /* ---------- 分类选择 modal（无码物品主项选分类 / 主项分类切换） ---------- */
    async onItemCategoryTap(e) {
      const ridx = Number(e.currentTarget.dataset.ridx);
      const iidx = Number(e.currentTarget.dataset.iidx);
      const item = ((this.data.displayRentals[ridx] || {}).rentItems || [])[iidx];
      if (!item || item.is_associate || item.noNeed) return;
      await this._ensureCategoryTreeLoaded();
      // 主 nav 默认定位到当前 category 所属的顶级
      let mainIdx = 0;
      const tree = this.data.categoryItems || [];
      for (let i = 0; i < tree.length; i++) {
        const ch = tree[i].children || [];
        if (ch.some(c => c.id === item.category_id)) { mainIdx = i; break; }
      }
      await this._loadCategorySub(mainIdx);
      this.setData({
        categoryShow: true,
        categoryRidx: ridx,
        categoryIidx: iidx,
        categoryActiveId: item.category_id || null,
        categoryMainActiveIndex: mainIdx,
      });
    },

    async _ensureCategoryTreeLoaded() {
      if ((this.data.categoryItems || []).length > 0) return;
      const data = require('../../../utils/data.js');
      const tops = await data.getTopCategoriesPromise();
      const list = (tops || []).map(c => ({ text: c.name, id: c.id }));
      this.setData({ categoryItems: list, categoryRaw: tops || [] });
    },

    async _loadCategorySub(mainIdx) {
      const tree = (this.data.categoryItems || []).slice();
      if (!tree[mainIdx] || tree[mainIdx].children) return;
      const data = require('../../../utils/data.js');
      const top = tree[mainIdx];
      const sub = (await data.getSubCategoriesPromise(top.id)) || [];
      const childMap = this.data._categoryChildMap || {};
      sub.forEach(c => { childMap[c.id] = c; });
      tree[mainIdx] = { ...top, children: sub.map(c => ({ text: c.name, id: c.id })) };
      this.setData({ categoryItems: tree, _categoryChildMap: childMap });
    },

    async onCategoryNav(e) {
      const idx = (e.detail && e.detail.index) != null ? e.detail.index : 0;
      await this._loadCategorySub(idx);
      this.setData({ categoryMainActiveIndex: idx });
    },

    onCategoryItemTap(e) {
      const id = e.detail && e.detail.id;
      if (id != null) this.setData({ categoryActiveId: id });
    },

    onCategoryClose() {
      this.setData({ categoryShow: false, categoryRidx: -1, categoryIidx: -1, categoryActiveId: null });
    },

    onCategoryConfirm() {
      const activeId = this.data.categoryActiveId;
      if (!activeId) {
        wx.showToast({ title: '未选择分类', icon: 'none' });
        return;
      }
      const childMap = this.data._categoryChildMap || {};
      const chosen = childMap[activeId];
      if (!chosen) {
        wx.showToast({ title: '分类无效', icon: 'none' });
        return;
      }
      const ridx = this.data.categoryRidx;
      const iidx = this.data.categoryIidx;
      this.setData({ categoryShow: false, categoryRidx: -1, categoryIidx: -1, categoryActiveId: null });
      this._applyCategoryChange(ridx, iidx, chosen);
    },

    // 主项分类变更：拉 fullCategory + priceList → 更新主项 + 删旧附件 + 按新 associateCategories 重建附件
    // → 同步 rental 的 category_id / name / guaranty / priceList → emit syncRent 让父页保存
    async _applyCategoryChange(ridx, iidx, newCat) {
      if (ridx < 0 || iidx < 0 || !newCat) return;
      const dataLib = require('../../../utils/data.js');
      const util = require('../../../utils/util.js');
      wx.showLoading({ title: '加载中...', mask: true });
      try {
        const [fullCat, shopObj] = await Promise.all([
          dataLib.getRentCategoryPromise(newCat.id),
          dataLib.getShopByNamePromise(this.properties.shop || ''),
        ]);
        if (!shopObj || !shopObj.id) {
          wx.hideLoading();
          wx.showToast({ title: '店铺信息未加载，请重试', icon: 'none' });
          return;
        }
        const priceList = await dataLib.getRentPriceListPromise(shopObj.id, '分类', newCat.id, '门市', true);
        wx.hideLoading();

        const rentals = stripUI(this.data.displayRentals);
        const rental = rentals[ridx];
        if (!rental || !rental.rentItems || !rental.rentItems[iidx]) return;

        // 1) 主项 rentItem 字段更新
        const main = rental.rentItems[iidx];
        main.category_id = newCat.id;
        main.category = newCat;
        main.class_name = newCat.name || '';
        main.categoryName = newCat.name || '';
        main.chooseCategories = [newCat];
        main.canChooseCategory = false;

        // 2) 删旧附件 + 按新分类的 associateCategories 重建
        const nonAssociates = rental.rentItems.filter(it => !it.is_associate);
        const associates = (fullCat && fullCat.associateCategories) || [];
        // 商品没选过模式时按装备一致的模式（同商品按钮），别让配套项（雪杖等）因为 pick_type 为空而不当场发放
        const defaultPickType = effectivePickType(rental, rental.rentItems) || rental.pick_type;
        // 配套项（雪杖等）当场发放要跟着租赁模式走：按 pick_type 派生。以前读 rental.atOnce，而它只是前端临时字段，
        // 先存草稿再选分类时已经丢成 false，雪杖开单没发放；后端要求应领装备全部发放才计租，当天租金一行都不写。
        const atOnce = atOnceForPickType(defaultPickType);
        const newAssociates = associates.map(a => {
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
            pickup_shop: defaultPickType === '异店租赁' ? main.pickup_shop : null,
            atOnce,
            valid: 1,
          };
        });
        rental.rentItems = nonAssociates.concat(newAssociates);

        // 3) 同步 rental 字段（参考旧版 confirmCategory 语义）
        rental.category_id = newCat.id;
        rental.category = newCat;
        rental.name = newCat.name || '';
        // 免押金的租赁换分类后押金仍是 0，标志位不变
        rental.guaranty = rental.noGuaranty ? 0 : (newCat.deposit || 0);
        rental.realGuaranty = rental.guaranty;
        rental.guaranty_discount = 0;
        rental.priceList = priceList || [];
        // 换了品类：原来按预约价的预设是旧品类的价，作废，下面按新品类的门市价目重新生成（价格场景回到门市价，
        // 新品类有没有预约价由 _ensureReserveLists 重新查）
        // 连租价（多日）的预设同样作废
        if ((rental.pricePresets || []).some(p => String(p.scene || '').trim() === '预约' || isMultiDayPreset(p))) {
          rental.pricePresets = [];
        }

        // 4) 用 util.createRentalDetail 重算 pricePresets（getDailyRate 取 pricePresets[0].price）
        const sd = splitISODateTime(rental.start_date);
        const startDateStr = sd.date || formatDate(new Date());
        try {
          util.createRentalDetail(rental, new Date(startDateStr), new Date(startDateStr), this.properties.shop);
        } catch (e) {
          console.warn('createRentalDetail failed', e);
        }

        // 5) 触发父页保存（needUpdate=true 走 SaveRentRecept；保存返回会经 properties observer 回流刷新）
        this.triggerEvent('syncRent', { rentals, needUpdate: true });
      } catch (err) {
        wx.hideLoading();
        console.warn('apply category change failed', err);
        wx.showToast({ title: '设置分类失败，请重试', icon: 'error' });
      }
    },

    /* ---------- 4 个快捷入口 ---------- */
    onAddAction(e) {
      const action = e.currentTarget.dataset.action;
      // 「搜索单品」内部直接打开搜索 modal（全库搜，无 categoryId）
      if (action === 'search') {
        this.setData({
          searchShow: true,
          searchAddNew: true,
          searchRidx: -1,
          searchIidx: -1,
          searchCategoryId: null,
          searchCategoryName: '',
        });
        return;
      }
      this.triggerEvent('addAction', { action });
    },

    /* ---------- 左划删除 ---------- */
    onDeleteRental(e) {
      const idx = Number(e.currentTarget.dataset.idx);
      if (Number.isNaN(idx)) return;
      wx.showModal({
        title: '删除',
        content: '确认删除此项？',
        confirmColor: '#ba1a1a',
        success: (res) => { if (res.confirm) this.removeRental(idx); },
      });
    },

    /* ---------- 结算 ---------- */
    onCheckout() {
      for (const id of Object.keys(this._snowboardLookups || {})) {
        const target = this._findSnowboardLookupItem(id);
        const lookup = this._snowboardLookups[id];
        if (target && target.item.noCode && !target.item.noNeed
            && Number(target.item.category_id) === ORDINARY_SNOWBOARD_CATEGORY_ID && target.item.name === lookup.value) {
          wx.showToast({ title: '正在查询单板，请稍候', icon: 'none' });
          return;
        }
        this._cancelSnowboardLookup(id);
      }
      if (!this.data.displayRentals || this.data.displayRentals.length === 0) {
        wx.showToast({ title: '请先添加租赁商品', icon: 'none' });
        return;
      }
      if (!this.data.displayRentals.every(r => evalRental(r).ok)) {
        this._refreshSummary();
        wx.showToast({ title: '请先填写完整租赁信息', icon: 'none' });
        return;
      }
      if (this._trialBlocked) {
        wx.showToast({ title: this._trialMessage || '该租赁物暂不可用', icon: 'none' });
        return;
      }
      this.triggerEvent('checkout', { rentals: stripUI(this.data.displayRentals) });
    },

    /* ---------- 父页可调用 ---------- */
    addRental(rental) {
      const cleaned = stripUI(this.data.displayRentals);
      rental.timeStamp = rental.timeStamp || Date.now();
      cleaned.push(rental);
      this.triggerEvent('syncRent', { rentals: cleaned, needUpdate: true });
    },
    removeRental(index) {
      const cleaned = stripUI(this.data.displayRentals);
      cleaned.splice(index, 1);
      this.triggerEvent('syncRent', { rentals: cleaned, needUpdate: true });
    },
  },
});
