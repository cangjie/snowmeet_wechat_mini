// 餐饮订单列表的菜品汇总：页面上的订单，按分类、菜品合计数量和金额
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage } = require('./reception_harness.js')
const { formatMeituanOrder, summarizeDishes } = require('../utils/restaurant_order.js')

const mt = (orderNo, dishes) => ({ orderNo, status: 300, dishes })
const A = mt('A', [{ name: '可乐', count: 2, unit: '罐', totalPrice: 12, categoryName: '饮料' }, { name: '牛腩', count: 1, unit: '份', totalPrice: 58.1, categoryName: '炒菜' },
  { name: '茄子', count: 1, unit: '份', totalPrice: 48, categoryName: '炒菜', isReturned: true }])
const B = mt('B', [{ name: '牛腩', count: 2, unit: '份', totalPrice: 116.2, categoryName: '炒菜' }, { name: '可乐', count: 1, unit: '罐', totalPrice: 6, categoryName: '饮料', isGift: true },
  { name: '牛腩', count: 1, unit: '份', specs: '小份', totalPrice: 30, categoryName: '炒菜' }, { name: '羊肉', count: 1.5, unit: '斤', totalPrice: 90 }])

test('按分类和菜品合计：退菜不算，赠菜只算数量，规格分开，同一张美团单只算一次', () => {
  const r = summarizeDishes([A, B, A].map(formatMeituanOrder))
  assert.deepEqual(r.categories.map(c => [c.name, c.countStr, c.amountStr, c.rows.map(d => [d.name + d.specs, d.countStr, d.giftStr, d.amountStr].join(' '))]), [
    ['炒菜', '4', '¥204.30', ['牛腩 3份  ¥174.30', '牛腩小份 1份  ¥30.00']],
    ['饮料', '3', '¥12.00', ['可乐 3罐 赠1 ¥12.00']],
    ['未分类', '1.5', '¥90.00', ['羊肉 1.5斤  ¥90.00']]])
  assert.deepEqual([r.orderCount, r.countStr, r.amountStr], [2, '8.5', '¥306.30'])
})

test('分类按凉菜、炒菜、烧烤、酒水、饮料、咖啡、特调饮品排，其余排后面；分类里的菜按份数从多到少', () => {
  const d = (name, count, totalPrice, categoryName) => ({ name, count, unit: '份', totalPrice, categoryName })
  const r = summarizeDishes([formatMeituanOrder(mt('C', [d('米饭', 5, 25, '主食'), d('咖啡', 1, 30, '咖啡'), d('烤串', 1, 4, '烧烤'),
    d('鸡翅', 1, 68, '炒菜'), d('茄子', 3, 138, '炒菜'), d('空心菜', 2, 64, '炒菜'), d('银鱼', 2, 116, '炒菜'), d('毛豆', 1, 15, '凉菜')]))])
  assert.deepEqual(r.categories.map(c => [c.name, c.rows.map(x => x.name).join()]),
    [['凉菜', '毛豆'], ['炒菜', '茄子,银鱼,空心菜,鸡翅'], ['烧烤', '烤串'], ['咖啡', '咖啡'], ['主食', '米饭']])
})

test('美团单位里带容量（250ml/盒）时拆成规格和单位，数量不和容量粘在一起', () => {
  const d = (name, count, unit, specs = '') => ({ name, count, unit, specs, totalPrice: 6 * count, categoryName: '饮料' })
  const bill = formatMeituanOrder(mt('D', [d('柠檬茶', 23, '250ml/盒'), d('果汁', 5, '270g/瓶'), d('啤酒', 1, '330ml/听', '冰'), d('可乐', 2, '听')]))
  assert.deepEqual(bill.dishes.map(x => [x.specs, x.unit, x.qtyStr]),
    [['250ml', '盒', '×23盒'], ['270g', '瓶', '×5瓶'], ['冰 330ml', '听', '×1听'], ['', '听', '×2听']])
  const r = summarizeDishes([bill])
  assert.deepEqual(r.categories[0].rows.map(x => [x.name + ' ' + x.specs, x.countStr]),
    [['柠檬茶 250ml', '23盒'], ['果汁 270g', '5瓶'], ['可乐 ', '2听'], ['啤酒 冰 330ml', '1听']])
})

// orders 是整个查询结果，假后端按页返回
function listPage(t, orders, fetch) {
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk' } })
  global.wx = { showToast() {}, navigateTo() {} }
  t.after(() => { delete global.wx; delete global.getApp })
  const calls = [], queries = [], state = { broken: false }
  const page = loadPage('pages/restaurant/order_list/index.js', {
    getRestaurantMeituanOrdersPromise: async id => { calls.push(id); return fetch(id) },
    getRentOrdersByStaffPagedPromise: async (...args) => {
      const [index, size] = args.slice(25, 27)
      queries.push({ index, size, isTest: args[8] })
      if (state.broken) throw new Error('x')
      return { items: orders.slice((index - 1) * size, index * size), total: orders.length }
    }
  })
  return { page, calls, queries, state }
}
const order = (id, linked = true) => ({ id, type: '餐饮', ...(linked ? { meituanSummary: { linkedCount: 1, orderNos: ['X' + id] } } : {}) })
const byId = id => id === 1 ? [A] : [B]

test('只有一页：展开才读明细，不另查订单；收起再展开不重复读；重新查询后清掉', async t => {
  const { page, calls, queries } = listPage(t, [order(1), order(2), order(3, false)], byId)
  await page.getData(1, 50)
  assert.equal(page.data.dishSummary.show, false); assert.equal(calls.length, 0)
  await page.toggleDishSummary()
  assert.deepEqual(calls, [1, 2]); assert.equal(queries.length, 1)
  assert.equal(page.data.dishSummary.loading, false); assert.equal(page.data.dishSummary.result.amountStr, '¥306.30')
  page.toggleDishSummary(); await page.toggleDishSummary()
  assert.equal(calls.length, 2)
  await page.query()
  assert.equal(page.data.dishSummary.show, false); assert.equal(page.data.dishSummary.result, null)
})

test('有多页：按查询时的条件取全部订单来算；翻页后汇总还在', async t => {
  const { page, calls, queries } = listPage(t, [order(1), order(2)], byId)
  await page.getData(1, 1)
  assert.equal(page.data.orders.length, 1)
  page.onTestChange({ detail: { value: 'true' } }) // 改了条件还没点查询
  await page.toggleDishSummary()
  assert.deepEqual(queries.at(-1), { index: 1, size: 52, isTest: false })
  assert.deepEqual(calls, [1, 2]); assert.equal(page.data.dishSummary.result.amountStr, '¥306.30')
  page.onTestChange({ detail: { value: 'false' } })
  await page.onPagerChange({ detail: { page: 2, pageSize: 1 } })
  assert.equal(page.data.orders[0].id, 2); assert.equal(page.data.dishSummary.result.amountStr, '¥306.30')
  page.onTestChange({ detail: { value: 'true' } })
  await page.onPagerChange({ detail: { page: 1, pageSize: 1 } }) // 条件变了，旧汇总作废
  assert.equal(page.data.dishSummary.result, null)
})

test('订单没取全：提示重试，不显示只有一部分的数', async t => {
  const { page, state } = listPage(t, [order(1), order(2)], byId)
  await page.getData(1, 1)
  state.broken = true; await page.toggleDishSummary()
  assert.equal(page.data.dishSummary.error, true); assert.equal(page.data.dishSummary.result, null)
  state.broken = false; await page.loadDishSummary()
  assert.equal(page.data.dishSummary.error, false); assert.equal(page.data.dishSummary.result.amountStr, '¥306.30')
})

test('有的单没读到会说明，重试只补读那些；读的途中重新查询，旧结果作废', async t => {
  let broken = true
  const { page, calls } = listPage(t, [order(1), order(2)], id => { if (id === 2 && broken) throw new Error('x'); return byId(id) })
  await page.getData(1, 50)
  await page.toggleDishSummary()
  assert.equal(page.data.dishSummary.failed, 1); assert.equal(page.data.dishSummary.result.amountStr, '¥70.10')
  broken = false
  await page.loadDishSummary()
  assert.deepEqual(calls, [1, 2, 2]); assert.equal(page.data.dishSummary.failed, 0); assert.equal(page.data.dishSummary.result.amountStr, '¥306.30')
  await page.query()
  const running = page.toggleDishSummary()
  page.resetDishSummary()
  await running
  assert.equal(page.data.dishSummary.result, null); assert.equal(page.data.dishSummary.show, false)
})
