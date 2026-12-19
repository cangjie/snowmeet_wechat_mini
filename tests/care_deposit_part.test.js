// 养护混合支付（储值先抵扣一部分，其余走微信 / 支付宝 / 现金）的小程序侧测试。
// 后端接口：Order/PayCareDepositPart、Order/UndoCareDepositPart（见 SnowmeetApi 的 CareDepositPartPaymentTests）。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, loadComponent, settle } = require('./reception_harness')
const part = require('../utils/care_deposit_part.js')
const util = require('../utils/util.js')

function env(t) {
  const prevApp = global.getApp, prevWx = global.wx, prevRequest = util.performWebRequest
  const toasts = []
  const requests = []
  global.getApp = () => ({ globalData: { sessionKey: 'staff', requestPrefix: 'https://example.test/api/' }, loginPromiseNew: Promise.resolve() })
  global.wx = {
    showToast: o => toasts.push(o.title), showLoading() {}, hideLoading() {},
    showModal: o => o.success({ confirm: true }),
    request() {}, navigateTo() {},
  }
  t.after(() => { global.getApp = prevApp; global.wx = prevWx; util.performWebRequest = prevRequest })
  util.performWebRequest = async (url) => { requests.push(url); return {} }
  return { toasts, requests }
}

const deposit = (amount, extra) => Object.assign({ id: 71, pay_method: '储值支付', status: '支付成功', amount, valid: 1 }, extra)
const wechat = (amount, extra) => Object.assign({ id: 72, pay_method: '微信支付', status: '支付成功', amount, valid: 1 }, extra)
// 开单勾了「使用储值」、还没扣款的养护单（应付 230）
const fresh = (patch) => Object.assign({
  id: 50, type: '养护', valid: 1, dealed: 0, closed: 0, recepting: 0, member_id: 9,
  total_amount: 230, paying_amount: 230, pay_with_deposit: true, wechat_unverified: true,
  cares: [{ id: 1 }], payments: [], availablePayments: [], paidAmount: 0,
}, patch)
// 已抵扣储值 100、还差 130 的单（后端把 pay_with_deposit 置 false、paying_amount 置为剩余）
const deducted = (patch) => fresh(Object.assign({
  paying_amount: 130, pay_with_deposit: false, paidAmount: 100,
  availablePayments: [deposit(100)], payments: [deposit(100)],
}, patch))

// ───────────── 纯函数 ─────────────

test('储值怎么用：余额够付整单 / 不够先扣光余额 / 没余额', () => {
  assert.deepEqual(part.splitDeposit(300, 230), { mode: 'full', deposit: 230, rest: 0 })
  assert.deepEqual(part.splitDeposit(230, 230), { mode: 'full', deposit: 230, rest: 0 })
  assert.deepEqual(part.splitDeposit(100, 230), { mode: 'part', deposit: 100, rest: 130 })
  assert.deepEqual(part.splitDeposit(0, 230), { mode: 'none', deposit: 0, rest: 230 })
  assert.deepEqual(part.splitDeposit(100, 0), { mode: 'none', deposit: 0, rest: 0 })
  // 余额带不足一分的零头：向下取到分，剩余按分算
  assert.deepEqual(part.splitDeposit(99.999, 230.5), { mode: 'part', deposit: 99.99, rest: 130.51 })
})

test('开单页提示只在勾了储值且余额不够整单时出现', () => {
  assert.equal(part.depositHint(true, 100, 230), '储值余额不足整单，储值抵扣 ¥100.00，其余 ¥130.00 另付')
  assert.equal(part.depositHint(false, 100, 230), '')
  assert.equal(part.depositHint(true, 300, 230), '')
  assert.equal(part.depositHint(true, 0, 230), '')
  assert.equal(part.depositHint(true, 100, 0), '')
})

test('已抵扣储值的状态：能不能撤销、剩多少', () => {
  assert.deepEqual(part.depositPartState(deducted()), { deducted: true, canUndo: true, deposit: 100, rest: 130 })
  // 剩下的已经收了一部分现金：不能撤销（后端也拒绝）
  assert.equal(part.depositPartState(deducted({ availablePayments: [deposit(100), wechat(50, { pay_method: '现金' })] })).canUndo, false)
  // 没抵扣 / 已生效 / 已关闭 / 非养护 / 含卡订单：不是这个状态
  assert.equal(part.depositPartState(fresh()).deducted, false)
  assert.equal(part.depositPartState(deducted({ dealed: 1 })).deducted, false)
  assert.equal(part.depositPartState(deducted({ closed: 1 })).deducted, false)
  assert.equal(part.depositPartState(deducted({ type: '租赁' })).deducted, false)
  assert.equal(part.depositPartState(deducted({ careCardSale: { retailOrderId: 1 } })).deducted, false)
  // 储值那笔没成功（待支付 / 失败）不算已抵扣
  assert.equal(part.depositPartState(deducted({ availablePayments: [deposit(100, { status: '待支付' })] })).deducted, false)
})

test('退款按顺序分摊：储值放最后，其余保持原顺序', () => {
  const list = [deposit(100, { id: 1 }), wechat(130, { id: 2 }), wechat(20, { id: 3, pay_method: '支付宝' })]
  assert.deepEqual(part.orderPaymentsForRefund(list).map(p => p.id), [2, 3, 1])
  assert.deepEqual(part.orderPaymentsForRefund([wechat(1, { id: 5 }), wechat(1, { id: 4 })]).map(p => p.id), [5, 4])
  assert.deepEqual(part.orderPaymentsForRefund(null), [])
})

test('接口地址：储值抵扣带金额，撤销只带订单号', async t => {
  const { requests } = env(t)
  await part.payPartPromise(50, 100, 'staff key')
  await part.undoPartPromise(50, 'staff key')
  assert.equal(requests[0], 'https://example.test/api/Order/PayCareDepositPart/50?amount=100.00&sessionKey=staff%20key')
  assert.equal(requests[1], 'https://example.test/api/Order/UndoCareDepositPart/50?sessionKey=staff%20key')
})

// ───────────── 结算页组件 ─────────────

function paymentComponent(order, fake) {
  const state = { order, balance: 100, balanceCalls: 0 }
  const component = loadComponent('components/order-payment/index.js', Object.assign({
    getOrderByStaffPromise: async () => state.order,
    getMemberAssetsByStaffPromise: async (memberId) => {
      state.balanceCalls++
      assert.equal(memberId, 9)
      if (state.balance == null) throw new Error('查不到')
      return { depositTotal: state.balance }
    },
    getWechatVerifyStatusPromise: async () => ({ verified: true }),
    cancelPayingPromise: async () => ({}),
  }, fake || {}), { orderId: 50 })
  component.initWebSocket = () => {}
  component.startStatusPolling = () => {}
  component.closeSocket = () => {}
  return { component, state }
}

test('结算页：储值余额不够整单，先出「储值抵扣」，不出收款方式', async t => {
  env(t)
  const { component } = paymentComponent(fresh())
  component.loadOrder(); await settle()
  assert.equal(component.data.careDepositPart, true)
  assert.equal(component.data.careWriteoff, false)
  assert.equal(component.data.depositPartAmount, 100)
  assert.equal(component.data.depositPartAmountStr, '¥100.00')
  assert.equal(component.data.depositRestStr, '¥130.00')
  assert.equal(component.data.careDepositDeducted, false)
})

test('结算页：余额够付整单，仍是原来的整单储值扣款', async t => {
  env(t)
  const { component, state } = paymentComponent(fresh())
  state.balance = 500
  component.loadOrder(); await settle()
  assert.equal(component.data.careWriteoff, true)
  assert.equal(component.data.careDepositPart, false)
})

test('结算页：查不到余额时保持原来的整单储值扣款（扣款时后端仍会校验余额）', async t => {
  env(t)
  const { component, state } = paymentComponent(fresh())
  state.balance = null
  component.loadOrder(); await settle()
  assert.equal(component.data.careWriteoff, true)
  assert.equal(component.data.careDepositPart, false)
})

test('结算页：没勾储值的养护单不查余额，照常出收款方式', async t => {
  env(t)
  const { component, state } = paymentComponent(fresh({ pay_with_deposit: false }))
  component.loadOrder(); await settle()
  assert.equal(state.balanceCalls, 0)
  assert.equal(component.data.careWriteoff, false)
  assert.equal(component.data.careDepositPart, false)
})

test('结算页：已核验本人时点「储值抵扣」，按余额金额调接口，成功后重新拉单', async t => {
  const { requests, toasts } = env(t)
  const { component, state } = paymentComponent(fresh())
  component.loadOrder(); await settle()
  // 服务端抵扣后订单变成「已用储值 100、还需支付 130」
  util.performWebRequest = async (url) => { requests.push(url); state.order = deducted(); return state.order }
  component.onDepositPartTap(); await settle()
  assert.deepEqual(requests, ['https://example.test/api/Order/PayCareDepositPart/50?amount=100.00&sessionKey=staff'])
  assert.ok(toasts.includes('已抵扣储值，请收取剩余款项'))
  // 重新拉单后：不再是储值抵扣界面，改显示已用储值 + 剩余应付，正常出收款方式
  assert.equal(component.data.careDepositPart, false)
  assert.equal(component.data.careWriteoff, false)
  assert.equal(component.data.careDepositDeducted, true)
  assert.equal(component.data.depositDeductedStr, '¥100.00')
  assert.equal(component.data.depositRestStr, '¥130.00')
  assert.equal(component.data.payingAmountStr, '¥130.00')
  assert.equal(component.data.canUndoDepositPart, true)
})

test('结算页：没核验本人时先弹核验码，不直接扣；核验通过后才扣', async t => {
  const { requests } = env(t)
  const { component, state } = paymentComponent(fresh({ wechat_unverified: false }))
  t.after(() => component._stopVerifyPolling())
  component.loadOrder(); await settle()
  component.onDepositPartTap(); await settle()
  assert.equal(component.data._verifyShow, true)
  assert.deepEqual(requests.filter(u => u.includes('PayCareDepositPart')), [])
  // 顾客扫码核验后，轮询发现已核验 → 自动扣储值
  util.performWebRequest = async (url) => { requests.push(url); state.order = deducted(); return state.order }
  await new Promise(r => setTimeout(r, 2100))
  await settle()
  assert.equal(requests.filter(u => u.includes('PayCareDepositPart')).length, 1)
  assert.equal(component.data._verifyShow, false)
})

test('结算页：扣款失败也重新拉单，防止请求超时但服务端已扣；连点只发一次', async t => {
  const { requests } = env(t)
  let loads = 0
  const { component, state } = paymentComponent(fresh(), { getOrderByStaffPromise: async () => { loads++; return state.order } })
  component.loadOrder(); await settle()
  assert.equal(loads, 1)
  util.performWebRequest = async (url) => { requests.push(url); throw new Error('网络不通') }
  component.onDepositPartTap(); component.onDepositPartTap(); await settle()
  assert.equal(requests.length, 1)
  assert.equal(loads, 2)
  assert.equal(component.data.depositBusy, false)
})

test('结算页：撤销储值抵扣，确认后调接口、清掉旧二维码并重新拉单', async t => {
  const { requests, toasts } = env(t)
  const { component, state } = paymentComponent(deducted(), {})
  state.order = deducted()
  component.loadOrder(); await settle()
  assert.equal(component.data.canUndoDepositPart, true)
  component.setData({ payMethod: 'wechat', qrCodeUrl: 'data:image/png;base64,AAA', paymentId: 99 })
  util.performWebRequest = async (url) => { requests.push(url); state.order = fresh(); return state.order }
  component.onUndoDepositPart(); await settle()
  assert.deepEqual(requests, ['https://example.test/api/Order/UndoCareDepositPart/50?sessionKey=staff'])
  assert.ok(toasts.includes('已撤销，储值已退回'))
  assert.equal(component.data.payMethod, '')
  assert.equal(component.data.qrCodeUrl, '')
  assert.equal(component.data.paymentId, null)
  assert.equal(component.data.careDepositDeducted, false)
  assert.equal(component.data.careDepositPart, true)
})

test('结算页：取消撤销确认框不请求；剩余款已收了一部分时不出撤销入口', async t => {
  const { requests } = env(t)
  const { component, state } = paymentComponent(deducted())
  component.loadOrder(); await settle()
  global.wx.showModal = o => o.success({ confirm: false })
  component.onUndoDepositPart(); await settle()
  assert.deepEqual(requests, [])
  state.order = deducted({ availablePayments: [deposit(100), wechat(50, { id: 73, pay_method: '现金' })] })
  component.loadOrder(); await settle()
  assert.equal(component.data.careDepositDeducted, true)
  assert.equal(component.data.canUndoDepositPart, false)
})

test('结算页模板：储值抵扣界面出现时隐藏收款方式，已抵扣后显示提示条和撤销入口', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'components/order-payment/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{careDepositPart\}\}"[\s\S]*?bindtap="onDepositPartTap"/)
  assert.match(wxml, /wx:if="\{\{!isZeroAmount && !careWriteoff && !careDepositPart\}\}" class="pay-list"/)
  assert.match(wxml, /!careDepositPart && payMethod === 'other'/)
  assert.match(wxml, /已用储值 \{\{depositDeductedStr\}\}，还需支付 \{\{depositRestStr\}\}/)
  assert.match(wxml, /wx:if="\{\{canUndoDepositPart\}\}"[^>]*bindtap="onUndoDepositPart"/)
})

// ───────────── 养护详情页 ─────────────

function detailPage() {
  const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {})
  page._collectRunning = () => {}
  page.loadOrder = () => {}
  return page
}

test('详情页：已抵扣储值、还差一部分时，显示「去收款」和撤销入口，但不能改单、不能直接关单', t => {
  env(t)
  const page = detailPage()
  page.renderOrder(deducted())
  const pay = page.data.payment
  assert.equal(pay.showGoPay, true)
  assert.equal(pay.goPayLabel, '去收款 ¥130.00')
  assert.equal(pay.canUndoDepositPart, true)
  assert.equal(pay.canModifyOrder, false)
  assert.equal(pay.canCloseOrder, false)
  assert.equal(pay.depositPartTip, '已用储值 ¥100.00，还需收款 ¥130.00')
})

test('详情页：剩余款已收了一部分，不能撤销但仍显示去收款；没抵扣过的单不受影响', t => {
  env(t)
  const page = detailPage()
  page.renderOrder(deducted({ availablePayments: [deposit(100), wechat(50, { id: 73, pay_method: '现金' })], paying_amount: 80 }))
  assert.equal(page.data.payment.showGoPay, true)
  assert.equal(page.data.payment.canUndoDepositPart, false)
  page.renderOrder(fresh({ pay_with_deposit: false }))
  assert.equal(page.data.payment.canUndoDepositPart, false)
  assert.equal(page.data.payment.depositPartTip, '')
  assert.equal(page.data.payment.canCloseOrder, true)
  assert.equal(page.data.payment.canModifyOrder, true)
})

test('详情页：撤销储值抵扣确认后调接口并刷新；取消则不请求', async t => {
  const { requests, toasts } = env(t)
  const page = detailPage()
  let refreshed = 0
  page.loadOrder = () => { refreshed++ }
  page.renderOrder(deducted())
  global.wx.showModal = o => o.success({ confirm: false })
  page.onUndoDepositPart(); await settle()
  assert.deepEqual(requests, [])
  global.wx.showModal = o => o.success({ confirm: true })
  page.onUndoDepositPart(); page.onUndoDepositPart(); await settle()
  assert.deepEqual(requests, ['https://example.test/api/Order/UndoCareDepositPart/50?sessionKey=staff'])
  assert.equal(refreshed, 1)
  assert.ok(toasts.includes('已撤销，储值已退回'))
})

test('详情页：混合支付订单的退款，先退微信 / 现金，剩下的才退储值', t => {
  env(t)
  const page = detailPage()
  const order = fresh({
    dealed: 1, pay_with_deposit: false, paying_amount: 0, paidAmount: 230,
    availablePayments: [
      deposit(100, { id: 1, unRefundedAmount: 100 }),
      wechat(130, { id: 2, unRefundedAmount: 130 }),
    ],
  })
  // 部分退款 150：先退微信 130，再退储值 20
  assert.deepEqual(page._buildRefundPayload(order, 150, '顾客取消').map(r => [r.payment_id, r.amount]), [[2, 130], [1, 20]])
  // 退款不超过微信部分：只退微信，储值不动
  assert.deepEqual(page._buildRefundPayload(order, 100, '顾客取消').map(r => [r.payment_id, r.amount]), [[2, 100]])
  // 全额退款：两笔都退
  assert.deepEqual(page._buildRefundPayload(order, 230, '顾客取消').map(r => [r.payment_id, r.amount]), [[2, 130], [1, 100]])
  // 纯储值订单：照旧只有一笔
  const only = fresh({ dealed: 1, availablePayments: [deposit(230, { id: 1, unRefundedAmount: 230 })] })
  assert.deepEqual(page._buildRefundPayload(only, 50, 'x').map(r => [r.payment_id, r.amount]), [[1, 50]])
})

test('详情页：混合支付订单退款弹窗说明储值部分自动退回储值账户', t => {
  env(t)
  const page = detailPage()
  page.renderOrder(fresh({
    dealed: 1, pay_with_deposit: false, paying_amount: 0, paidAmount: 230,
    availablePayments: [deposit(100, { id: 1 }), wechat(130, { id: 2 })],
  }))
  assert.match(page.data.payment.depositRefundTip, /先退微信.*剩下的退回会员储值账户/)
  page.renderOrder(fresh({ dealed: 1, availablePayments: [wechat(230, { id: 2 })] }))
  assert.equal(page.data.payment.depositRefundTip, '')
  page.renderOrder(fresh({ dealed: 1, availablePayments: [deposit(230, { id: 1 })] }))
  assert.equal(page.data.payment.depositRefundTip, '')
})

// ───────────── 开单页 ─────────────

function reception(t) {
  env(t)
  const form = loadComponent('components/reception/care_recept_form/care_recept_form.js', {
    getMemberAssetsByStaffPromise: async () => ({ depositTotal: 100 }),
  }, {})
  return form
}

test('开单页：勾了储值且余额不够整单，显示「储值抵扣 ¥X，其余 ¥Y 另付」；不勾或余额够就不显示', async t => {
  const form = reception(t)
  form.setData({ hasDeposit: true, depositBalance: 100, summary: { count: 1, totalLabel: '230.00', canCheckout: true } })
  form.onToggleUseDeposit()
  assert.equal(form.data.useDeposit, true)
  assert.equal(form.data.depositHint, '储值余额不足整单，储值抵扣 ¥100.00，其余 ¥130.00 另付')
  form.onToggleUseDeposit()
  assert.equal(form.data.depositHint, '')
  form.setData({ depositBalance: 500 })
  form.onToggleUseDeposit()
  assert.equal(form.data.depositHint, '')
})

test('开单页模板：提示行跟随储值栏，只在有提示时显示', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'components/reception/care_recept_form/care_recept_form.wxml'), 'utf8')
  assert.match(wxml, /wx:if="\{\{hasDeposit && !hasCardSelection && depositHint\}\}" class="deposit-hint">\{\{depositHint\}\}/)
})
