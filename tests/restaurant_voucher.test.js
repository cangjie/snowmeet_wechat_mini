const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle, tap } = require('./reception_harness.js')

const page_file = 'pages/restaurant/order_detail/index.js'
const order = () => ({ id: 55, type: '餐饮', code: 'QJ_CY_261208_00001', dealed: 1, restaurantInfo: {}, availablePayments: [] })
const line = (id, extra) => Object.assign({ id, table_no: 'A' + (id - 10), amount: 80, discount_amount: 0, payment_state: '已支付', is_original: id === 11 }, extra)
const voucher = (extra) => Object.assign({ code: '900001', name: '多呆一会儿吧餐券', holderName: '阿雪', holderCellTail: '1003', expireDate: '2027-04-01T00:00:00' }, extra)
const redeemedRow = (extra) => Object.assign({ id: 7, lineId: 11, code: '900001', holderName: '阿雪', holderCellTail: '1003', staffName: '店员甲', time: '2026-12-08T19:05:00', memo: '招牌奶茶' }, extra)
const state = (extra) => Object.assign({ canRedeem: true, blockReason: null, redeemed: [], memberVouchers: [] }, extra)

function setup(t) {
  const env = { toasts: [], modals: [], scan: '900002', confirm: true }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { title_level: 100 } } })
  global.wx = {
    showToast: x => env.toasts.push(x.title), navigateTo: () => {},
    showModal: x => { env.modals.push(x.content); x.success({ confirm: env.confirm }) },
    scanCode: x => env.scan ? x.success({ result: env.scan }) : x.fail({ errMsg: 'scanCode:fail cancel' })
  }
  t.after(() => { delete global.wx; delete global.getApp })
  return env
}

function open(fake) {
  const page = loadPage(page_file, Object.assign({ getOrderByStaffPromise: async () => order(), getRestaurantLinesPromise: async () => [line(11), line(12)] }, fake))
  return page.onLoad({ id: '55' }).then(() => page)
}

test('已核销的券挂在各自的餐饮明细下，一条明细可以有多张', async t => {
  setup(t)
  const page = await open({ getRestaurantVouchersPromise: async () => state({
    redeemed: [redeemedRow(), redeemedRow({ id: 8, code: '900003' }), redeemedRow({ id: 9, lineId: 12, code: '900004' })],
    memberVouchers: [voucher({ code: '900009', holderCellTail: '' })] }) })
  const { byLine } = page.data.vouchers
  assert.deepEqual(byLine[11].map(row => row.code), ['900001', '900003'])
  assert.deepEqual(byLine[12].map(row => row.code), ['900004'])
  assert.equal(byLine[11][0].holderStr, '阿雪 · 手机尾号 1003')
  assert.equal(byLine[11][0].timeStr, '2026-12-08 19:05')
  assert.equal(page.data.vouchers.own.holderStr, '阿雪 · 未验证手机号')
})

test('旧后端没有餐券接口时订单和明细照常显示，核销入口隐藏', async t => {
  setup(t)
  const page = await open({ getRestaurantVouchersPromise: async () => { throw '404' } })
  assert.equal(page.data.order.id, 55)
  assert.equal(page.data.restaurantLines.length, 2)
  assert.equal(page.data.vouchers, null)
})

test('订单不能核销或明细不在本单时，不扫码也不弹确认框', async t => {
  setup(t)
  let checks = 0, canRedeem = false
  const page = await open({
    getRestaurantVouchersPromise: async () => state({ canRedeem, memberVouchers: [voucher()] }),
    checkRestaurantVoucherPromise: async () => { checks++; return voucher() }
  })
  await page.onScanVoucher(tap({ line: 11 }))
  page.onRedeemOwn(tap({ line: 11 }))
  canRedeem = true
  await page.loadVouchers()
  await page.onScanVoucher(tap({ line: 99 }))
  page.onRedeemOwn(tap({ line: 99 }))
  assert.equal(checks, 0)
  assert.equal(page.data.voucherPopup.show, false)
})

test('扫同桌的券：先核对持券人，确认后才核销，连点只核销一次', async t => {
  const env = setup(t)
  const checks = [], redeems = []
  const page = await open({
    getRestaurantVouchersPromise: async () => state(),
    checkRestaurantVoucherPromise: async (...args) => { checks.push(args); return voucher({ code: '900002', holderName: '小北' }) },
    redeemRestaurantVoucherPromise: async (...args) => { redeems.push(args); await settle(); return state({ redeemed: [redeemedRow({ lineId: 12, code: '900002' })] }) }
  })
  await page.onScanVoucher(tap({ line: 12 }))
  assert.deepEqual(checks, [[55, 12, '900002', 'sk']])
  assert.equal(redeems.length, 0)
  assert.equal(page.data.voucherPopup.show, true)
  assert.equal(page.data.voucherPopup.holderName, '小北')
  assert.equal(page.data.voucherPopup.expireStr, '2027-04-01')
  assert.match(page.data.voucherPopup.lineStr, /^追加 · A2 · /)
  page.onVoucherMemo({ detail: { value: ' 招牌奶茶 ' } })
  await Promise.all([page.onConfirmVoucher(), page.onConfirmVoucher()])
  assert.deepEqual(redeems, [[55, 12, '900002', '招牌奶茶', 'sk']])
  assert.equal(page.data.voucherPopup.show, false)
  assert.equal(page.data.vouchers.byLine[12][0].code, '900002')
  assert.deepEqual(env.toasts, ['已核销'])
})

test('取消扫码或这张券不能核销时不弹确认框', async t => {
  const env = setup(t)
  let checks = 0
  const page = await open({
    getRestaurantVouchersPromise: async () => state(),
    checkRestaurantVoucherPromise: async () => { checks++; throw '这张券已经使用过' }
  })
  env.scan = ''
  await page.onScanVoucher(tap({ line: 11 }))
  assert.equal(checks, 0)
  env.scan = '900002'
  await page.onScanVoucher(tap({ line: 11 }))
  assert.equal(checks, 1)
  assert.equal(page.data.voucherPopup.show, false)
  assert.equal(page.data.voucherScanning, false)
})

test('核销本人券同样要经过确认框；核销失败时刷新券状态', async t => {
  setup(t)
  let loads = 0
  const redeems = []
  const page = await open({
    getRestaurantVouchersPromise: async () => { loads++; return state({ memberVouchers: loads === 1 ? [voucher()] : [] }) },
    redeemRestaurantVoucherPromise: async (...args) => { redeems.push(args); throw '这张券已经使用过' }
  })
  page.onRedeemOwn(tap({ line: 11 }))
  assert.equal(redeems.length, 0)
  assert.equal(page.data.voucherPopup.code, '900001')
  await page.onConfirmVoucher()
  assert.deepEqual(redeems, [[55, 11, '900001', '', 'sk']])
  assert.equal(page.data.voucherPopup.show, false)
  assert.equal(page.data.voucherPopup.busy, false)
  assert.equal(page.data.vouchers.own, null)
})

test('撤销核销要先确认', async t => {
  const env = setup(t)
  const revokes = []
  const page = await open({
    getRestaurantVouchersPromise: async () => state({ redeemed: [redeemedRow()] }),
    revokeRestaurantVoucherPromise: async (...args) => { revokes.push(args); return state() }
  })
  env.confirm = false
  await page.onRevokeVoucher(tap({ id: 7 }))
  assert.equal(revokes.length, 0)
  env.confirm = true
  await page.onRevokeVoucher(tap({ id: 7 }))
  assert.deepEqual(revokes, [[55, 7, 'sk']])
  assert.equal(page.data.vouchers.redeemed.length, 0)
  assert.match(env.modals[0], /900001/)
})

test('非招待的 0 元单没有付款记录时，支付日期时间用结账时间', t => {
  setup(t)
  const { display } = require('../utils/restaurant_order.js')
  const free = display({ id: 56, type: '餐饮', dealed: 1, totalCharge: 0, restaurantInfo: { checkout_time: '2026-12-08T20:15:00' }, availablePayments: [] })
  assert.notEqual(free.paidDateStr, '--')
  assert.match(free.paidTimeStr, /^20:15/)
  const unpaid = display({ id: 57, type: '餐饮', dealed: 0, totalCharge: 30, restaurantInfo: {}, availablePayments: [] })
  assert.equal(unpaid.paidDateStr, '--')
})

test('本人有多张可用餐券时显示数量，核销一张后仍可继续核销下一张', async t => {
  setup(t)
  let step = 0
  const page = await open({
    getRestaurantVouchersPromise: async () => step === 0
      ? state({ memberVouchers: [voucher({ code: '900001' }), voucher({ code: '900002' })] })
      : state({ redeemed: [redeemedRow({ code: '900001' })], memberVouchers: [voucher({ code: '900002' })] }),
    redeemRestaurantVoucherPromise: async () => {
      step = 1
      return state({ redeemed: [redeemedRow({ code: '900001' })], memberVouchers: [voucher({ code: '900002' })] })
    }
  })
  assert.equal(page.data.vouchers.ownCount, 2)
  assert.equal(page.data.vouchers.own.code, '900001')
  page.onRedeemOwn(tap({ line: 11 }))
  await page.onConfirmVoucher()
  assert.equal(page.data.vouchers.ownCount, 1)
  assert.equal(page.data.vouchers.own.code, '900002')
  assert.equal(page.data.vouchers.byLine[11].length, 1)
})
