// 美团账单组件：分类小计、收起展开、赠菜和填入应收事件；各页面用的是同一个组件
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadComponent, tap } = require('./reception_harness.js')
const { formatMeituanOrder } = require('../utils/restaurant_order.js')

const bill = dishes => formatMeituanOrder({ orderNo: 'M1', status: 200, amount: 1, receivable: 88.5, dishes })
function card(b, giftedKeys = {}) {
  const c = loadComponent('pages/restaurant/meituan_bill/index.js', {}, {})
  Object.assign(c.data, { bill: b, giftedKeys })
  c.render()
  return c
}
const DISHES = [
  { name: '牛腩', totalPrice: 58.1, categoryName: '炒菜' },
  { name: '可乐', totalPrice: 6, categoryName: '饮料', noRateDiscount: true },
  { name: '茄子', totalPrice: 30.2, categoryName: '炒菜' },
  { name: '雪碧', totalPrice: 6, categoryName: '饮料', noRateDiscount: true, isReturned: true },
  { name: '小菜', totalPrice: 9, categoryName: '炒菜', isGift: true }]
const sums = c => c.data.groups.map(g => [g.name, g.amountStr, g.noRate, g.dishes.map(d => d.name).join()])

test('按分类小计：退菜、赠菜不算', () => {
  assert.deepEqual(sums(card(bill(DISHES))), [['炒菜', '¥88.30', false, '牛腩,茄子,小菜'], ['饮料', '¥6.00', true, '可乐,雪碧']])
  const c = card(bill(DISHES), { 'M1:2': true, 'M2:0': true })
  assert.equal(c.data.groups[0].amountStr, '¥58.10')
  assert.deepEqual(c.data.groups[0].dishes.map(d => [d.gifted, d.canGift]), [[false, true], [true, true], [false, false]])
})

test('部分菜没有分类的归到未分类；整单都没有分类时不显示组名', () => {
  assert.deepEqual(sums(card(bill([{ name: 'A', totalPrice: 1, categoryName: '炒菜' }, { name: 'B', totalPrice: 2 }]))).map(x => x.slice(0, 2)), [['炒菜', '¥1.00'], ['未分类', '¥2.00']])
  const plain = card(bill([{ name: 'A', totalPrice: 1 }, { name: 'B', totalPrice: 2 }]))
  assert.equal(plain.data.groups.length, 1); assert.equal(plain.data.groups[0].name, '')
  assert.deepEqual(card(null).data.groups, [])
})

test('收起展开；赠菜、填入应收交给页面', () => {
  const fixed = card(bill(DISHES)); fixed.data.foldable = false; fixed.toggle(); assert.equal(fixed.data.collapsed, false)
  const c = card(bill(DISHES)); c.data.foldable = true
  assert.equal(c.data.collapsed, false); c.toggle(); c.render(); assert.equal(c.data.collapsed, true); c.toggle(); assert.equal(c.data.collapsed, false)
  c.giftTap(tap({ idx: 2, name: '茄子', price: 30.2 })); c.fillTap()
  assert.deepEqual(c.events, [{ name: 'gift', detail: { orderNo: 'M1', idx: 2, name: '茄子', price: 30.2 } }, { name: 'fill', detail: { orderNo: 'M1', amount: '88.5' } }])
})

test('三个页面都用这个组件，页面里不再各写一份菜品明细', () => {
  for (const [page, count] of [['order_detail', 2], ['self_pay_staff', 1], ['order_list', 1]]) {
    const root = path.join(__dirname, '../pages/restaurant', page)
    const wxml = fs.readFileSync(root + '/index.wxml', 'utf8')
    assert.equal(wxml.split('<meituan-bill').length - 1, count)
    assert.doesNotMatch(wxml, /菜品明细/)
    const used = JSON.parse(fs.readFileSync(root + '/index.json', 'utf8')).usingComponents
    for (const name of ['meituan-bill', 'discount-table'].filter(n => wxml.includes('<' + n))) assert.ok(fs.existsSync(path.join(__dirname, '..', used[name] + '.wxml')))
  }
})

test('分类按凉菜、炒菜、烧烤、酒水、饮料、咖啡、特调饮品排，其余按出现顺序排在最后', () => {
  const names = ['主食', '特调饮品', '咖啡', '饮料', '酒水', '热卤', '烧烤', '炒菜', '凉菜', '']
  const b = bill(names.map((c, i) => ({ name: '菜' + i, totalPrice: 1, categoryName: c })))
  assert.deepEqual(card(b).data.groups.map(g => g.name),
    ['凉菜', '炒菜', '烧烤', '酒水', '饮料', '咖啡', '特调饮品', '主食', '热卤', '未分类'])
  assert.deepEqual(b.dishes.map(d => d.idx), [8, 7, 6, 4, 3, 2, 1, 0, 5, 9])
})

test('操作日志按后端给的顺序显示；没有日志时退回下单、结账两行', () => {
  const b = formatMeituanOrder({ orderNo: 'M1', status: 300, orderTime: '2026-12-24 18:24', checkoutTime: '2026-12-24 20:24', operations: [
    { time: '2026-12-24 18:24:18', name: '顾客下单', detail: '' }, { time: '2026-12-24 20:23:39', name: '微信支付成功', detail: '¥240.00' }] })
  assert.deepEqual(b.operations.map(o => [o.timeStr, o.name, o.detail]), [['12-24 18:24:18', '顾客下单', ''], ['12-24 20:23:39', '微信支付成功', '¥240.00']])
  assert.deepEqual(formatMeituanOrder({ orderNo: 'M2' }).operations, [])
  const wxml = fs.readFileSync(path.join(__dirname, '../pages/restaurant/meituan_bill/index.wxml'), 'utf8')
  assert.match(wxml, /wx:if="{{bill\.operations\.length}}"[\s\S]*<block wx:else>[\s\S]*bill\.orderTimeStr[\s\S]*bill\.checkoutTimeStr/)
})
