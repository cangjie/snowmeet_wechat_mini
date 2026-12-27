// 养护单「他人储值支付」小程序侧测试。后端接口见 SnowmeetApi 的 CareProxyDepositTests。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, loadComponent, settle } = require('./reception_harness')
const util = require('../utils/util.js')
const proxy = require('../utils/care_proxy_deposit.js')

const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

function env(t, reply) {
  const prevApp = global.getApp, prevWx = global.wx, prevRequest = util.performWebRequest
  const log = { requests: [], nav: [], modals: [], confirm: true }
  global.getApp = () => ({ globalData: { sessionKey: 'sk', requestPrefix: 'https://x.test/api/', domainName: 'x.test' }, loginPromiseNew: Promise.resolve() })
  global.wx = { showToast() {}, showLoading() {}, hideLoading() {}, redirectTo() {}, navigateTo: o => log.nav.push(o.url),
    showModal: o => { log.modals.push(o); o.success({ confirm: log.confirm }) } }
  util.performWebRequest = async (url, body) => { log.requests.push([url.split('/api/')[1].split('?')[0], body]); return reply ? reply(url, body) : {} }
  t.after(() => { global.getApp = prevApp; global.wx = prevWx; util.performWebRequest = prevRequest })
  return log
}

const order = (patch) => Object.assign({ id: 50, type: '养护', valid: 1, dealed: 0, closed: 0, recepting: 0, member_id: 9, total_amount: 230,
  paying_amount: 230, pay_with_deposit: false, wechat_unverified: false, cares: [{ id: 1, valid: 1, tasks: [] }], payments: [], availablePayments: [], paidAmount: 0 }, patch)
const pending = (patch) => order(Object.assign({ careProxyDeposit: { token: 'tk', settled: false, depositPaid: 0, remaining: 230 } }, patch))
const card = (patch) => Object.assign({ shop: '万龙服务中心', code: 'C1', bizDate: '2026-12-26T10:00:00', customerText: '张三 186****0001', cares: [],
  totalAmount: 230, depositPaid: 0, payers: [], remaining: 230, settled: false, closed: false, isOrderMember: false,
  depositBalance: 500, depositToPay: 230 }, patch)

async function openCard(t, data, reply) {
  const log = env(t, reply || (() => data))
  const page = loadPage('pages/order/care_proxy_pay.js', {})
  page.onLoad({ token: 'tk' })
  await page.onShow()
  return { log, page }
}

test('能不能选：只有未付款、有应付、不含购卡的养护单', () => {
  assert.equal(proxy.canStart(order()), true)
  for (const patch of [{ type: '租赁' }, { dealed: 1 }, { closed: 1 }, { paying_amount: 0 }, { paidAmount: 100 }, { careCardSale: {} }, { careProxyDeposit: {} }])
    assert.equal(proxy.canStart(order(patch)), false, JSON.stringify(patch))
})

test('收款组件：确认后开工并重新拉单；取消不请求；用了券没核验先核验', async t => {
  const log = env(t)
  const component = loadComponent('components/order-payment/index.js', {}, { orderId: 50 })
  let reloads = 0
  component.loadOrder = () => { reloads++ }
  component._renderOrder(order(), null)
  assert.equal(component.data.canProxyDeposit, true)
  log.confirm = false
  component.onProxyDepositTap(); await settle()
  assert.deepEqual(log.requests, [])
  log.confirm = true
  component.onProxyDepositTap(); await settle()
  assert.deepEqual(log.requests.map(r => r[0]), ['CareProxyDeposit/Start/50'])
  assert.equal(reloads, 1)
  let purpose = ''
  component._openWechatVerify = p => { purpose = p }
  component._renderOrder(order({ cares: [{ id: 1, valid: 1, ticket_code: 'T1' }] }), null)
  component.onProxyDepositTap(); await settle()
  assert.equal(purpose, 'proxy')
  assert.equal(log.requests.length, 1)
})

test('收款组件：已选后不再给入口，把卡片口令交给页面', t => {
  env(t)
  const component = loadComponent('components/order-payment/index.js', {}, { orderId: 50 })
  component._renderOrder(pending(), null)
  assert.equal(component.data.canProxyDeposit, false)
  assert.equal(component.data.proxyPending, true)
  const event = component.events.find(e => e.name === 'proxy')
  assert.deepEqual([event.detail.pending, event.detail.token, event.detail.remaining, event.detail.order.id], [true, 'tk', 230, component.data.order.id])
  const settlePage = loadPage('pages/payment/settle/index.js', {})
  assert.equal(settlePage.onShareAppMessage().path, '/pages/index/index')
  settlePage.onProxyChange({ detail: event.detail })
  const shared = settlePage.onShareAppMessage()
  assert.equal(shared.path, '/pages/order/care_proxy_pay?token=tk')
  assert.ok(shared.imageUrl)          // 不带图会截店员页面
})

test('付款人储值够：确认后按页面金额扣款', async t => {
  const { log, page } = await openCard(t, null, (url) => url.includes('/Pay?') ? card({ settled: true, remaining: 0, depositPaid: 230, payers: [{ text: '李四', amount: 230, isMe: true }], depositToPay: 0 }) : card())
  assert.equal(page.data.card.canDeposit, true)
  assert.equal(page.data.card.canWepay, false)
  page.onPayDeposit(); await settle()
  assert.deepEqual(log.requests[1], ['CareProxyDeposit/Pay', { token: 'tk', amount: 230 }])
  assert.equal(page.data.card.settled, true)
  assert.deepEqual(page.data.card.payerLines, [{ name: '你', amountStr: '¥230.00' }])
  assert.equal(page.data.card.canDeposit, false)
  assert.equal(page.onShareAppMessage().path, '/pages/index/index')
})

test('付款人储值不够：说明差额怎么付，不给微信支付', async t => {
  const { page } = await openCard(t, card({ depositBalance: 100, depositToPay: 100 }))
  assert.match(page.data.card.tip, /先扣 ¥100\.00，差的 ¥130\.00 可以由别人接着用储值付/)
  assert.equal(page.data.card.canWepay, false)
})

test('第一个人没付够，第二个人（包括店员）可以接着用储值付', async t => {
  const { log, page } = await openCard(t, card({ depositPaid: 11, remaining: 219, depositBalance: 1700, depositToPay: 219, payers: [{ text: '李四', amount: 11, isMe: false }] }))
  assert.equal(page.data.card.canDeposit, true)
  assert.deepEqual(page.data.card.payerLines, [{ name: '李四', amountStr: '¥11.00' }])
  page.onPayDeposit(); await settle()
  assert.deepEqual(log.requests[1], ['CareProxyDeposit/Pay', { token: 'tk', amount: 219 }])
})

test('没有储值的人：不能付，只能转发', async t => {
  const { log, page } = await openCard(t, card({ depositBalance: 0, depositToPay: 0 }))
  page.onPayDeposit(); page.onWepay(); await settle()
  assert.equal(log.requests.length, 1)
  assert.equal(page.onShareAppMessage().path, '/pages/order/care_proxy_pay?token=tk')
})

test('送板顾客：差额直接去微信付款；还没人付时要先确认', async t => {
  const reply = (data) => (url) => url.includes('PayRemainder') ? 88 : data
  const a = await openCard(t, null, reply(card({ isOrderMember: true, depositToPay: 0, depositPaid: 100, remaining: 130, payers: [{ text: '李四', amount: 100 }] })))
  a.page.onWepay(); await settle()
  assert.equal(a.log.modals.length, 0)
  assert.deepEqual(a.log.nav, ['/pages/order/payment_entry?paymentId=88'])
  const b = await openCard(t, null, reply(card({ isOrderMember: true, depositToPay: 0 })))
  b.log.confirm = false
  b.page.onWepay(); await settle()
  assert.equal(b.log.modals.length, 1)
  assert.deepEqual(b.log.nav, [])
})

function detail(t, value) {
  env(t)
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {})
  page._collectRunning = () => {}
  page.renderOrder(value)
  return page
}
const task = (id, name, status) => ({ id, task_name: name, status, valid: 1 })
const care = (edge, patch) => Object.assign({ id: 1, valid: 1, task_flow_code: 'WF-1',
  tasks: [task(1, '安全检查', '已完成'), task(2, '修刃', edge), task(3, '发板', '未开始')] }, patch)

test('详情页：没动工能取消，动工后不能取消也不能取板，付清后恢复', t => {
  let page = detail(t, pending({ cares: [care('未开始')] }))
  assert.equal(page.data.payment.proxyPending, true)
  assert.equal(page.data.payment.showGoPay, true)
  assert.equal(page.data.payment.canModifyOrder, false)
  assert.deepEqual([page.data.cares[0]._canCancel, page.data.cares[0]._unpaidHold], [true, false])
  for (const status of ['已开始', '已完成']) {
    page = detail(t, pending({ cares: [care(status)] }))
    assert.deepEqual([page.data.cares[0]._canCancel, page.data.cares[0]._unpaidHold], [false, true], status)
  }
  page = detail(t, pending({ dealed: 1, paidAmount: 230, careProxyDeposit: { token: 'tk', settled: true }, cares: [care('已开始')] }))
  assert.deepEqual([page.data.cares[0]._canCancel, page.data.cares[0]._unpaidHold], [true, false])
  assert.equal(page.data.payment.proxyTip, '')
})

test('详情页：装备全部取消后才能关单', t => {
  assert.equal(detail(t, pending({ cares: [care('未开始')] })).data.payment.canCloseOrder, false)
  assert.equal(detail(t, pending({ cares: [care('未开始', { is_cancel: true })] })).data.payment.canCloseOrder, true)
  assert.equal(detail(t, order({ cares: [care('未开始', { is_cancel: true })] })).data.payment.canCloseOrder, false)   // 普通单不变
})

test('页面已登记，模板接上了入口和拦截', () => {
  assert.ok(JSON.parse(read('app.json')).pages.includes('pages/order/care_proxy_pay'))
  assert.match(read('components/order-payment/index.wxml'), /canProxyDeposit[\s\S]*onProxyDepositTap/)
  assert.match(read('pages/payment/settle/index.wxml'), /bind:proxy="onProxyChange"/)
  const wxml = read('pages/admin/care/care_order_detail/care_order_detail.wxml')
  assert.match(wxml, /!care\._canCancel && !care\._unpaidHold/)
  assert.match(wxml, /payment\.proxyPending[^>]*open-type="share"/)
})
