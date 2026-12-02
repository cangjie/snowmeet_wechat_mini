// 另外三处品牌选择也换成可以输入首字母筛选的选品牌弹层（开单页那两处见 care_brand_picker.test.js）：
//   养护订单详情页的编辑面板、会员装备列表页的新增/编辑、次卡使用明细页的季卡绑定装备
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, tap } = require('./reception_harness')

const SKI = [
  { id: 1, brand_name: 'Atomic', chinese_name: '阿托米克', displayedName: 'Atomic/阿托米克' },
  { id: 2, brand_name: 'Head', chinese_name: '海德', displayedName: 'Head/海德' },
  { id: 3, brand_name: 'Rossi Blue', chinese_name: '', displayedName: 'Rossi Blue' }
]
const BOARD = [
  { id: 11, brand_name: 'Burton', chinese_name: '伯顿', displayedName: 'Burton/伯顿' },
  { id: 12, brand_name: 'Korua', chinese_name: '', displayedName: 'Korua' }
]

function globals(t) {
  const oldApp = global.getApp
  const oldWx = global.wx
  global.getApp = () => ({ globalData: { sessionKey: 'sk', requestPrefix: 'https://api.test/api/' }, loginPromiseNew: Promise.resolve() })
  global.wx = { showToast() {}, showModal: (o) => o.success && o.success({ confirm: false }), previewImage() {} }
  t.after(() => { global.getApp = oldApp; global.wx = oldWx })
}

const PAGES = [
  {
    name: '订单详情页',
    dir: 'pages/admin/care',
    file: 'care_order_detail/care_order_detail',
    json: 'pages/admin/care/care_order_detail/care_order_detail.json',
    wxml: 'pages/admin/care/care_order_detail/care_order_detail.wxml',
    load(t) {
      globals(t)
      const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', { IMAGE_HOST: 'https://img.test' })
      page.data.skiBrandList = SKI.slice()
      page.data.boardBrandList = BOARD.slice()
      page.data.cares = [{ id: 7, equipment: '双板', brand: 'Head/海德', _editing: true }]
      return page
    },
    setType: (page, type) => { page.data.cares[0].equipment = type },
    setBrand: (page, brand) => { page.data.cares[0].brand = brand },
    open: (page) => page.onBrandFieldTap(tap({ cidx: 0 })),
    brand: (page) => page.data.cares[0].brand,
    withType: true,
    addDialog: (page) => page.data.addBrand
  },
  {
    name: '会员装备页',
    json: 'pages/careadmin/member_equips/member_equips.json',
    wxml: 'pages/careadmin/member_equips/member_equips.wxml',
    load(t) {
      globals(t)
      const page = loadPage('pages/careadmin/member_equips/member_equips.js', { IMAGE_HOST: 'https://img.test' })
      page.data.skiBrandList = SKI.slice()
      page.data.boardBrandList = BOARD.slice()
      page.data.editor = Object.assign({}, page.data.editor, { show: true, equipment: '双板', brand: 'Head/海德' })
      return page
    },
    setType: (page, type) => { page.data.editor.equipment = type },
    setBrand: (page, brand) => { page.data.editor.brand = brand },
    open: (page) => page.onBrandFieldTap(),
    brand: (page) => page.data.editor.brand,
    withType: true,
    addDialog: (page) => page.data.addBrand
  },
  {
    name: '次卡使用页',
    json: 'pages/mine/punchcard_usage.json',
    wxml: 'pages/mine/punchcard_usage.wxml',
    load(t) {
      globals(t)
      const page = loadPage('pages/mine/punchcard_usage.js', {})
      page.data.skiBrandList = SKI.slice()
      page.data.boardBrandList = BOARD.slice()
      page.data.equipType = '双板'
      page.data.equipBrand = 'Head/海德'
      return page
    },
    setType: (page, type) => { page.data.equipType = type },
    setBrand: (page, brand) => { page.data.equipBrand = brand },
    open: (page) => page.onBrandFieldTap(),
    brand: (page) => page.data.equipBrand,
    withType: true,
    addDialog: (page) => page.data.addBrand
  }
]

const picked = (index) => ({ detail: { index } })
const names = (page) => page.data.brandPicker.brands.map((b) => b.displayedName)

for (const p of PAGES) {
  test(`${p.name}：点品牌弹出选品牌弹层，列出这个类型的品牌，已选的带着打勾，末尾有「＋ 新增品牌」`, (t) => {
    const page = p.load(t)
    p.open(page)
    assert.equal(page.data.brandPicker.show, true)
    assert.deepEqual(names(page), SKI.map((b) => b.displayedName))
    assert.equal(page.data.brandPicker.selected, 'Head/海德')
    assert.equal(page.data.brandPicker.allowAdd, true)
    assert.deepEqual(page.data.brandPicker.brands[0], { displayedName: 'Atomic/阿托米克', brand_name: 'Atomic', chinese_name: '阿托米克' })
  })

  test(`${p.name}：单板列单板品牌；还没选品牌时没有打勾`, (t) => {
    const page = p.load(t)
    p.setType(page, '单板')
    p.setBrand(page, '')
    p.open(page)
    assert.deepEqual(names(page), BOARD.map((b) => b.displayedName))
    assert.equal(page.data.brandPicker.selected, '')
  })

  test(`${p.name}：在弹层里点一个品牌，品牌换成它，弹层关掉`, (t) => {
    const page = p.load(t)
    p.open(page)
    page.onBrandPicked(picked(2))
    assert.equal(p.brand(page), 'Rossi Blue')
    assert.equal(page.data.brandPicker.show, false)
  })

  test(`${p.name}：在弹层里点「＋ 新增品牌」，弹层关掉，打开新增品牌的填写框`, (t) => {
    const page = p.load(t)
    p.open(page)
    page.onBrandPickerAdd()
    assert.equal(page.data.brandPicker.show, false)
    assert.equal(p.addDialog(page).show, true)
    assert.equal(p.addDialog(page).name, '')
    assert.equal(p.addDialog(page).chineseName, '')
  })

  test(`${p.name}：点遮罩 / 叉关掉弹层，品牌不变`, (t) => {
    const page = p.load(t)
    p.open(page)
    page.onBrandPickerClose()
    assert.equal(page.data.brandPicker.show, false)
    assert.equal(p.brand(page), 'Head/海德')
  })

  test(`${p.name}：界面不再用滚动选择框选品牌，改用选品牌弹层`, () => {
    const root = path.join(__dirname, '..')
    const wxml = fs.readFileSync(path.join(root, p.wxml), 'utf8')
    const json = JSON.parse(fs.readFileSync(path.join(root, p.json), 'utf8'))
    assert.doesNotMatch(wxml, /<picker\b[^>]*(?:[Bb]rand)/)
    assert.match(wxml, /bindtap="onBrandFieldTap"/)
    assert.match(wxml, /<brand-picker[^>]*bind:select="onBrandPicked"[^>]*bind:add="onBrandPickerAdd"[^>]*bind:close="onBrandPickerClose"/)
    assert.equal(json.usingComponents['brand-picker'], '/components/brand_picker/brand_picker')
  })
}

test('次卡使用页：还没选装备类型时点品牌不弹', (t) => {
  const page = PAGES[2].load(t)
  page.data.equipType = ''
  page.onBrandFieldTap()
  assert.equal(page.data.brandPicker.show, false)
})

test('订单详情页：弹层里点「＋ 新增品牌」后，新增的是点开弹层的那一套装备的品牌', (t) => {
  const page = PAGES[0].load(t)
  page.data.cares = [{ id: 6, equipment: '单板', brand: null }, { id: 7, equipment: '双板', brand: 'Head/海德' }]
  page.onBrandFieldTap(tap({ cidx: 1 }))
  page.onBrandPickerAdd()
  assert.equal(page.data.addBrand.cidx, 1)
  page.data.brandPicker.show = true
  page.onBrandPicked(picked(0))
  assert.equal(page.data.cares[1].brand, 'Atomic/阿托米克')
  assert.equal(page.data.cares[0].brand, null)
})

test('会员装备页：在弹层里选了品牌之后，新增/编辑框里的品牌就是它；换装备类型时品牌清空', (t) => {
  const page = PAGES[1].load(t)
  page.onBrandFieldTap()
  page.onBrandPicked(picked(0))
  assert.equal(page.data.editor.brand, 'Atomic/阿托米克')
  page.onEditorEquipTap({ currentTarget: { dataset: { equip: '单板' } } })
  assert.equal(page.data.editor.brand, '')
  page.onBrandFieldTap()
  assert.deepEqual(names(page), BOARD.map((b) => b.displayedName))
})

test('次卡使用页：换装备类型时，原品牌在新类型里没有就作废；弹层里列的是新类型的品牌', (t) => {
  const page = PAGES[2].load(t)
  page.onEquipTypeTap({ currentTarget: { dataset: { equip: '单板' } } })
  assert.equal(page.data.equipBrand, '')
  page.onBrandFieldTap()
  assert.deepEqual(names(page), BOARD.map((b) => b.displayedName))
})
