const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, loadComponent, tap } = require('./reception_harness.js')
const helper = require('../pages/restaurant/dish_stocktake/expiry/helper.js')
const DIR = 'pages/restaurant/dish_stocktake/'
const apiPath = require.resolve('../' + DIR + 'api.js')
const change = (dataset, value) => Object.assign(tap(dataset), { detail: { value } })

function withApi(api, load) {
  const old = require.cache[apiPath]
  require.cache[apiPath] = { id: apiPath, filename: apiPath, loaded: true, exports: api }
  try { return load() } finally { if (old) require.cache[apiPath] = old; else delete require.cache[apiPath] }
}

const lot = (expire_date, qty) => ({ expire_date, qty })
const dish = (code, expiry, more) => Object.assign({ dish_code: code, dish_tag: 't', dish_name: '可口可乐' + code, category_name: '饮料', unit_name: '瓶', tracked: true, theoretical_qty: 93, expiry }, more)

test('到期日文字和颜色：30 天内黄、过期红，到期当天不算过期', () => {
  const row = lots => helper.rowFields({ expiry: { lots, unknown_qty: 0 } }, '2026-12-29')
  assert.deepEqual(row([lot('2027-05-20', 33), lot('2027-06-10', 60)]), { expText: '27-05-20 到期 33', expLevel: '' })
  assert.deepEqual(row([lot('2027-01-28', 5)]).expLevel, 'soon')
  assert.deepEqual(row([lot('2027-01-29', 5)]).expLevel, '')
  assert.deepEqual(row([lot('2026-12-29', 5)]), { expText: '12-29 到期 5', expLevel: 'soon' })
  assert.deepEqual(row([lot('2026-11-01', 2), lot('2026-12-28', 5), lot('2027-05-20', 33)]), { expText: '已过期，还剩 7', expLevel: 'over' })
  assert.deepEqual(row([]), { expText: '', expLevel: '' })
  assert.deepEqual(helper.rowFields({ expiry: null }, '2026-12-29'), { expText: '', expLevel: '' })
  assert.deepEqual([helper.addMonths('2026-05-31', 9), helper.addMonths('2026-12-28', 12), helper.addMonths('2027-08-31', 6)], ['2027-02-28', '2027-12-28', '2028-02-29'])
  const items = [dish('a', { lots: [lot('2027-05-20', 33), lot('2026-12-01', 1)], unknown_qty: 0 }), dish('b', { lots: [lot('2027-01-05', 2)], unknown_qty: 0 }), dish('c', null)]
  assert.deepEqual(helper.soonRows(items, '2026-12-29').map(r => [r.name, r.expire_date, r.level, r.leftText]),
    [['可口可乐a', '2026-12-01', 'over', '已过期 28 天'], ['可口可乐b', '2027-01-05', 'soon', '还有 7 天'], ['可口可乐a', '2027-05-20', '', '还有 142 天']])
  // 带商品名和容量
  const same = ['a', 'b'].map((c, i) => dish(c, { lots: [lot('2027-05-20', 1)], }, { short_name: '可乐' + c, product_name: '可口可乐', bottle_ml: [330, 300][i] }))
  assert.deepEqual(helper.soonRows(same, '2026-12-29').map(r => r.name + r.spec), ['可乐a可口可乐 330ml', '可乐b可口可乐 300ml'])
  assert.equal(helper.soonSummary(items, '2026-12-29').text, '已过期 1 种，30 天内到期 1 种')
})

test('开关关着（或旧后端）：页面和原来一样，不显示、不请求任何到期日的东西', async () => {
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const calls = []
  const api = new Proxy({ getSnapshot: async () => ({ as_of_time: '2026-12-29 12:00:00', places: [{ id: 1, name: '餐柜' }], items: [dish('a', undefined, { product_name: '可口可乐', bottle_ml: 330, pack_sizes: [24] })] }), getDishHistory: async () => ({ tracked: true, current_stock: 93, events: [] }) },
    { get: (t, k) => (...a) => { calls.push(k); return t[k](...a) } })
  const page = withApi(api, () => loadPage(DIR + 'index.js', {}))
  page.selectComponent = () => { throw new Error('不该用到到期日组件') }
  await page.loadSnapshot(false)
  const row = page.data.visibleItems[0]
  assert.deepEqual([page.data.expiryOn, row.expText, row.specShort], [false, '', '可口可乐 330ml'])
  await page.onOpenDishHistory(tap({ key: 'a__t' }))
  assert.equal(page.data.dishHistorySub, '饮料 · 瓶 · 可口可乐 330ml · 每件 24 瓶 · 当前结余 93')
  page.onOpenSettings()
  assert.equal(page.data.setVisible, true) // 商品设置不受开关影响
  assert.deepEqual([...new Set(calls)], ['getSnapshot', 'getDishHistory'])
  // 页面里新加的内容都挂在开关或只有开着才有值的字段下
  const wxml = fs.readFileSync(path.join(__dirname, '..', DIR, 'index.wxml'), 'utf8')
  const tags = wxml.match(/<(?!\/)[^>]*(exp-entry|onOpenDishExpiry|dish-expiry|item\.expLevel)[^>]*>/g)
  assert.equal(tags.length, 4)
  tags.forEach(t => assert.match(t, /wx:if="\{\{(expiryOn|item\.expText)\}\}"/))
  assert.match(wxml, /<block wx:if="\{\{expiryOn && opExpiry\[item\.setTime\]\}\}">[\s\S]*?class="exp-prompt"[\s\S]*?<\/block>/)
})

test('盘点表：显示最近到期日和提醒，登记后只换到期日，不冲掉没保存的实盘数', async () => {
  global.getApp = () => ({ globalData: {} })
  global.wx = { showToast() {} }
  const day = require('../utils/dish_stocktake.js').currentBizDate()
  let inbounds = [{ kind: 'op', source_key: `op:${day} 12:00:00.000`, time: day + ' 12:00:00', qty: 87, ignored: false, batches: [] }]
  let expiry = { lots: [], unknown_qty: 93 }
  let sizes = []
  const page = withApi({ getSnapshot: async () => ({ expiry_on: true, as_of_time: '2026-12-29 12:00:00', places: [{ id: 1, name: '餐柜' }], items: [dish('a', expiry, { product_name: '可口可乐', bottle_ml: 330, pack_sizes: sizes })] }), getDishExpiry: async () => ({ inbounds }), getDishHistory: async () => ({ tracked: true, current_stock: 93, events: [
    { event_type: 'op_set', event_time: day + ' 13:00:00', set_qty: 90, stock_before: 96, stock_after: 90 },
    { event_type: 'op_set', event_time: day + ' 12:00:00', set_qty: 96, stock_before: 9, stock_after: 96 }] }) },
    () => loadPage(DIR + 'index.js', {}))
  const opened = []
  page.selectComponent = id => ({ openDish: d => opened.push([id, d.dish_code]), openEdit: (d, key) => opened.push([id, d.dish_code, key]), openList: () => opened.push([id, '列表']) })
  await page.loadSnapshot(false)
  assert.deepEqual([page.data.expiryOn, page.data.visibleItems[0].specShort], [true, '可口可乐 330ml'])
  page.onActualInput(change({ key: 'a__t', place: 0 }, '90'))
  await page.onOpenDishHistory(tap({ key: 'a__t' }))
  // 只有调高总数的那次有入库、有按钮；调低的没有
  assert.deepEqual(Object.keys(page.data.opExpiry), [day + ' 12:00:00'])
  assert.deepEqual(page.data.dishHistoryDays.map(r => r.setTime.slice(11)), ['13:00:00', '12:00:00'])
  page.data.dishHistoryDays.forEach(r => page.onOpenOpExpiry(tap({ time: r.setTime })))
  page.onOpenDishExpiry()
  page.onOpenSoonList()
  assert.deepEqual(opened, [['#expiry', 'a', `op:${day} 12:00:00.000`], ['#expiry', 'a'], ['#expiry', '列表']])

  expiry = { lots: [lot('2027-01-20', 33), lot('2027-06-10', 60)], unknown_qty: 0 }
  sizes = [15] // 登记时当场填的
  inbounds = [Object.assign({}, inbounds[0], { batches: [{ pack_count: 0, loose_qty: 87, qty: 87, expire_date: '2099-01-20' }] })]
  await page.onExpiryChanged()
  assert.deepEqual(page.data.opExpiry[day + ' 12:00:00'].lines.map(l => [l.dateText, l.qtyText]), [['2099-01-20', '87']])
  const row = page.data.visibleItems[0]
  assert.deepEqual([row.expText, row.expLevel, row.pack_sizes, row.cells[0].str], ['27-01-20 到期 33', 'soon', [15], '90'])
  assert.equal(page.data.expirySummary.text, '30 天内到期 1 种')

  // 差异确认、调整排序、盘点异常里也带商品名和容量
  await page.onSave()
  assert.deepEqual(page.data.diffRows.map(r => r.spec), ['可口可乐 330ml'])
  await page.onOpenSort()
  assert.deepEqual([page.data.sortRows.map(r => r.specShort), page.data.sortLoading], [['可口可乐 330ml'], false])
  page.onSwitchSortMode(tap({ mode: 'pick' }))
  assert.deepEqual(page.data.pickVisibleItems.map(r => r.specShort), ['可口可乐 330ml'])
  const diffs = require('../utils/dish_stocktake.js').groupStocktakeDiffs([{ id: 1, stocktake_id: 1, dish_name: '可乐', product_name: '可口可乐', bottle_ml: 300 }, { id: 2, stocktake_id: 1, dish_name: '雪碧' }])
  assert.deepEqual(diffs[0].rows.map(r => r.spec), ['可口可乐 300ml', ''])
})

test('登记：几种每件数量混着入库，自动带出的数量重新拆，自己填过的不动', async () => {
  const saves = []
  const toasts = []
  global.wx = { showToast: o => toasts.push(o.title) }
  const detail = { stock: 61, lots: [], unknown_qty: 61, pack_sizes: [12, 24], inbounds: [{ source_key: 'op:1', kind: 'op', time: '2026-12-28 16:38:46', qty: 61, unknown_left: 61, ignored: false, batches: [] }] }
  const c = withApi({ getDishExpiry: async () => detail, saveBatches: async p => saves.push(p) }, () => loadComponent(DIR + 'expiry/index.js', {}))
  const open = () => c.openEdit({ dish_code: 'a', dish_tag: 't', dish_name: '可口可乐' }, 'op:1')
  const row = i => { const r = c.data.rows[i]; return [r.units, r.custom, r.packs, r.loose, r.qty] }
  await open()
  assert.deepEqual(row(0), ['', false, '', '61', 61]) // 有两种，要人选
  c.onPickUnits(tap({ index: 0, units: 24 }))
  assert.deepEqual(row(0), ['24', false, '2', '13', 61])
  c.onPickUnits(tap({ index: 0, units: 24 })) // 再点取消
  assert.deepEqual(row(0), ['', false, '', '61', 61])
  c.onPickUnits(tap({ index: 0, units: 24 }))
  c.onRowInput(change({ index: 0, field: 'loose' }, ''))
  c.onRowDate(change({ index: 0, field: 'expire' }, '2027-06-01'))
  await c.onSaveEdit()
  assert.equal(toasts.pop(), '还差 13，合计要等于入库数 61')
  c.onAddRow()
  c.onPickUnits(tap({ index: 1, units: 12 }))
  assert.deepEqual([row(1), c.data.editDiff], [['12', false, '1', '1', 13], 0])
  c.onRowDate(change({ index: 1, field: 'expire' }, '2027-05-01'))
  await c.onSaveEdit()
  assert.deepEqual(saves.pop().items, [{ pack_count: 2, units_per_pack: 24, loose_qty: 0, expire_date: '2027-06-01' }, { pack_count: 1, units_per_pack: 12, loose_qty: 1, expire_date: '2027-05-01' }])

  // 其他：当场填 15，边填边拆，瓶数不变；填过件数后再换不动件数
  await open()
  c.onCustomUnits(tap({ index: 0 }))
  c.onUnitsInput(change({ index: 0 }, '1'))
  c.onUnitsInput(change({ index: 0 }, '15'))
  assert.deepEqual(row(0), ['15', true, '4', '1', 61])
  c.onRowInput(change({ index: 0, field: 'packs' }, '3'))
  c.onPickUnits(tap({ index: 0, units: 12 }))
  assert.deepEqual(row(0), ['12', false, '3', '1', 37])
  c.onBack()

  // 改登记过的：按当时的件数显示，设置里已经去掉的当「其他」
  detail.inbounds[0].batches = [{ pack_count: 4, units_per_pack: 15, loose_qty: 1, qty: 61, expire_date: '2027-05-20' }]
  await open()
  assert.deepEqual(row(0), ['15', true, '4', '1', 61])
  assert.equal(c.data.inbounds[0].lines[0].text, '4件×15 散 1')
})

test('登记：一种都没设时直接填，生产日期加保质期、数量对照，存完回到明细', async () => {
  const saves = []
  const toasts = []
  let fail = false
  global.wx = { showToast: o => toasts.push(o.title), showModal: o => o.success({ confirm: true }) }
  const inbound = more => Object.assign({ source_key: 'op:1', kind: 'op', time: '2026-12-28 16:38:46', operator_name: '收银员', qty: 108, unknown_left: 108, ignored: false, batches: [] }, more)
  let detail = { stock: 128, lots: [], unknown_qty: 128, inbounds: [inbound()], pack_sizes: [] }
  const ats = []
  const c = withApi({
    getDishExpiry: async (code, tag, at) => { ats.push(at); return detail },
    saveBatches: async p => { if (fail) throw 'x'; saves.push(p) }
  }, () => loadComponent(DIR + 'expiry/index.js', {}))
  await c.openEdit({ dish_code: 'a', dish_tag: 't', dish_name: '可口可乐' }, 'op:1')
  assert.deepEqual([c.data.view, c.data.editTitle, c.data.editTotalText, c.data.rows.length, c.data.rows[0].custom, c.data.editCanIgnore], ['edit', '12-28 16:38 入库 108', '入库 108', 1, true, true])
  assert.deepEqual([c.data.rows[0].loose, c.data.editFilled], ['108', 108]) // 默认就是入库数
  c.onBack()
  // 只设了一种：自动选中
  detail = Object.assign({}, detail, { pack_sizes: [12] })
  await c.openEdit({ dish_code: 'a', dish_tag: 't', dish_name: '可口可乐' }, 'op:1')
  assert.deepEqual([c.data.rows[0].units, c.data.rows[0].packs, c.data.rows[0].loose], ['12', '9', ''])

  c.onRowInput(change({ index: 0, field: 'packs' }, '3'))
  c.onRowInput(change({ index: 0, field: 'loose' }, '12'))
  await c.onSaveEdit()
  assert.equal(toasts.pop(), '请选到期日')
  c.onRowDate(change({ index: 0, field: 'expire' }, '2027-05-20'))
  c.onAddRow()
  assert.deepEqual([c.data.rows[1].packs, c.data.rows[1].loose, c.data.editDiff], ['5', '', 0]) // 新的一行默认是剩下的 60
  c.onToggleMade(tap({ index: 1 }))
  c.onRowDate(change({ index: 1, field: 'made' }, '2026-12-10'))
  await c.onSaveEdit()
  assert.equal(toasts.pop(), '请填保质期几个月')
  c.onRowInput(change({ index: 1, field: 'months' }, '6'))
  assert.deepEqual(c.data.rows.map(r => [r.qty, r.expireText]), [[48, '2027-05-20'], [60, '2027-06-10']])
  // 合计不等于入库数不能存
  c.onRowInput(change({ index: 1, field: 'packs' }, '4'))
  c.onRowInput(change({ index: 1, field: 'loose' }, '11'))
  await c.onSaveEdit()
  assert.equal(toasts.pop(), '还差 1，合计要等于入库数 108')
  c.onRowInput(change({ index: 1, field: 'loose' }, '14'))
  await c.onSaveEdit()
  assert.equal(toasts.pop(), '多填了 2，不能超过 108')
  assert.equal(saves.length, 0)
  c.onRowInput(change({ index: 1, field: 'loose' }, '12'))
  fail = true
  await c.onSaveEdit()
  assert.deepEqual([c.data.view, c.data.saving, c.data.rows.length], ['edit', false, 2])
  fail = false
  await c.onSaveEdit()
  assert.deepEqual(saves.pop(), { dish_code: 'a', dish_tag: 't', source_key: 'op:1', items: [
    { pack_count: 3, units_per_pack: 12, loose_qty: 12, expire_date: '2027-05-20' },
    { pack_count: 4, units_per_pack: 12, loose_qty: 12, production_date: '2026-12-10', shelf_months: 6 }] })
  assert.deepEqual([c.data.view, c.events.map(e => e.name)], ['', ['changed']])

  // 改登记过的；行删光再保存就是清掉
  detail = Object.assign({}, detail, { inbounds: [inbound({ batches: [{ pack_count: 0, units_per_pack: null, loose_qty: 100, qty: 100, production_date: null, shelf_months: null, expire_date: '2027-05-20' }] })] })
  await c.openDish({ dish_code: 'a', dish_tag: 't', dish_name: '可口可乐' })
  assert.deepEqual([c.data.inbounds[0].restText, c.data.inbounds[0].lines[0].text], ['还有 8 没登记', '散 100'])
  c.onEditInbound(tap({ index: 0 }))
  assert.deepEqual([c.data.rows[0].loose, c.data.rows[0].qty, c.data.editCanIgnore], ['100', 100, false])
  c.onRemoveRow(tap({ index: 0 }))
  await c.onSaveEdit()
  assert.deepEqual([saves.pop().items, toasts.pop()], [[], '已清掉登记'])

  // 补登、不是进货、看以前的时刻
  c.onFix()
  assert.equal(c.data.editFilled, 128)
  assert.deepEqual([c.data.editTotalText, c.data.editKey], ['到期日未知 128', ''])
  c.onRemoveRow(tap({ index: 0 }))
  await c.onSaveEdit()
  assert.equal(toasts.pop(), '请先加一个到期日')
  c.onBack()
  detail = Object.assign({}, detail, { inbounds: [inbound()] })
  await c.loadDish()
  c.onEditInbound(tap({ index: 0 }))
  await c.onIgnore()
  await new Promise(r => setTimeout(r, 5))
  assert.deepEqual(saves.pop(), { dish_code: 'a', dish_tag: 't', source_key: 'op:1', ignored: true, items: [] })
  c.onPickDate(change({}, '2026-12-27'))
  c.onPickTime(change({}, '21:30'))
  await new Promise(r => setTimeout(r, 5))
  assert.deepEqual([ats.pop(), c.data.isNow], ['2026-12-27 21:30:59', false])
  c.onNow()
  assert.equal(ats.pop(), '')
})

test('临期商品：全部商品按到期日排，点进去再返回还在列表；加载失败能重试', async () => {
  global.wx = { showToast() {} }
  let fail = true
  const c = withApi({
    getSnapshot: async () => { if (fail) throw 'x'; return { items: [dish('a', { lots: [lot('2099-05-20', 33)], unknown_qty: 2 }), dish('b', { lots: [lot('2020-01-01', 1)], unknown_qty: 0 }, { short_name: '可乐' })] } },
    getDishExpiry: async () => ({ stock: null, lots: [], unknown_qty: 0, inbounds: [], pack_sizes: [] })
  }, () => loadComponent(DIR + 'expiry/index.js', {}))
  c.openList()
  await new Promise(r => setTimeout(r, 5))
  assert.equal(c.data.failed, true)
  fail = false
  await c.onRetry()
  await new Promise(r => setTimeout(r, 5))
  assert.deepEqual([c.data.failed, c.data.soonRows.map(r => [r.name, r.level])], [false, [['可乐', 'over'], ['可口可乐a', '']]])
  assert.match(c.data.unknownText, /1 种/)
  c.onPickSoon(tap({ index: 0 }))
  await new Promise(r => setTimeout(r, 5))
  assert.deepEqual([c.data.view, c.data.name, c.data.stockText], ['detail', '可乐', '--'])
  c.onBack()
  assert.deepEqual([c.data.view, c.data.soonRows.length], ['list', 2])
  c.onBack()
  assert.deepEqual([c.data.view, c.events.length], ['', 0]) // 只看没改，页面不用刷新
})
