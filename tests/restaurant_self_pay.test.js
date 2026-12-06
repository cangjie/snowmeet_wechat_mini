const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle, tap } = require('./reception_harness.js')
const apiPath = require.resolve('../pages/restaurant/self_pay_api.js')
function pageWithApi(file, fake) {
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: fake }
  try { return loadPage(file, {}) } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
}
test('管理员菜单餐饮分组首项进入自助收款，接待页不再显示入口', () => {
  let target
  global.getApp = () => ({ globalData: {} })
  global.wx = { navigateTo(o) { target = o.url } }
  const page = loadPage('pages/admin/admin.js', {})
  page.nav({ currentTarget: { id: 'restaurant_self_pay' } })
  assert.equal(target, '/pages/restaurant/self_pay_staff/index')
  const admin = fs.readFileSync(path.join(__dirname, '../pages/admin/admin.wxml'), 'utf8')
  const section = admin.match(/<mp-cells\s+title="餐饮"\s*>([\s\S]*?)<\/mp-cells>/)[1]
  assert.equal(section.match(/<mp-cell\s+id="([^"]+)"/)[1], 'restaurant_self_pay')
  const reception = fs.readFileSync(path.join(__dirname, '../pages/admin/reception/recept_scan.wxml'), 'utf8')
  assert.doesNotMatch(reception, /onRestaurantSelfPay/)
})
test('新餐饮码复用接待码落地页并跳转顾客支付页', () => {
  let url = ''
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { redirectTo(o) { url = o.url } }
  const page = loadPage('pages/order/recept_checkin.js', {})
  page.onLoad({ q: encodeURIComponent('https://mini.snowmeet.top/mapp/recept_checkin?code=rs_test') })
  assert.equal(url, '/pages/restaurant/self_pay_customer/index?code=rs_test')
  assert.equal(page._leaving, true)
})
test('顾客跳过手机号并补填多桌金额，重复轮询不覆盖输入', async () => {
  const submitted = []; let redirect = ''
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {}, redirectTo(o) { redirect = o.url } }
  const fake = { scan: async () => ({ stage: 'waiting_tables', hasPhone: false }),
    customer: async () => ({ stage: 'ready', hasPhone: false, tables: [{ tableNo: '厅1', amount: 10 }, { tableNo: '卡2', amount: null }] }),
    submit: async (code, amounts) => { submitted.push([code, amounts]); return { paymentId: 18 } } }
  const page = pageWithApi('pages/restaurant/self_pay_customer/index.js', fake)
  page.onLoad({ code: 'rs_test' }); await page.scan()
  assert.equal(page.data.phonePrompt, true); page.skipPhone(); await page.poll()
  page.amountInput({ currentTarget: { dataset: { index: 1 } }, detail: { value: '25.5' } })
  await page.poll(); assert.equal(page.data.tables[1].amount, '25.5')
  await page.submit()
  assert.deepEqual(submitted, [['rs_test', [10, 25.5]]]); assert.equal(redirect, '/pages/order/payment_entry?paymentId=18')
  page.stop()
})
test('店员可以多选桌号并预填或留空金额', async () => {
  let saved
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: {} })
  global.wx = { showToast() {} }
  const page = pageWithApi('pages/restaurant/self_pay_tables/index.js', { tables: async (id, tables) => { saved = { id, tables } } })
  page.onLoad({ id: '9' }); page.areaTap(tap({ area: '厅' })); page.numberTap(tap({ number: 1 })); page.numberTap(tap({ number: 2 }))
  page.amountInput({ currentTarget: { dataset: { index: 0 } }, detail: { value: '20.25' } })
  await page.confirm()
  assert.deepEqual(saved, { id: 9, tables: [{ tableNo: '厅1', amount: 20.25 }, { tableNo: '厅2', amount: null }] })
})
