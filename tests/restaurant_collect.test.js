// 餐饮店员当场收款：京东收银、现金、店员代付、挂账。自助收款页和订单收款页共用 restaurant-collect 组件
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadComponent, loadPage, settle, tap } = require('./reception_harness')

const PHONE = '13712340001'
function setup(t, reply, extra) {
  const calls = [], toasts = [], modals = [], redirects = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { requestPrefix: 'https://mini.snowmeet.top/api/', sessionKey: 'sk', domainName: 'mini.snowmeet.top' } })
  global.wx = {
    request(o) {
      const action = o.url.split('/api/')[1].split('?')[0]
      calls.push([action, o.data])
      setImmediate(() => { const r = reply(action, o.data); typeof r === 'string' ? o.success({ statusCode: 200, data: { code: 1, message: r } }) : o.success({ statusCode: 200, data: { code: 0, data: r } }) })
    },
    showToast(o) { toasts.push(o.title) }, showLoading() {}, hideLoading() {}, redirectTo(o) { redirects.push(o.url) },
    showModal(o) { modals.push(o.title); o.success({ confirm: global.wx.agree !== false }) }, ...extra
  }
  t.after(() => { delete global.wx; delete global.getApp })
  return { calls, toasts, modals, redirects, of: action => calls.filter(c => c[0] === action).map(c => c[1]) }
}
const type = value => ({ detail: { value } })
const wait = () => new Promise(resolve => setTimeout(resolve, 20))
function collect(props) {
  const c = loadComponent('components/restaurant-collect/index.js', {}, {})
  c.setData({ method: 'cash', due: 100, orderId: 0, sessionId: 0, contactName: '', contactPhone: '', loading: false, ...props })
  c._waitDelay = 0
  c.reset(); c.fillContact()
  return c
}
const named = (c, name) => c.events.filter(e => e.name === name).map(e => e.detail)

test('现金、京东收银：金额先填应付，一样的点一下就收讫，不一样先问', async t => {
  const x = setup(t, () => ({ orderId: 5, remaining: 0 }))
  const c = collect({ orderId: 5 })
  assert.equal(c.data.amount, '100')
  await c.submit()
  assert.deepEqual([x.modals, x.of('RestaurantSelfPay/Collect')], [[], [{ orderId: 5, due: 100, payMethod: '现金', amount: 100 }]])
  assert.deepEqual(named(c, 'done'), [{ orderId: 5, payMethod: '现金', amount: 100, remaining: 0 }])
  assert.deepEqual(named(c, 'busy'), [{ busy: true }, { busy: false }])

  const jd = collect({ method: 'jd', sessionId: 9, due: 88.8 })
  assert.equal(jd.data.jdQr, 'https://mini.snowmeet.top/images/jd_cashier_qr.png')
  jd.jdQrError(); assert.deepEqual([jd.data.jdQr, jd.data.jdQrFailed], ['', true])
  assert.equal(jd.amountInput(type('50')), undefined)
  global.wx.agree = false; await jd.submit()
  assert.equal(x.of('RestaurantSelfPay/Collect').length, 1)
  global.wx.agree = true; await jd.submit()
  assert.deepEqual(x.modals, ['比应付少 ¥38.8', '比应付少 ¥38.8'])
  assert.deepEqual(x.of('RestaurantSelfPay/Collect')[1], { id: 9, due: 88.8, payMethod: '京东收银', amount: 50 })
  for (const bad of ['', '0', 'abc', '1.234']) { jd.amountInput(type(bad)); await jd.submit() }
  assert.equal(x.of('RestaurantSelfPay/Collect').length, 2)
})

test('连点两下只提交一次；后端不收时不算收到', async t => {
  let reply = { orderId: 5, remaining: 0 }
  const x = setup(t, () => reply)
  const c = collect({ orderId: 5 })
  await Promise.all([c.submit(), c.submit()])
  assert.equal(x.of('RestaurantSelfPay/Collect').length, 1)
  reply = '应付金额有变化，请核对后重试'
  await c.submit()
  assert.deepEqual([named(c, 'done').length, c.data.busy, x.toasts], [1, false, [reply]])
})

test('店员代付：点确认直接拉起微信支付，付成才算；取消时通知页面', async t => {
  let pay = 'ok'
  const params = []
  const x = setup(t, action => action.startsWith('Order/WechatPayByOrderPayment') ? { prepay_id: 'p', nonce: 'n', sign: 's', timestamp: '1' }
    : action.endsWith('StaffStatus') ? { paymentSucceeded: true, orderReady: true } : { orderId: 5, sessionId: 6, paymentId: 7 },
  { requestPayment(o) { params.push(o.package); pay === 'ok' ? o.success() : o.fail({ errMsg: 'requestPayment:fail cancel' }) } })
  // 订单上有顾客手机号也不带过去：代付不填手机号，订单会员不变
  const c = collect({ method: 'staff', sessionId: 9, contactPhone: PHONE })
  await c.submit()
  assert.deepEqual(x.of('RestaurantSelfPay/StaffPay'), [{ id: 9, due: 100, amount: 100 }])
  assert.ok(x.calls.some(k => k[0] === 'Order/WechatPayByOrderPayment/7'))
  assert.deepEqual([params, named(c, 'done')], [['prepay_id=p'], [{ orderId: 5, payMethod: '店员代付', amount: 100 }]])
  pay = 'cancel'
  await c.submit()
  assert.deepEqual(x.of('RestaurantSelfPay/StaffPay')[1], { id: 9, due: 100, amount: 100 })
  assert.deepEqual([named(c, 'done').length, named(c, 'unpaid')], [1, [{ orderId: 5 }]])
})

test('上一笔微信其实付成了：提示已补记，不再拉起付款，也不再收一次', async t => {
  const x = setup(t, () => ({ orderId: 5, settled: 1, remaining: 2 }), { requestPayment() { assert.fail('不能再付一次') } })
  const modals = []
  global.wx.showModal = o => { modals.push(o.content); o.complete({ confirm: true }) }
  for (const method of ['staff', 'cash']) {
    const c = collect({ method, orderId: 5 })
    await c.submit()
    assert.deepEqual([named(c, 'done'), named(c, 'unpaid')], [[{ orderId: 5, payMethod: '微信支付', amount: 1, remaining: 2 }], []])
  }
  assert.deepEqual([x.calls.length, modals[0]], [2, '微信支付 ¥1 已到账，刚刚补记上。这次没有再收款，还差 ¥2。'])
})

test('挂账：姓名电话必填，订单上有的先带出来，填手机号带出会员姓名', async t => {
  const x = setup(t, (action, body) => action.endsWith('FindPayFor') ? { phone: body.phone, memberId: 7, name: body.phone === PHONE ? '张三' : '李四' } : { orderId: 5 })
  const c = collect({ method: 'account', orderId: 5 })
  await c.submit(); c.nameInput(type('王五')); await c.submit()
  assert.deepEqual([x.calls, x.toasts], [[], ['请填写顾客姓名', '请填写正确的顾客手机号']])
  c.nameInput(type('')); c.phoneInput(type(PHONE)); await wait()
  assert.equal(c.data.name, '张三')
  c.phoneInput(type('13900000000')); await wait()
  assert.equal(c.data.name, '李四')
  c.nameInput(type('王五')); c.phoneInput(type(PHONE)); await wait()
  assert.equal(c.data.name, '王五')
  c.memoInput(type(' 月底结 ')); await c.submit()
  assert.deepEqual(x.of('RestaurantSelfPay/MarkOrderOnAccount'), [{ orderId: 5, onAccountName: '王五', phone: PHONE, memo: '月底结' }])
  const known = collect({ method: 'account', sessionId: 9, contactName: '赵六', contactPhone: PHONE })
  await known.submit()
  assert.deepEqual(x.of('RestaurantSelfPay/MarkOnAccount'), [{ id: 9, onAccountName: '赵六', phone: PHONE, memo: '' }])
})

test('自助收款页：选现金等收起二维码、不再盯着扫码，切回微信重新出码', async t => {
  let id = 0
  const x = setup(t, action => action === 'RestaurantSelfPay/Create' ? { id: ++id, code: 'c' + id, qrText: 'q' + id, tablesSelected: true }
    : action === 'RestaurantSelfPay/StaffStatus' ? { stage: 'waiting_scan' } : { orders: [], linkedOrders: [], collectorOnline: false })
  const page = loadPage('pages/restaurant/self_pay_staff/index.js', {})
  t.after(() => page.pause())
  page.onLoad(); page.billInput(type('88'))
  await page.areaTap(tap({ area: '散台' })); await settle()
  assert.ok(page.data.qr)
  await page.channelTap(tap({ channel: 'cash' }))
  assert.deepEqual([page.data.qr, page.data.sessionId, page._timer, id], ['', 1, null, 1])
  // 改了金额：重新准备，仍然不出二维码
  page.billInput(type('99')); await page.billDone()
  assert.deepEqual([page.data.qr, page.data.sessionId, page.data.loading, page._timer], ['', 2, false, null])
  assert.deepEqual(x.of('RestaurantSelfPay/Create').map(b => [b.billAmount, b.payChannel]), [[88, undefined], [99, undefined]])
  // 微信支付弹窗收起会触发 onShow，正在付款时不能重新出码
  page.collectBusy({ detail: { busy: true } }); page.onHide(); page.onShow(); await settle()
  assert.equal(id, 2)
  page.collectBusy({ detail: { busy: false } })
  await page.channelTap(tap({ channel: 'wechat' })); await settle()
  assert.ok(page.data.qr && page._timer)
  page.collectDone({ detail: { orderId: 5, payMethod: '现金', remaining: 20 } })
  page.collectUnpaid({ detail: { orderId: 6 } })
  assert.deepEqual(x.redirects, ['/pages/restaurant/order_detail/index?id=5', '/pages/payment/settle/index?orderId=6'])
  assert.ok(x.toasts.includes('已收，还差 ¥20'))
})

test('订单收款页：收齐了通知页面，没收齐留下接着收，挂账去订单详情；其他业务不变', async t => {
  const x = setup(t, () => ({}))
  let left = 40
  const order = { id: 12, type: '餐饮', order_source: 'restaurant_reception', paying_amount: 100, contact_name: '张三', member: { cell: PHONE } }
  const c = loadComponent('components/order-payment/index.js', { getOrderByStaffPromise: async () => ({ ...order, paying_amount: left, paidAmount: 60 }) }, { orderId: 12 })
  c._renderOrder(order, null)
  assert.deepEqual([c.data.collectContact, c.data.canOnAccount, c.data.othersPayMethods], [{ name: '张三', phone: PHONE }, true, ['POS机刷卡']])
  c.onMethodTap(tap({ method: 'jd' }))
  assert.deepEqual([c.data.payMethod, x.calls], ['jd', []])
  await c.onCollectDone({ detail: { payMethod: '京东收银' } })
  assert.deepEqual([c.events.filter(e => e.name === 'paid').length, c.data.order.paying_amount, c.data.canOnAccount], [0, 40, false])
  left = null
  await c.onCollectDone({ detail: { payMethod: '现金' } })
  assert.equal(c.events.filter(e => e.name === 'paid')[0].detail.payMethod, '现金')
  c.onCollectDone({ detail: { payMethod: '挂账' } })
  assert.deepEqual(x.redirects, ['/pages/restaurant/order_detail/index?id=12'])
  const rent = loadComponent('components/order-payment/index.js', {}, { orderId: 1 })
  rent._renderOrder({ id: 1, type: '租赁', paying_amount: 5 }, null)
  assert.deepEqual(rent.data.othersPayMethods, ['京东收银', 'POS机刷卡', '现金'])
  const wxml = fs.readFileSync(path.join(__dirname, '../components/order-payment/index.wxml'), 'utf8')
  assert.match(wxml, /<block wx:if="\{\{isRestaurant\}\}">[\s\S]*data-method="jd"[\s\S]*data-method="account"/)
})

test('他人代付：勾选不换码；改金额换了新码带过去；换桌清掉；没保存成不显示勾上', async t => {
  let id = 0, fail = false
  const x = setup(t, (action, body) => action === 'RestaurantSelfPay/Create' ? { id: ++id, code: 'c' + id, qrText: 'q' + id, tablesSelected: true, proxyPay: false }
    : action === 'RestaurantSelfPay/SetProxyPay' ? (fail ? '操作失败' : { proxyPay: body.proxyPay })
    : action === 'RestaurantSelfPay/StaffStatus' ? { stage: 'waiting_scan' } : { orders: [], linkedOrders: [], collectorOnline: false })
  const page = loadPage('pages/restaurant/self_pay_staff/index.js', {})
  t.after(() => page.pause())
  page.onLoad(); page.billInput(type('88'))
  await page.areaTap(tap({ area: '散台' })); await settle()
  global.wx.agree = false; await page.proxyTap()
  assert.deepEqual([page.data.proxyPay, page.data.proxyBusy, x.of('RestaurantSelfPay/SetProxyPay')], [false, false, []])
  global.wx.agree = true; await page.proxyTap()
  assert.deepEqual([page.data.proxyPay, id, x.modals], [true, 1, ['标记为他人代付？', '标记为他人代付？']])
  page.billInput(type('99')); await page.billDone()
  assert.deepEqual([page.data.proxyPay, x.of('RestaurantSelfPay/SetProxyPay')], [true, [{ id: 1, proxyPay: true }, { id: 2, proxyPay: true }]])
  page.areaTap(tap({ area: '厅' })); await page.numberTap(tap({ number: 1 }))
  assert.equal(page.data.proxyPay, false)
  fail = true; await page.proxyTap()
  assert.equal(page.data.proxyPay, false)
  assert.equal(x.of('RestaurantSelfPay/SetProxyPay').length, 3)
})

test('订单收款页的他人代付：按后端记的显示，勾选、取消不换码', async t => {
  const x = setup(t, action => action.endsWith('CreateForOrder') ? { id: 3, code: 'c', qrText: 'q', proxyPay: true } : {})
  const c = loadComponent('components/order-payment/index.js', {}, { orderId: 12 })
  c.setData({ order: { id: 12, type: '餐饮', order_source: 'restaurant_reception' } })
  t.after(() => c._stopSelfPayPolling())
  c.onMethodTap(tap({ method: 'alipay' })); await wait()
  assert.equal(c.data.proxyPay, true)
  await c.onProxyPayTap()
  assert.deepEqual(x.modals, []) // 取消不用确认
  assert.deepEqual([c.data.proxyPay, x.of('RestaurantSelfPay/SetProxyPay'), x.of('RestaurantSelfPay/CreateForOrder').length], [false, [{ id: 3, proxyPay: false }], 1])
  global.wx.agree = false; await c.onProxyPayTap()
  assert.deepEqual([c.data.proxyPay, x.modals], [false, ['标记为他人代付？']])
  global.wx.agree = true; await c.onProxyPayTap()
  assert.equal(c.data.proxyPay, true)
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
