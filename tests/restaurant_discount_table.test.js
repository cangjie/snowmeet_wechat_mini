// 打折表格组件：各档金额、选中、手动改实减、自定义折扣
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadComponent, tap } = require('./reception_harness.js')
const tools = require('../pages/restaurant/discount_tools.js')

const ORDERS = [{ orderNo: 'M1', dishes: [{ idx: 0, name: '牛腩', totalPrice: 120 }, { idx: 1, name: '长寿面', totalPrice: 50 }, { idx: 2, name: '可乐', totalPrice: 30, noRateDiscount: true }] }]
const input = value => ({ detail: { value } })

function table(base = '200', discounts = [], orders = ORDERS) {
  const toasts = []
  global.wx = { showToast: x => toasts.push(x.title) }
  const c = loadComponent('pages/restaurant/discount_table/index.js', {}, {})
  Object.assign(c.data, { base, discounts, orders })
  c.render()
  // 页面收到 change 后的处理
  const apply = () => { const d = c.events.at(-1).detail; c.data.discounts = tools.rebalance(tools.setRate(c.data.discounts, Number(base), d.percent, d.actual, orders), Number(base), orders); c.render() }
  const col = key => c.data.columns.find(x => x.key === key)
  return { c, col, apply, toasts }
}

test('六列金额：酒水不打折，实减默认等于折扣金额', () => {
  const { c, col } = table()
  assert.deepEqual(c.data.columns.map(x => x.title + x.rateText), ['不打折100%', '九五折95%', '九折90%', '八五折85%', '八折80%', '自定义--'])
  assert.equal(c.data.selected, '100')
  assert.equal(c.data.small, false); assert.equal(table('1000').c.data.small, true)
  assert.deepEqual({ ...col('85') }, { key: '85', title: '八五折', percent: 85, rateText: '85%', total: '200.00', food: '144.50', drink: '30.00', after: '174.50', auto: '25.50', autoNum: '25.50', paid: '174.50' })
})

test('选一列、手动改实减、清空恢复', () => {
  const { c, col, apply } = table()
  c.selectColumn(tap({ key: '85' }))
  assert.deepEqual(c.events, [{ name: 'change', detail: { percent: 85, actual: null } }]); apply()
  assert.equal(c.data.selected, '85'); assert.equal(c.data.actualInput, '')
  c.onActualInput(input('30'))
  assert.equal(col('85').paid, '170.00'); assert.equal(c.events.length, 1)
  c.actualDone(); c.actualDone()
  assert.equal(c.events.length, 2); apply()
  assert.equal(c.data.actualInput, '30.00'); assert.equal(col('85').paid, '170.00'); assert.equal(col('85').auto, '25.50')
  c.onActualInput(input('')); c.actualDone(); apply()
  assert.equal(c.data.actualInput, ''); assert.equal(col('85').paid, '174.50')
  c.selectColumn(tap({ key: '100' })); apply()
  assert.deepEqual(c.data.discounts, [])
})

test('实减填多了或填错：提示并恢复，不触发修改', () => {
  const { c, col, toasts } = table()
  for (const v of ['201', '1.2.3']) { c.onActualInput(input(v)); c.actualDone() }
  assert.equal(c.events.length, 0)
  assert.deepEqual(toasts, ['实减不能超过可减的金额', '请输入正确的实减金额'])
  assert.equal(c.data.actualInput, ''); assert.equal(col('100').paid, '200.00')
})

test('自定义折扣：88 和 8.8 都是 88%，没填就离开恢复原来那列', () => {
  for (const v of ['88', '8.8']) {
    const { c, col, apply } = table()
    c.selectColumn(tap({ key: 'custom' }))
    assert.equal(c.data.selected, 'custom'); assert.equal(c.data.customFocus, true); assert.equal(c.events.length, 0)
    c.onCustomInput(input(v)); assert.equal(col('custom').auto, '20.40')
    c.customDone(); apply()
    assert.equal(c.data.selected, 'custom'); assert.equal(c.data.customInput, '88'); assert.equal(c.data.discounts[0].reason, '8.8折')
    c.onActualInput(input('20')); c.actualDone(); apply()
    assert.equal(col('custom').paid, '180.00'); assert.equal(c.data.discounts[0].reason, '8.8折 手动')
  }
  const { c, toasts } = table()
  c.selectColumn(tap({ key: 'custom' })); c.customDone()
  assert.equal(c.data.selected, '100')
  c.selectColumn(tap({ key: 'custom' })); c.onCustomInput(input('120')); c.customDone()
  assert.equal(c.data.selected, '100'); assert.match(toasts[0], /1~99/)
})

test('赠菜后折扣重算；手动实减不动；以前的抹零照样扣；整单招待时不显示', () => {
  const gift = tools.toggleDish([], 'M1', 1, '长寿面', 50)
  const rated = tools.setRate([], 200, 80, null, ORDERS)
  assert.equal(tools.sum(tools.rebalance(rated.concat(gift), 200, ORDERS)), 74)
  const manual = tools.setRate([], 200, 80, 30, ORDERS)
  assert.equal(tools.sum(tools.rebalance(manual.concat(gift), 200, ORDERS)), 80)
  const { col } = table('200', [{ type: '餐饮抹零', amount: 5, reason: '手动抹零', _key: 'oddment' }])
  assert.equal(col('100').paid, '195.00')
  assert.equal(table('200', tools.entertainAll([], 200)).c.data.hidden, true)
})

test('全是酒水时打折提示，仍可只填实减', () => {
  const { c, toasts, apply, col } = table('30', [], [{ orderNo: 'M1', dishes: [{ idx: 0, totalPrice: 30, noRateDiscount: true }] }])
  c.selectColumn(tap({ key: '80' }))
  assert.match(toasts[0], /没有可打折的菜品/); assert.equal(c.events.length, 0)
  c.onActualInput(input('5')); c.actualDone(); apply()
  assert.equal(col('100').paid, '25.00')
})

test('打开时滑到已选的列，自己点的不滑', () => {
  assert.equal(table('200', tools.setRate([], 200, 80, null, ORDERS)).c.data.scrollTo, 'col-80')
  const { c, apply } = table()
  c.selectColumn(tap({ key: '90' })); apply()
  assert.equal(c.data.scrollTo, '')
})
