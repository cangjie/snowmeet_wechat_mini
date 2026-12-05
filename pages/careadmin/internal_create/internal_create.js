const app = getApp();
const util = require('../../../utils/util.js');
const data = require('../../../utils/data.js');
const brandMatch = require('../../../utils/brand_match.js');
const { pickerBrands } = require('../../../utils/brand_filter.js');
function addBrandClosed() { return { show: false, index: 0, equipment: '', name: '', chineseName: '', saving: false }; }
function item() { return { equipment: '', serials: '', brand: '', scale: '', edge: false, edgeDegree: '89', wax: false, machineWax: false, maintainBoard: false, unwax: false, repair: false, repairMemo: '', imageIds: [], images: [], uploading: false }; }
function requestId() { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
Page({
  data: { shop: '', items: [item()], saving: false,
    boardBrandList: [], skiBrandList: [], addBrand: addBrandClosed(),
    // 选品牌弹层（输入首字母筛选）：index 是点开它的那件装备
    brandPicker: { show: false, index: 0, brands: [], selected: '', allowAdd: true } },
  noop() {},
  onLoad() { this.requestId = requestId(); },
  shopSelected(e) { this.setData({ shop: e.detail.shop || '' }); },
  change(e) { const i = Number(e.currentTarget.dataset.i), key = e.currentTarget.dataset.key; this.setData({ [`items[${i}].${key}`]: e.detail.value }); },
  equip(e) {
    const i = Number(e.currentTarget.dataset.i), type = e.currentTarget.dataset.value;
    // 两种类型的品牌是两套，换类型要重新选
    if (this.data.items[i].equipment !== type) this.setData({ [`items[${i}].equipment`]: type, [`items[${i}].brand`]: '' });
    this.loadBrands(type);
  },
  brandsOf(type) { return type === '单板' ? this.data.boardBrandList : this.data.skiBrandList; },
  setBrands(type, list) { this.setData({ [(type === '单板' ? 'board' : 'ski') + 'BrandList']: list || [] }); },
  // 没拉到过才拉：拉失败时再点一下类型就能重试
  loadBrands(type) {
    if (this.brandsOf(type).length) return;
    data.getEquipBrandsPromise(type).then(list => this.setBrands(type, list)).catch(() => {});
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
  add() { this.setData({ items: this.data.items.concat([item()]) }); },
  remove(e) { if (this.data.items.some(x => x.uploading)) return wx.showToast({ title: '请等待照片上传', icon: 'none' }); const items = this.data.items.slice(); items.splice(Number(e.currentTarget.dataset.i), 1); this.setData({ items: items.length ? items : [item()] }); },
  photo(e) {
    const i = Number(e.currentTarget.dataset.i);
    if (this.data.items[i] && this.data.items[i].uploading) return;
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
    const { shop, items } = this.data;
    if (!shop || shop.indexOf('全部') >= 0 || items.some(x => !x.equipment || !x.serials.trim() || !x.brand.trim() || !x.scale.trim() || !(x.edge || x.wax || x.machineWax || x.maintainBoard || x.unwax || x.repair) || (x.repair && !x.repairMemo.trim()) || x.uploading || !x.imageIds.length)) return wx.showToast({ title: '请完成所有装备信息和照片', icon: 'none' });
    this.setData({ saving: true });
    try {
      const url = app.globalData.requestPrefix + 'InternalCare/Create?sessionKey=' + encodeURIComponent(app.globalData.sessionKey);
      await util.performWebRequest(url, { requestId: this.requestId, shop, equipment: items });
      this.requestId = requestId();
      wx.redirectTo({ url: '/pages/careadmin/internal_list/internal_list' });
    } catch (e) {} finally { this.setData({ saving: false }); }
  }
});
