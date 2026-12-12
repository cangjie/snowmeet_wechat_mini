// 养护开单页的两处「品牌」：点一下弹出可以输入首字母筛选的选品牌弹层，不再是滚动选择框
//   1. 每套装备卡片上的品牌（末尾带「＋ 新增品牌」）
//   2. 「选择该会员的双板/单板」弹层里录入新装备的品牌（只能选已有品牌）
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadComponent, settle } = require('./reception_harness')

const SKI = [
  { id: 1, brand_name: 'Atomic', chinese_name: '阿托米克', displayedName: 'Atomic/阿托米克' },
  { id: 2, brand_name: 'Head', chinese_name: '海德', displayedName: 'Head/海德' },
  { id: 3, brand_name: 'Rossi Blue', chinese_name: '', displayedName: 'Rossi Blue' }
]
const BOARD = [
  { id: 11, brand_name: 'Burton', chinese_name: '伯顿', displayedName: 'Burton/伯顿' },
  { id: 12, brand_name: 'Korua', chinese_name: '', displayedName: 'Korua' }
]

function setup(t, care, fake) {
  const oldApp = global.getApp
  const oldWx = global.wx
  global.getApp = () => ({ globalData: { sessionKey: 'sk', requestPrefix: 'https://api.test/api/' }, loginPromiseNew: Promise.resolve() })
  global.wx = { showToast() {}, showModal: (o) => o.success && o.success({ confirm: false }), previewImage() {} }
  t.after(() => { global.getApp = oldApp; global.wx = oldWx })
  const form = loadComponent('components/reception/care_recept_form/care_recept_form.js', Object.assign({
    IMAGE_HOST: 'https://img.test',
    getMemberTicketsPromise: async () => [],
    getMemberCardsPromise: async () => [],
    getMemberAssetsByStaffPromise: async () => ({ depositTotal: 0 }),
    getMemberEquipmentsByStaffPromise: async () => [],
    getMemberCaredEquipmentsPromise: async () => [],
    calcCareChargePromise: async (req) => ({ care: Object.assign({}, req.care) })
  }, fake || {}))
  Object.assign(form.data, {
    memberId: 301, shop: '崇礼旗舰店', newCardMode: '',
    skiBrandList: SKI.slice(), boardBrandList: BOARD.slice(),
    cares: [Object.assign({ id: 0, timeStamp: 1, careImages: [] }, care)]
  })
  form._refreshCares()
  return form
}
const tapField = (cidx) => ({ currentTarget: { dataset: { cidx } } })
const picked = (index) => ({ detail: { index } })

test('点装备上的品牌：弹出选品牌弹层，列出这个类型的品牌，已选的那个带着打勾，末尾有「＋ 新增品牌」', (t) => {
  const form = setup(t, { equipment: '双板', brand: 'Head/海德' })
  form.onBrandFieldTap(tapField(0))
  const bp = form.data.brandPicker
  assert.equal(bp.show, true)
  assert.deepEqual(bp.brands.map((b) => b.displayedName), SKI.map((b) => b.displayedName))
  assert.equal(bp.selected, 'Head/海德')
  assert.equal(bp.allowAdd, true)
  // 筛选要用到英文名、中文名，一并交给弹层
  assert.deepEqual(bp.brands[0], { displayedName: 'Atomic/阿托米克', brand_name: 'Atomic', chinese_name: '阿托米克' })
})

test('单板：列的是单板品牌', (t) => {
  const form = setup(t, { equipment: '单板', brand: null })
  form.onBrandFieldTap(tapField(0))
  assert.deepEqual(form.data.brandPicker.brands.map((b) => b.displayedName), BOARD.map((b) => b.displayedName))
  assert.equal(form.data.brandPicker.selected, '')
})

test('还没选装备类型、或限装备季卡已把品牌锁定：点了不弹', (t) => {
  const noType = setup(t, { equipment: null, brand: null })
  noType.onBrandFieldTap(tapField(0))
  assert.equal(noType.data.brandPicker.show, false)

  const locked = setup(t, { equipment: '双板', brand: 'Head/海德', card_equip_lock: true })
  locked.onBrandFieldTap(tapField(0))
  assert.equal(locked.data.brandPicker.show, false)
})

test('在弹层里点一个品牌：装备上的品牌换成它，弹层关掉', (t) => {
  const form = setup(t, { equipment: '双板', brand: 'Head/海德' })
  form.onBrandFieldTap(tapField(0))
  form.onBrandPicked(picked(2))
  assert.equal(form.data.displayCares[0].brand, 'Rossi Blue')
  assert.equal(form.data.brandPicker.show, false)
})

test('点的就是已选的那个品牌：什么都不变，弹层照样关掉', (t) => {
  const form = setup(t, { equipment: '双板', brand: 'Head/海德' })
  form.onBrandFieldTap(tapField(0))
  form.onBrandPicked(picked(1))
  assert.equal(form.data.displayCares[0].brand, 'Head/海德')
  assert.equal(form.data.brandPicker.show, false)
})

test('在弹层里点「＋ 新增品牌」：弹层关掉，打开新增品牌的填写框，对着同一套装备', (t) => {
  const form = setup(t, { equipment: '双板', brand: 'Head/海德' })
  form.onBrandFieldTap(tapField(0))
  form.onBrandPickerAdd()
  assert.equal(form.data.brandPicker.show, false)
  assert.deepEqual(form.data.addBrand, { show: true, cidx: 0, source: 'care', name: '', chineseName: '' })
})

test('点遮罩 / 叉关掉弹层：品牌不变', (t) => {
  const form = setup(t, { equipment: '双板', brand: 'Head/海德' })
  form.onBrandFieldTap(tapField(0))
  form.onBrandPickerClose()
  assert.equal(form.data.brandPicker.show, false)
  assert.equal(form.data.displayCares[0].brand, 'Head/海德')
})

test('「选择该会员的装备」弹层里点品牌：弹出同一个弹层（末尾也有「＋ 新增品牌」）；选了之后填进品牌框，确认新装备时带进订单', (t) => {
  const form = setup(t, { equipment: '双板', brand: null })
  form.data.historyModal = { show: true, cidx: 0, equip: '双板', list: [], brand: '', scale: '', serials: '' }
  form.onHistoryBrandTap()
  const bp = form.data.brandPicker
  assert.equal(bp.show, true)
  assert.equal(bp.allowAdd, true)
  assert.deepEqual(bp.brands.map((b) => b.displayedName), SKI.map((b) => b.displayedName))

  form.onBrandPicked(picked(0))
  assert.equal(form.data.brandPicker.show, false)
  assert.equal(form.data.historyModal.brand, 'Atomic/阿托米克')
  // 这时候订单上的装备还没动，要点「确认新装备」才带过去
  assert.equal(form.data.displayCares[0].brand, null)

  form.onHistoryScaleInput({ detail: { value: '170' } })
  form.onHistoryManualConfirm()
  assert.equal(form.data.displayCares[0].brand, 'Atomic/阿托米克')
  assert.equal(form.data.displayCares[0].scale, '170')
})

const NITRO = { id: 21, brand_name: 'Nitro', chinese_name: '尼卓', displayedName: 'Nitro/尼卓' }

test('「选择该会员的装备」弹层里点「＋ 新增品牌」：弹层关掉，打开新增品牌框，并记下它是从这个弹层来的', (t) => {
  const form = setup(t, { equipment: '双板', brand: null })
  form.data.historyModal = { show: true, cidx: 0, equip: '双板', list: [], brand: '', scale: '', serials: '' }
  form.onHistoryBrandTap()
  form.onBrandPickerAdd()
  assert.equal(form.data.brandPicker.show, false)
  assert.deepEqual(form.data.addBrand, { show: true, cidx: 0, source: 'history', name: '', chineseName: '' })
  // 录入弹层还开着，没有被新增框顶掉
  assert.equal(form.data.historyModal.show, true)
})

test('从「选择该会员的装备」弹层新增品牌：新品牌填进弹层的品牌框，订单上的装备先不动，确认新装备时才带过去', async (t) => {
  const added = []
  const form = setup(t, { equipment: '单板', brand: null }, {
    addCareBrandPromise: async (...args) => { added.push(args); return { used: NITRO, aliasName: null, brands: BOARD.concat([NITRO]) } }
  })
  form.data.historyModal = { show: true, cidx: 0, equip: '单板', list: [], brand: '', scale: '', serials: '' }
  form.onHistoryBrandTap()
  form.onBrandPickerAdd()
  form.onAddBrandInput({ currentTarget: { dataset: { field: 'name' } }, detail: { value: ' Nitro ' } })
  form.onAddBrandInput({ currentTarget: { dataset: { field: 'chineseName' } }, detail: { value: ' 尼卓 ' } })
  form.onAddBrandConfirm()
  await settle()
  // 按录入弹层的装备类型新增，不是别的
  assert.deepEqual(added, [['单板', 'Nitro', '尼卓', 'sk']])
  assert.equal(form.data.addBrand.show, false)
  assert.equal(form.data.historyModal.brand, 'Nitro/尼卓')
  assert.equal(form.data.historyModal.show, true)
  assert.deepEqual(form.data.boardBrandList.map((b) => b.displayedName), ['Burton/伯顿', 'Korua', 'Nitro/尼卓'])
  assert.equal(form.data.displayCares[0].brand, null)

  form.onHistoryScaleInput({ detail: { value: '155' } })
  form.onHistoryManualConfirm()
  assert.equal(form.data.displayCares[0].brand, 'Nitro/尼卓')
  assert.equal(form.data.displayCares[0].scale, '155')
})

test('从「选择该会员的装备」弹层新增品牌失败：品牌框保持原样，新增框留着', async (t) => {
  const form = setup(t, { equipment: '双板', brand: null }, {
    addCareBrandPromise: async () => { throw '品牌名太长或保存失败，没有新增' }
  })
  form.data.historyModal = { show: true, cidx: 0, equip: '双板', list: [], brand: 'Head/海德', scale: '', serials: '' }
  form.onHistoryBrandTap()
  form.onBrandPickerAdd()
  form.onAddBrandInput({ currentTarget: { dataset: { field: 'name' } }, detail: { value: 'cloud' } })
  form.onAddBrandConfirm()
  await settle()
  assert.equal(form.data.historyModal.brand, 'Head/海德')
  assert.equal(form.data.addBrand.show, true)
})

test('装备卡片上新增品牌：照旧改订单上那套装备的品牌，不碰录入弹层', async (t) => {
  const form = setup(t, { equipment: '双板', brand: 'Head/海德' }, {
    addCareBrandPromise: async () => ({ used: NITRO, aliasName: null, brands: SKI.concat([NITRO]) })
  })
  form.data.historyModal = { show: false, cidx: -1, equip: '', list: [], brand: '', scale: '', serials: '' }
  form.onBrandFieldTap(tapField(0))
  form.onBrandPickerAdd()
  assert.equal(form.data.addBrand.source, 'care')
  form.onAddBrandInput({ currentTarget: { dataset: { field: 'name' } }, detail: { value: 'Nitro' } })
  form.onAddBrandConfirm()
  await settle()
  assert.equal(form.data.displayCares[0].brand, 'Nitro/尼卓')
  assert.equal(form.data.historyModal.brand, '')
})

test('再次点开弹层：已选的品牌带上这次录入框里的，而不是上次的', (t) => {
  const form = setup(t, { equipment: '单板', brand: null })
  form.data.historyModal = { show: true, cidx: 0, equip: '单板', list: [], brand: '', scale: '', serials: '' }
  form.onHistoryBrandTap()
  assert.equal(form.data.brandPicker.selected, '')
  form.onBrandPicked(picked(1))
  form.onHistoryBrandTap()
  assert.equal(form.data.brandPicker.selected, 'Korua')
})

test('界面：开单页里两处品牌都不再用滚动选择框，改用选品牌弹层', () => {
  const dir = path.join(__dirname, '..', 'components', 'reception', 'care_recept_form')
  const wxml = fs.readFileSync(path.join(dir, 'care_recept_form.wxml'), 'utf8')
  const json = JSON.parse(fs.readFileSync(path.join(dir, 'care_recept_form.json'), 'utf8'))
  assert.doesNotMatch(wxml, /<picker\b(?![^>]*mode="date")/)
  assert.match(wxml, /bindtap="onBrandFieldTap"/)
  assert.match(wxml, /bindtap="onHistoryBrandTap"/)
  assert.match(wxml, /<brand-picker[^>]*bind:select="onBrandPicked"[^>]*bind:add="onBrandPickerAdd"[^>]*bind:close="onBrandPickerClose"/)
  assert.equal(json.usingComponents['brand-picker'], '../../brand_picker/brand_picker')
})

test('界面：新增品牌框的层级高过「选择该会员的装备」弹层，不会被它盖住', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '..', 'components', 'reception', 'care_recept_form', 'care_recept_form.wxml'), 'utf8')
  const add = wxml.match(/<van-popup show="\{\{addBrand\.show\}\}"[^>]*>/)[0]
  const history = wxml.match(/<van-popup show="\{\{historyModal\.show\}\}"[^>]*>/)[0]
  const z = (tag) => Number((tag.match(/z-index="\{?\{?\s*(\d+)/) || [])[1] || 100)
  assert.ok(z(add) > z(history), add)
})
