const app = getApp()
const util = require('../../utils/util.js')
function request(action, body, query) {
  const url = app.globalData.requestPrefix + 'RestaurantSelfPay/' + action + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey) + (query || '')
  return util.performWebRequest(url, body)
}
module.exports = {
  create: () => request('Create', {}),
  scan: code => request('Scan', { code }),
  customer: code => request('CustomerStatus', undefined, '&code=' + encodeURIComponent(code)),
  staff: id => request('StaffStatus', undefined, '&id=' + encodeURIComponent(id)),
  tables: (id, tables) => request('SelectTables', { id, tables }),
  phone: (code, detail) => request('VerifyPhone', { code, encData: detail.encryptedData, iv: detail.iv }),
  submit: (code, amounts) => request('Submit', { code, amounts })
}
