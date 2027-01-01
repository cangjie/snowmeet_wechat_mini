const app = getApp()
const util = require('../../../utils/util.js')

function buildUrl(action, params) {
  const qs = ['sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')]
  Object.keys(params || {}).forEach(k => {
    const v = params[k]
    if (v !== undefined && v !== null && v !== '') {
      qs.push(encodeURIComponent(k) + '=' + encodeURIComponent(v))
    }
  })
  return app.globalData.requestPrefix + 'MeituanCollector/' + action + '?' + qs.join('&')
}

module.exports = {
  getSnapshot(params) {
    return util.performWebRequest(buildUrl('DishStockSnapshot', params), undefined)
  },
  // 边盘边在后台存，失败由页面提示，不弹「网络不通」打断填数
  saveDraft(payload) {
    return new Promise((resolve, reject) => wx.request({
      url: buildUrl('SaveDishStocktakeDraft'),
      data: payload,
      method: 'POST',
      success: res => (res.statusCode === 200 && res.data && res.data.code === 0 ? resolve(res.data.data) : reject(res.data)),
      fail: reject
    }))
  },
  saveStocktake(payload) {
    return util.performWebRequest(buildUrl('SaveDishStocktake'), payload)
  },
  getHistory(startDate, endDate) {
    return util.performWebRequest(buildUrl('DishStocktakeHistory', { startDate, endDate }), undefined)
  },
  getStocktakeDiffs(startDate, endDate) {
    return util.performWebRequest(buildUrl('DishStocktakeDiffs', { startDate, endDate }), undefined)
  },
  getDishHistory(dishCode, dishTag, days) {
    return util.performWebRequest(buildUrl('DishStockHistory', { dishCode, dishTag, days: days || 30 }), undefined)
  },
  saveSort(payload) {
    return util.performWebRequest(buildUrl('SaveDishStockSort'), payload)
  },
  savePlaces(payload) {
    return util.performWebRequest(buildUrl('SaveDishPlaces'), payload)
  },
  // 简称、商品名、规格一起存，每件数量不传就不动
  saveSettings(payload) {
    return util.performWebRequest(buildUrl('SaveDishSettings'), payload)
  },
  // 到期日：开关在后端，没打开时这两个接口会报「没有打开」
  getDishExpiry(dishCode, dishTag, at) {
    return util.performWebRequest(buildUrl('DishExpiry', { dishCode, dishTag, at }), undefined)
  },
  saveBatches(payload) {
    return util.performWebRequest(buildUrl('SaveDishBatches'), payload)
  },
  removeSupplier(categoryName, name) {
    return util.performWebRequest(buildUrl('RemoveDishSupplier'), { category_name: categoryName, name })
  },
  removePackSize(dishCode, dishTag, units) {
    return util.performWebRequest(buildUrl('RemoveDishPackSize'), { dish_code: dishCode, dish_tag: dishTag || '', units_per_pack: units })
  },
  saveShortNames(payload) {
    return util.performWebRequest(buildUrl('SaveDishShortNames'), payload)
  }
}
