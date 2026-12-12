const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadComponent, settle } = require('./reception_harness')
const carePickDate = require('../utils/care_pick_date.js')
const careOrderRows = require('../utils/care_order_rows.js')

const FORM = 'components/reception/care_recept_form/care_recept_form.js'
const photo = () => ({ id: 0, care_id: 0, image_id: 9, status: 'success', url: 'https://img.test/a.jpg', thumb: 'https://img.test/a_t.jpg' })

function validCare(patch) {
  return Object.assign({
    id: 1,
    equipment: '双板',
    brand: 'ATOMIC',
    scale: '170',
    need_edge: 1,
    edge_degree: '89',
    need_wax: 0,
    need_unwax: 0,
    free_wax: 0,
    use_card: false,
    card_id: null,
    ticket_code: null,
    common_charge: 170,
    repair_charge: 0,
    discount: 0,
    member_pick_date: null,
    careImages: [photo()],
  }, patch || {})
}

test('care_pick_date：相对日期文案随查询当天变化', () => {
  const dec12 = new Date(2026, 11, 12, 15, 0, 0)
  const dec13 = new Date(2026, 11, 13, 9, 0, 0)
  assert.equal(carePickDate.formatPickDateLabel('2026-12-13T00:00:00', dec12), '明天（12月13日）')
  assert.equal(carePickDate.formatPickDateLabel('2026-12-13T00:00:00', dec13), '今天（12月13日）')
  assert.equal(carePickDate.formatPickDateLabel('2026-12-14T00:00:00', dec12), '后天（12月14日）')
  assert.equal(carePickDate.formatPickDateLabel('2026-12-12T00:00:00', dec13), '昨天（12月12日）')
  assert.equal(carePickDate.formatPickDateLabel('2026-12-18T00:00:00', dec12), '12月18日')
  assert.equal(carePickDate.formatPickDateLabel('2027-01-05T00:00:00', dec12), '2027年1月5日')
  assert.equal(carePickDate.formatPickDateLabel(null, dec12), '')
  assert.equal(carePickDate.formatPickDateLabel('invalid', dec12), '')
})

test('care_pick_date：跨年加一天正确进位', () => {
  const dec31 = new Date(2026, 11, 31, 20, 0, 0)
  const nextIso = carePickDate.quickPickDate(1, dec31)
  assert.equal(nextIso, '2027-01-01T00:00:00')
  assert.equal(carePickDate.formatPickDateLabel(nextIso, dec31), '明天（1月1日）')
})

test('care_recept_form：取板时间必填，未选不能结算；点今天/明天/后天/其他时间写入具体日期并放行', async t => {
  const oldApp = global.getApp
  const oldWx = global.wx
  global.getApp = () => ({ globalData: { sessionKey: 'staff' }, loginPromiseNew: Promise.resolve() })
  global.wx = { showToast: () => {} }
  t.after(() => { global.getApp = oldApp; global.wx = oldWx })

  let calcCalls = 0
  const form = loadComponent(FORM, {
    getMemberTicketsPromise: async () => [],
    getMemberCardsPromise: async () => [],
    getMemberAssetsByStaffPromise: async () => ({ depositTotal: 0 }),
    getMemberCaredEquipmentsPromise: async () => [],
    calcCareChargePromise: async req => { calcCalls += 1; return { care: Object.assign({}, req.care) } }
  })
  Object.assign(form.data, { memberId: null, shop: '万龙服务中心', newCardMode: '', cares: [validCare()] })
  form._refreshCares()

  assert.equal(form.data.displayCares[0]._entered, false)
  assert.equal(form.data.displayCares[0]._statusLabel, '未选取板时间')
  assert.equal(form.data.summary.canCheckout, false)

  form.onPickDateQuickTap({ currentTarget: { dataset: { cidx: 0, offset: 1 } } })
  assert.equal(calcCalls, 0)
  assert.equal(form.data.displayCares[0]._pickDateMode, 'tomorrow')
  assert.equal(form.data.displayCares[0]._entered, true)
  assert.equal(form.data.summary.canCheckout, true)
  const syncEv = form.events.filter(e => e.name === 'syncCare').pop()
  assert.equal(syncEv.detail.cares[0].member_pick_date, carePickDate.quickPickDate(1, new Date()))

  form.onPickDateCustomChange({ currentTarget: { dataset: { cidx: 0 } }, detail: { value: '2027-02-01' } })
  assert.equal(form.data.displayCares[0].member_pick_date, '2027-02-01T00:00:00')
  assert.equal(form.data.displayCares[0]._pickDateMode, 'other')
  assert.equal(form.data.summary.canCheckout, true)
  await settle()
})

test('care_order_rows：每件装备行与订单摘要按查询日期展示取板时间', () => {
  const dec12 = new Date(2026, 11, 12, 10, 0, 0)
  const rows = careOrderRows.buildCareRows([
    { id: 1, equipment: '双板', brand: 'ATOMIC', scale: '170', member_pick_date: '2026-12-13T00:00:00', tasks: [] },
    { id: 2, equipment: '单板', brand: 'BURTON', scale: '155', member_pick_date: '2026-12-14T00:00:00', tasks: [{ id: 1, task_name: '发板', status: '已完成', sort: 90, valid: 1 }] },
  ], '', dec12)
  assert.equal(rows[0].pickDateLabel, '明天（12月13日）')
  assert.equal(rows[0].pickDateClass, 'tomorrow')
  assert.equal(rows[1].pickDateLabel, '后天（12月14日）')
  assert.equal(rows[1].pickDateClass, 'muted')

  const summary = careOrderRows.orderPickDateSummary(rows)
  assert.equal(summary.label, '明天（12月13日） / 后天（12月14日）')
  assert.equal(summary.cls, 'tomorrow')
})

test('care_order_list.wxml 包含取板时间摘要与装备行展示', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages/admin/care/care_order_list.wxml'), 'utf8')
  assert.match(wxml, /item\.pickDateSummary\.label/)
  assert.match(wxml, /cr\.pickDateLabel/)
})
