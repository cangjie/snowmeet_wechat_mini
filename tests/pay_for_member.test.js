const test = require('node:test')
const assert = require('node:assert/strict')
const { loadComponent, loadPage, settle, tap } = require('./reception_harness')

const PHONE = '13712340001'
function setup(t, reply) {
  const calls = [], toasts = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://mini.snowmeet.top/api/', sessionKey: 'sk', domainName: 'mini.snowmeet.top' } })
  global.wx = {
    request(o) {
      const action = o.url.split('/api/')[1].split('?')[0]
      calls.push([action, o.data])
      setImmediate(() => { const r = reply(action, o.data); r === 'fail' ? o.fail({}) : o.success({ statusCode: 200, data: { code: 0, data: r } }) })
    },
    showToast(o) { toasts.push(o.title) }, showLoading() {}, hideLoading() {}, redirectTo() {}
  }
  t.after(() => { delete global.wx; delete global.getApp })
  return { calls, toasts, of: action => calls.filter(c => c[0] === action).map(c => c[1]) }
}
const type = value => ({ detail: { value } })
const wait = () => new Promise(resolve => setTimeout(resolve, 20))

test('代付弹窗：填满 11 位自动查会员，查不到说明会新建，确定后通知页面', async t => {
  let member = { phone: PHONE, memberId: 7, name: '张三' }
  const { of } = setup(t, () => member)
  const c = loadComponent('components/pay-for-member/index.js', {}, {})
  const events = []
  c.triggerEvent = (name, detail) => events.push([name, detail])
  c.open()
  c.onInput(type('1371234')); c.confirm()
  c.onInput(type('23712340001')); await wait()
  assert.deepEqual([of('RestaurantSelfPay/FindPayFor'), events, c.data.error], [[], [], '手机号格式不对'])
  // 返回值会被输入框当成新内容显示，必须没有返回值
  assert.equal(c.onInput(type(PHONE)), undefined); await wait()
  assert.deepEqual([of('RestaurantSelfPay/FindPayFor'), c.data.found.name, c.data.error], [[{ phone: PHONE }], '张三', ''])
  // 查完又改了号码，不能拿上一个号码确定
  c.onInput(type('1371234000')); c.confirm()
  assert.deepEqual(events, [])
  member = { phone: PHONE, memberId: null, name: '' }
  c.onInput(type(PHONE)); await wait(); c.confirm(); c.clear()
  assert.deepEqual(events, [['change', { on: true, phone: PHONE, name: '', isNew: true }], ['change', { on: false, phone: '', name: '', isNew: false }]])
  assert.equal(c.data.visible, false)
  member = 'fail'
  c.open(); c.onInput(type(PHONE)); await wait()
  assert.deepEqual([c.data.found, c.data.finding, c.data.error], [null, false, '查找会员失败，请重新输入'])
})

test('支付结算页代付：直接出微信码，换支付宝、取消都换码；后端不认代付时不出码', async t => {
  let known = true
  const { of, toasts } = setup(t, (action, body) => action === 'RestaurantSelfPay/CreateForOrder'
    ? { id: 1, qrText: 'q', payForPhone: known ? body.payForPhone || null : undefined } : {})
  const c = loadComponent('components/order-payment/index.js', {}, { orderId: 12 })
  c.setData({ order: { id: 12, type: '餐饮', order_source: 'restaurant_reception' } })
  t.after(() => c._stopSelfPayPolling())
  const payFor = phone => c.onPayForChange({ detail: { phone, name: '', isNew: false } })
  payFor(PHONE); await wait()
  assert.deepEqual([c.data.payMethod, !!c.data.qrCodeUrl], ['wechat', true])
  c.onMethodTap(tap({ method: 'alipay' })); await wait()
  payFor(''); await wait()
  assert.deepEqual(of('RestaurantSelfPay/CreateForOrder'), [
    { orderId: 12, payChannel: 'wechat', payForPhone: PHONE }, { orderId: 12, payChannel: 'alipay', payForPhone: PHONE }, { orderId: 12, payChannel: 'alipay' }])
  known = false
  payFor(PHONE); await wait()
  assert.deepEqual([c.data.qrCodeUrl, c.data.payMethod, c.data.payFor.phone, toasts], ['', '', '', ['暂时不能代付']])
})

test('自助收款代付：重新出码带手机号，改金额保留、换桌清掉；后端不认代付时不出码', async t => {
  let known = true, id = 0
  const { of } = setup(t, (action, body) => action === 'RestaurantSelfPay/Create'
    ? { id: ++id, qrText: 'q' + id, tablesSelected: true, payForPhone: known ? body.payForPhone || null : undefined }
    : action === 'RestaurantSelfPay/StaffStatus' ? { stage: 'waiting_scan' } : { orders: [], linkedOrders: [], collectorOnline: false })
  const page = loadPage('pages/restaurant/self_pay_staff/index.js', {})
  t.after(() => page.stop())
  page.onLoad(); page.billInput(type('88'))
  await page.areaTap(tap({ area: '散台' })); await settle()
  await page.payForChange({ detail: { phone: PHONE, name: '张三', isNew: false } })
  assert.match(page.data.message, /请店员用微信扫码/)
  page.billInput(type('99')); await page.billDone()
  assert.equal(page.data.payFor.phone, PHONE)
  page.areaTap(tap({ area: '厅' })); await page.numberTap(tap({ number: 1 }))
  assert.equal(page.data.payFor.phone, '')
  const seen = of('RestaurantSelfPay/Create').map(b => [b.tables[0].tableNo, b.billAmount, b.payForPhone])
  assert.deepEqual(seen, [['散台', 88, undefined], ['散台', 88, PHONE], ['散台', 99, PHONE], ['厅1', 99, undefined]])
  known = false
  await page.payForChange({ detail: { phone: PHONE, name: '', isNew: false } })
  assert.deepEqual([page.data.qr, page.data.payFor.phone, page._id], ['', '', null])
})

test('付款页：代付时带出应付金额，店员自己改过的不覆盖；普通顾客照旧自己填', t => {
  setup(t, () => ({}))
  const open = () => { const p = loadPage('pages/restaurant/self_pay_customer/index.js', {}); p.onLoad({ code: 'c' }); return p }
  const staff = open()
  staff.apply({ stage: 'ready', hasPhone: true, payForPhone: '137****0001', billAmount: 88 })
  assert.deepEqual([staff.data.amount, staff.data.payForText, staff.data.phonePrompt], ['88', '137****0001', false])
  staff.amountInput(type('')); staff.apply({ stage: 'ready', hasPhone: true, payForPhone: '137****0001', billAmount: 88 })
  assert.equal(staff.data.amount, '')
  const customer = open()
  customer.apply({ stage: 'ready', hasPhone: true, billAmount: null })
  assert.equal(customer.data.amount, '')
})
