const app = getApp()
const util = require('../../utils/util.js')
function request(action, body, query) {
  const url = app.globalData.requestPrefix + 'RestaurantSelfPay/' + action + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey) + (query || '')
  return util.performWebRequest(url, body)
}
module.exports = {
  create: (tables, allocationMode, billAmount) => request('Create', { flowVersion: 2, tables, allocationMode, billAmount }),
  scan: code => request('Scan', { code, flowVersion: 2 }),
  customer: code => request('CustomerStatus', undefined, '&code=' + encodeURIComponent(code)),
  staff: id => request('StaffStatus', undefined, '&id=' + encodeURIComponent(id)),
  tables: (id, tables, allocationMode) => request('SelectTables', { id, tables, independent: true, allocationMode }),
  setTestOrder: (id, isTest) => request('SetTestOrder', { id, isTest }),
  free: id => request('Free', { id }),
  phone: (code, detail) => request('VerifyPhone', { code, encData: detail.encryptedData, iv: detail.iv }),
  submit: (code, totalAmount) => request('Submit', { code, totalAmount }),
  meituanUnpaid: (tableNo, refresh) => util.performWebRequest(
    app.globalData.requestPrefix + 'MeituanCollector/TableUnpaidOrders?sessionKey='
    + encodeURIComponent(app.globalData.sessionKey) + '&tableNo=' + encodeURIComponent(tableNo || '')
    + (refresh ? '&refresh=1' : ''))
}
