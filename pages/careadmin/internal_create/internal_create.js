const app = getApp();
const util = require('../../../utils/util.js');
const data = require('../../../utils/data.js');
const brandMatch = require('../../../utils/brand_match.js');
const { pickerBrands } = require('../../../utils/brand_filter.js');
function addBrandClosed() { return { show: false, index: 0, equipment: '', name: '', chineseName: '', saving: false }; }
function item() { return { equipment: '', serials: '', brand: '', scale: '', edge: true, edgeDegree: '89', wax: true, machineWax: false, maintainBoard: false, unwax: true, repair: false, repairMemo: '', repairSelected: [], repairOptions: [], repairInput: '', repairLoading: false, repairLoadFailed: false, imageIds: [], images: [], uploading: false }; }
function repairOptions(names, selected) {
  const chosen = selected || [];
  return (names || []).concat(chosen.filter(name => !(names || []).includes(name)))
    .map(name => ({ name, selected: chosen.includes(name) }));
}
function requestId() { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
Page({
  data: { shop: '', items: [item()], expandedIndex: 0, saving: false,
    boardBrandList: [], skiBrandList: [], boardRepairList: [], skiRepairList: [], addBrand: addBrandClosed(),
    // 选品牌弹层（输入首字母筛选）：index 是点开它的那件装备
    brandPicker: { show: false, index: 0, brands: [], selected: '', allowAdd: true } },
  noop() {},
  onLoad() { this.requestId = requestId(); },
  shopSelected(e) { this.setData({ shop: e.detail.shop || '' }); },
  change(e) { const i = Number(e.currentTarget.dataset.i), key = e.currentTarget.dataset.key; this.setData({ [`items[${i}].${key}`]: e.detail.value }); },
  equip(e) {
    const i = Number(e.currentTarget.dataset.i), type = e.currentTarget.dataset.value;
    // 两种类型的品牌是两套，换类型要重新选
    if (this.data.items[i].equipment !== type) this.setData({ [`items[${i}].equipment`]: type, [`items[${i}].brand`]: '', [`items[${i}].repairSelected`]: [], [`items[${i}].repairMemo`]: '', [`items[${i}].repairInput`]: '', [`items[${i}].repairOptions`]: repairOptions(this.repairListOf(type), []), [`items[${i}].repairLoadFailed`]: false });
    this.loadBrands(type);
    this.loadRepairOptions(type);
  },
  brandsOf(type) { return type === '单板' ? this.data.boardBrandList : this.data.skiBrandList; },
  setBrands(type, list) { this.setData({ [(type === '单板' ? 'board' : 'ski') + 'BrandList']: list || [] }); },
  // 没拉到过才拉：拉失败时再点一下类型就能重试
  loadBrands(type) {
    if (this.brandsOf(type).length) return;
    data.getEquipBrandsPromise(type).then(list => this.setBrands(type, list)).catch(() => {});
  },
  repairListOf(type) { return type === '单板' ? this.data.boardRepairList : type === '双板' ? this.data.skiRepairList : []; },
  refreshRepairItems(type, patch) {
    const list = this.repairListOf(type);
    this.setData({ items: this.data.items.map(x => x.equipment === type
      ? { ...x, ...patch, repairOptions: repairOptions(list, x.repairSelected) } : x) });
  },
  loadRepairOptions(type) {
    this._repairLoaded = this._repairLoaded || {};
    this._repairLoading = this._repairLoading || {};
    if (this._repairLoaded[type]) { this.refreshRepairItems(type, { repairLoading: false, repairLoadFailed: false }); return; }
    if (this._repairLoading[type]) { this.refreshRepairItems(type, { repairLoading: true, repairLoadFailed: false }); return; }
    this._repairLoading[type] = true;
    this.refreshRepairItems(type, { repairLoading: true, repairLoadFailed: false });
    data.getCareOthersServicePromise(type).then(list => {
      this.setData({ [type === '单板' ? 'boardRepairList' : 'skiRepairList']: list || [] });
      this._repairLoaded[type] = true;
      this.refreshRepairItems(type, { repairLoading: false, repairLoadFailed: false });
    }).catch(() => this.refreshRepairItems(type, { repairLoading: false, repairLoadFailed: true }))
      .finally(() => { this._repairLoading[type] = false; });
  },
  retryRepair(e) {
    const x = this.data.items[Number(e.currentTarget.dataset.i)];
    if (x && x.equipment) this.loadRepairOptions(x.equipment);
  },
  setRepairSelected(i, selected) {
    const x = this.data.items[i];
    if (!x) return;
    this.setData({ [`items[${i}].repairSelected`]: selected, [`items[${i}].repairMemo`]: selected.join(','),
      [`items[${i}].repairOptions`]: repairOptions(this.repairListOf(x.equipment), selected) });
  },
  repairToggle(e) {
    const i = Number(e.currentTarget.dataset.i), name = e.currentTarget.dataset.name, x = this.data.items[i];
    if (!x || !name) return;
    const selected = x.repairSelected || [];
    this.setRepairSelected(i, selected.includes(name) ? selected.filter(s => s !== name) : selected.concat([name]));
  },
  appendRepair(e) {
    const i = Number(e.currentTarget.dataset.i), x = this.data.items[i];
    if (!x) return;
    const value = String((e.detail && e.detail.value) || x.repairInput || '').trim();
    if (!value) return;
    const selected = (x.repairSelected || []).slice();
    value.split(/[,，]/).map(s => s.trim()).filter(Boolean).forEach(name => { if (!selected.includes(name)) selected.push(name); });
    this.setRepairSelected(i, selected);
    this.setData({ [`items[${i}].repairInput`]: '' });
  },
  needType() { wx.showToast({ title: '请先选择装备类型', icon: 'none' }); },
  // 点「品牌」：弹出选品牌弹层，列这件装备类型的品牌
  brandTap(e) {
    const i = Number(e.currentTarget.dataset.i), x = this.data.items[i];
    if (!x.equipment) return this.needType();
    this.setData({ brandPicker: { show: true, index: i, brands: pickerBrands(this.brandsOf(x.equipment)), selected: x.brand || '', allowAdd: true } });
  },
  brandPicked(e) {
    const { index, brands } = this.data.brandPicker, picked = brands[Number(e.detail.index)];
    this.setData({ 'brandPicker.show': false });
    if (picked) this.setData({ [`items[${index}].brand`]: picked.displayedName });
  },
  // 弹层末尾的「＋ 新增品牌」
  brandPickerAdd() {
    const i = this.data.brandPicker.index;
    this.setData({ 'brandPicker.show': false, addBrand: Object.assign(addBrandClosed(), { show: true, index: i, equipment: this.data.items[i].equipment }) });
  },
  brandPickerClose() { this.setData({ 'brandPicker.show': false }); },
  addBrandInput(e) { this.setData({ ['addBrand.' + e.currentTarget.dataset.field]: e.detail.value }); },
  // 请求没回来之前不能关：弹层挡着页面，装备顺序才不会变
  closeAddBrand() { if (!this.data.addBrand.saving) this.setData({ addBrand: addBrandClosed() }); },
  confirmAddBrand() {
    const form = this.data.addBrand;
    if (!form.show || form.saving) return;
    const name = brandMatch.trimText(form.name), chineseName = brandMatch.trimText(form.chineseName);
    if (!name) return wx.showToast({ title: '请填写英文名称', icon: 'none' });
    this.setData({ 'addBrand.saving': true });
    data.addCareBrandPromise(form.equipment, name, chineseName, app.globalData.sessionKey).then(result => {
      this.setBrands(form.equipment, result && result.brands);
      this.setData({ [`items[${form.index}].brand`]: brandMatch.addedText(result, name, chineseName), addBrand: addBrandClosed() });
      brandMatch.notifyAlias(result);
    }).catch(err => {
      this.setData({ 'addBrand.saving': false });
      brandMatch.notifyAddFailure(err);
    });
  },
  toggle(e) { const i = Number(e.currentTarget.dataset.i), key = e.currentTarget.dataset.key, value = !this.data.items[i][key]; const changes = { [`items[${i}].${key}`]: value }; if (value && ['wax', 'machineWax', 'maintainBoard'].includes(key)) ['wax', 'machineWax', 'maintainBoard'].filter(k => k !== key).forEach(k => changes[`items[${i}].${k}`] = false); this.setData(changes); },
  toggleEquipment(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (!Number.isInteger(i) || i < 0 || i >= this.data.items.length) return;
    this.setData({ expandedIndex: this.data.expandedIndex === i ? -1 : i });
  },
  add() {
    if (this.data.saving) return;
    this.setData({ items: this.data.items.concat([item()]), expandedIndex: this.data.items.length });
  },
  remove(e) {
    if (this.data.saving) return;
    if (this.data.items.some(x => x.uploading)) return wx.showToast({ title: '请等待照片上传', icon: 'none' });
    const i = Number(e.currentTarget.dataset.i), items = this.data.items.slice();
    if (!Number.isInteger(i) || i < 0 || i >= items.length) return;
    items.splice(i, 1);
    if (!items.length) return this.setData({ items: [item()], expandedIndex: 0 });
    const active = this.data.expandedIndex;
    const expandedIndex = active === i ? Math.min(i, items.length - 1) : (active > i ? active - 1 : active);
    this.setData({ items, expandedIndex });
  },
  previewPhoto(e) {
    const i = Number(e.currentTarget.dataset.i), index = Number(e.currentTarget.dataset.photoIndex), x = this.data.items[i];
    if (!x || !Number.isInteger(index) || index < 0 || index >= x.images.length) return;
    wx.previewImage({ current: x.images[index], urls: x.images.slice() });
  },
  deletePhoto(e) {
    if (this.data.saving) return;
    const i = Number(e.currentTarget.dataset.i), index = Number(e.currentTarget.dataset.photoIndex), x = this.data.items[i];
    if (!x || !Number.isInteger(index) || index < 0 || index >= x.images.length || index >= x.imageIds.length) return;
    this.setData({ [`items[${i}].images`]: x.images.filter((_, n) => n !== index),
      [`items[${i}].imageIds`]: x.imageIds.filter((_, n) => n !== index) });
  },
  photo(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (this.data.saving || (this.data.items[i] && this.data.items[i].uploading)) return;
    wx.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['camera', 'album'], success: res => {
      const f = res.tempFiles[0]; this.setData({ [`items[${i}].uploading`]: true });
      data.uploadFilePromise(null, f.tempFilePath, '内部养护开单', 'image', app.globalData.sessionKey)
        .then(uploaded => data.uploadFilePromise(uploaded.id, f.tempFilePath, null, null, app.globalData.sessionKey))
        .then(uploaded => { const x = this.data.items[i]; this.setData({ [`items[${i}].imageIds`]: x.imageIds.concat([uploaded.id]), [`items[${i}].images`]: x.images.concat([f.tempFilePath]) }); })
        .catch(() => wx.showToast({ title: '照片上传失败', icon: 'none' }))
        .finally(() => this.setData({ [`items[${i}].uploading`]: false }));
    } });
  },
  async submit() {
    if (this.data.saving) return;
    // 防止输入自定义项目后立即点提交，失焦事件尚未处理。
    this.data.items.forEach((x, i) => { if (x.repair && x.repairInput && x.repairInput.trim()) this.appendRepair({ currentTarget: { dataset: { i } } }); });
    const { shop, items } = this.data;
    const invalidIndex = items.findIndex(x => !x.equipment || !x.serials.trim() || !x.brand.trim() || !x.scale.trim() || !(x.edge || x.wax || x.machineWax || x.maintainBoard || x.unwax || x.repair) || (x.repair && !x.repairMemo.trim()) || x.uploading || !x.imageIds.length);
    if (!shop || shop.indexOf('全部') >= 0 || invalidIndex >= 0) {
      if (invalidIndex >= 0) this.setData({ expandedIndex: invalidIndex });
      return wx.showToast({ title: '请完成所有装备信息和照片', icon: 'none' });
    }
    this.setData({ saving: true });
    try {
      const url = app.globalData.requestPrefix + 'InternalCare/Create?sessionKey=' + encodeURIComponent(app.globalData.sessionKey);
      const equipment = items.map(({ repairSelected, repairOptions, repairInput, repairLoading, repairLoadFailed, ...x }) => x);
      await util.performWebRequest(url, { requestId: this.requestId, shop, equipment });
      this.requestId = requestId();
      wx.redirectTo({ url: '/pages/careadmin/internal_list/internal_list' });
    } catch (e) {} finally { this.setData({ saving: false }); }
  }
});
