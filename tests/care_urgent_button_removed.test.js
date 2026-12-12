// 养护开单去掉「立等」按钮（用户 2026-12-12 要求）。
// 以前点过立等的草稿 / 未支付单回来修改时仍露出来，只为能点掉，免得带着加急价又取消不了。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadComponent, tap } = require('./reception_harness')

const DIR = 'components/reception/care_recept_form/care_recept_form'
const wxml = fs.readFileSync(path.join(__dirname, '..', DIR + '.wxml'), 'utf8')

test('「立等」按钮平时不显示，只有装备本来就带立等时才出现', () => {
  const buttons = wxml.match(/<view[^>]*data-flag="urgent"[^>]*>/g) || []
  assert.equal(buttons.length, 1)
  assert.match(buttons[0], /wx:if="\{\{care\.urgent === 1\}\}"/)
})

test('带立等的旧草稿点一下就去掉立等，之后按钮也就没了', t => {
  const oldApp = global.getApp, oldWx = global.wx
  global.getApp = () => ({ globalData: { sessionKey: 'staff' }, loginPromiseNew: Promise.resolve() })
  global.wx = { showToast() {} }
  t.after(() => { global.getApp = oldApp; global.wx = oldWx })
  const form = loadComponent(DIR + '.js', {
    getMemberTicketsPromise: async () => [],
    getMemberCardsPromise: async () => [],
    getMemberAssetsByStaffPromise: async () => ({ depositTotal: 0 }),
    getMemberCaredEquipmentsPromise: async () => [],
    calcCareChargePromise: async req => ({ care: Object.assign({}, req.care) })
  })
  Object.assign(form.data, { memberId: null, shop: '测试店', newCardMode: '', cares: [{ id: 1, equipment: '双板', brand: '测试', scale: '170',
    need_edge: 1, edge_degree: '89', need_wax: 0, need_unwax: 0, free_wax: 0, urgent: 1, use_card: false, card_id: null, ticket_code: null,
    common_charge: 200, repair_charge: 0, discount: 0 }] })
  form._refreshCares()
  assert.equal(form.data.displayCares[0].urgent, 1)
  form.onSvcToggle(tap({ cidx: 0, flag: 'urgent' }))
  assert.equal(form.data.displayCares[0].urgent, 0)
})
