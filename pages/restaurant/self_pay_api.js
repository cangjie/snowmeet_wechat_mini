const app = getApp()
const util = require('../../utils/util.js')
function request(action, body, query) {
  const url = app.globalData.requestPrefix + 'RestaurantSelfPay/' + action + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey) + (query || '')
  return util.performWebRequest(url, body)
}
module.exports = {
  create: (tables, allocationMode, billAmount, payChannel, meituanOrderNo, discounts, meituanReceivable, payForPhone) => {
    const body = { flowVersion: 2, tables, allocationMode, billAmount }
    if (payChannel && payChannel !== 'wechat') body.payChannel = payChannel
    if (meituanOrderNo) body.meituanOrderNo = meituanOrderNo
    if (Array.isArray(discounts) && discounts.length > 0) body.discounts = discounts
    if (typeof meituanReceivable === 'number' && Number.isFinite(meituanReceivable)) body.meituanReceivable = meituanReceivable
    if (payForPhone) body.payForPhone = payForPhone
    return request('Create', body)
  },
  scan: code => request('Scan', { code, flowVersion: 2 }),
  customer: code => request('CustomerStatus', undefined, '&code=' + encodeURIComponent(code)),
  staff: id => request('StaffStatus', undefined, '&id=' + encodeURIComponent(id)),
  tables: (id, tables, allocationMode) => request('SelectTables', { id, tables, independent: true, allocationMode }),
  setTestOrder: (id, isTest) => request('SetTestOrder', { id, isTest }),
  free: id => request('Free', { id }),
  markOnAccount: (id, onAccountName, memo) => request('MarkOnAccount', { id, onAccountName, memo }),
  share: id => request('Share', { id }),
  phone: (code, detail) => request('VerifyPhone', { code, encData: detail.encryptedData, iv: detail.iv }),
  submit: (code, totalAmount) => request('Submit', { code, totalAmount }),
  wechatPay: paymentId => util.performWebRequest(
    app.globalData.requestPrefix + 'Order/WechatPayByOrderPayment/' + paymentId + '?sessionKey=' + app.globalData.sessionKey,
    null),
  meituanUnpaid: (tableNo, refresh) => util.performWebRequest(
    app.globalData.requestPrefix + 'MeituanCollector/TableUnpaidOrders?sessionKey='
    + encodeURIComponent(app.globalData.sessionKey) + '&tableNo=' + encodeURIComponent(tableNo || '')
    + '&includeOlder=true' + (refresh ? '&refresh=true' : '')),
  meituanUnpaidAll: refresh => util.performWebRequest(
    app.globalData.requestPrefix + 'MeituanCollector/TableUnpaidOrders?sessionKey='
    + encodeURIComponent(app.globalData.sessionKey) + '&all=true&includeOlder=true' + (refresh ? '&refresh=true' : ''))
}
