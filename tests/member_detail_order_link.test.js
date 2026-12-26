const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, tap } = require('./reception_harness')

test('会员详情的最近订单：餐饮订单打开餐饮订单详情', t => {
  const urls = [], toasts = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://mini.snowmeet.top/api/', sessionKey: 'sk' } })
  global.wx = { navigateTo(o) { urls.push(o.url) }, showToast(o) { toasts.push(o.title) } }
  t.after(() => { delete global.wx; delete global.getApp })
  const page = loadPage('pages/admin/member/member_detail.js', {})
  page.gotoOrder(tap({ id: 12, type: '餐饮' }))
  page.gotoOrder(tap({ id: 13, type: '零售' }))
  assert.deepEqual([urls, toasts], [['/pages/restaurant/order_detail/index?id=12', '/pages/admin/retail/retail_order_detail?id=13'], []])
})
