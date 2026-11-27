const app = getApp();
const util = require('../../../utils/util.js');
const data = require('../../../utils/data.js');
function item() { return { equipment: '', serials: '', brand: '', scale: '', edge: false, edgeDegree: '89', wax: false, machineWax: false, maintainBoard: false, unwax: false, repair: false, repairMemo: '', imageIds: [], images: [], uploading: false }; }
function requestId() { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => { const r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
Page({
  data: { shop: '', items: [item()], saving: false },
  onLoad() { this.requestId = requestId(); },
  shopSelected(e) { this.setData({ shop: e.detail.shop || '' }); },
  change(e) { const i = Number(e.currentTarget.dataset.i), key = e.currentTarget.dataset.key; this.setData({ [`items[${i}].${key}`]: e.detail.value }); },
  equip(e) { const i = Number(e.currentTarget.dataset.i); this.setData({ [`items[${i}].equipment`]: e.currentTarget.dataset.value }); },
  toggle(e) { const i = Number(e.currentTarget.dataset.i), key = e.currentTarget.dataset.key, value = !this.data.items[i][key]; const changes = { [`items[${i}].${key}`]: value }; if (value && ['wax', 'machineWax', 'maintainBoard'].includes(key)) ['wax', 'machineWax', 'maintainBoard'].filter(k => k !== key).forEach(k => changes[`items[${i}].${k}`] = false); this.setData(changes); },
  add() { this.setData({ items: this.data.items.concat([item()]) }); },
  remove(e) { if (this.data.items.some(x => x.uploading)) return wx.showToast({ title: '请等待照片上传', icon: 'none' }); const items = this.data.items.slice(); items.splice(Number(e.currentTarget.dataset.i), 1); this.setData({ items: items.length ? items : [item()] }); },
  photo(e) {
    const i = Number(e.currentTarget.dataset.i);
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
