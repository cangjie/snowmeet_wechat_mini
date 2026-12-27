// 支付卡片封面：把订单信息画在图上；画不出来退回 logo，不影响发卡片。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle } = require('./reception_harness')
const cover = require('../utils/pay_card_image.js')
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')

const context = () => {
  const ctx = { texts: [], fillRect() {}, scale() {}, measureText: (t) => ({ width: Array.from(t).reduce((n, ch) => n + (ch.charCodeAt(0) > 255 ? 1 : 0.6), 0) * parseInt(ctx.font.replace('bold ', '')) }), fillText: (t) => ctx.texts.push(t) }
  return ctx
}
function env(t, opt) {
  const prev = [global.getApp, global.wx], o = Object.assign({ fail: false, node: true }, opt), drawn = []
  global.getApp = () => ({ globalData: { domainName: 'x.test', member: {} }, loginPromiseNew: Promise.resolve() })
  const canvas = { getContext: () => { const c = context(); drawn.push(c.texts); return c } }
  const query = { in: () => query, select: () => query, fields: () => query, exec: (cb) => setImmediate(() => cb([o.node ? { node: canvas } : null])) }
  global.wx = { createSelectorQuery: () => query, showToast() {},
    canvasToTempFilePath: (a) => o.fail ? a.fail(new Error('x')) : a.success({ tempFilePath: 'wxfile://cover' + drawn.length }) }
  const warn = console.warn; console.warn = () => {}
  t.after(() => { [global.getApp, global.wx] = prev; console.warn = warn })
  return { drawn, o }
}
const base = { shop: '万龙体验中心', code: 'WT_001', biz_date: '2026-12-27T10:00:00' }
const textOf = (info) => { const c = context(); cover.draw(c, info); return c.texts.join('|') }

test('四种订单的封面内容', () => {
  const care = textOf(cover.fromOrder({ ...base, type: '养护', discountAmount: 20, cares: [{ equipment: '双板', brand: 'Atomic/阿', need_wax: 1, common_charge: 80, discount: 20, ticket_code: 'T123' }, { valid: 0, equipment: '单板' }] }, 60))
  for (const s of ['养护订单', '万龙体验中心', 'WT_001', '双板 · Atomic', '热蜡', '已优惠 ¥20.00', '¥60.00']) assert.ok(care.includes(s), s)
  assert.ok(!care.includes('单板') && !care.includes('T123'))
  const rent = textOf(cover.fromOrder({ ...base, type: '租赁', rentals: [{ name: '雪板', guaranty: 500, pricePresets: [{ price: 100, discount: 10 }], rentItems: [{}, {}] }] }, 500))
  for (const s of ['租赁订单', '雪板', '押金 ¥500.00', '日租金 ¥90.00 · 2 件']) assert.ok(rent.includes(s), s)
  const retail = textOf(cover.fromOrder({ ...base, type: '零售', retails: [{ product: { name: '手套' }, deal_price: 40 }] }, 40))
  for (const s of ['零售订单', '手套', '¥40.00']) assert.ok(retail.includes(s), s)
  const food = textOf(cover.fromBill({ tablesText: '卡3', dishes: [{ name: '长寿面', qtyStr: '×2', amountStr: '¥16.00', isGift: true }], lines: [], discounts: [{ name: '餐饮券', amountStr: '-¥5.00' }], paidStr: '', dueStr: '¥11.00' }))
  for (const s of ['餐饮账单', '桌号 卡3', '长寿面（赠）', '×2 ¥16.00', '餐饮券 -¥5.00', '¥11.00']) assert.ok(food.includes(s), s)
})

test('明细多时缩小字号尽量放下，放不下的说明共几项', () => {
  const info = (n) => ({ type: '零售', date: 'd', lines: Array.from({ length: n }, (_, i) => ({ name: '货' + i, right: '¥1' })) })
  assert.ok(textOf(info(7)).includes('货6') && !textOf(info(7)).includes('共'))
  assert.ok(textOf(info(12)).includes('共 12 项'))
})

test('画好了直接用；内容没变不重画；内容变了换新图', async t => {
  const { drawn } = env(t)
  const page = {}, card = { title: 't', path: 'p', imageUrl: 'logo' }
  const a = { type: '零售', amount: 1 }, b = { type: '零售', amount: 2 }
  const first = cover.withCover(page, card, a)
  assert.equal(first.imageUrl, 'logo')
  assert.deepEqual(await first.promise, { ...card, imageUrl: 'wxfile://cover1' })
  assert.equal(cover.withCover(page, card, a).imageUrl, 'wxfile://cover1')
  assert.equal(drawn.length, 1)
  assert.equal((await cover.withCover(page, card, b).promise).imageUrl, 'wxfile://cover2')
})

test('画不出来用 logo，下次再试', async t => {
  const { o } = env(t, { fail: true })
  const page = {}, card = { path: 'p', imageUrl: 'logo' }, info = { type: '养护' }
  assert.deepEqual(await cover.withCover(page, card, info).promise, card)
  o.fail = false; o.node = false
  assert.deepEqual(await cover.withCover(page, card, info).promise, card)
  o.node = true
  assert.match((await cover.withCover(page, card, info).promise).imageUrl, /^wxfile/)
})

test('收款页、付款页发出的卡片带封面', async t => {
  env(t)
  const order = { ...base, type: '零售', retails: [{ product: { name: '手套' }, deal_price: 40 }], payments: [{ id: 7, status: '待支付', amount: 40 }] }
  const settlePage = loadPage('pages/payment/settle/index.js', {})
  settlePage.onPayCard({ detail: { type: '零售', amount: 40, paymentId: 7, order } })
  await settle(); await new Promise(setImmediate)
  const shared = settlePage.onShareAppMessage({ from: 'button', target: { dataset: { card: 'pay' } } })
  assert.match(shared.imageUrl, /^wxfile/); assert.equal(shared.path, '/pages/order/payment_entry?paymentId=7')
  const entry = loadPage('pages/order/payment_entry.js', {})
  entry.setData({ paymentId: 7 }); entry.renderData(order)
  await settle(); await new Promise(setImmediate)
  assert.match(entry.onShareAppMessage().imageUrl, /^wxfile/)
})

test('能发支付卡片的页面都有封面画布', () => {
  for (const f of ['payment/settle/index', 'order/payment_entry', 'order/care_proxy_pay', 'restaurant/self_pay_staff/index', 'restaurant/self_pay_customer/index', 'admin/care/care_order_detail/care_order_detail']) {
    assert.ok(read('pages/' + f + '.wxml').includes('<canvas type="2d" id="' + cover.CANVAS_ID + '"'), f)
    assert.match(read('pages/' + f + '.js'), /cover\.withCover\(/)
  }
})
