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
  saveSpec(payload) {
    return util.performWebRequest(buildUrl('SaveDishSpec'), payload)
  },
  saveShortNames(payload) {
    return util.performWebRequest(buildUrl('SaveDishShortNames'), payload)
  }
}
