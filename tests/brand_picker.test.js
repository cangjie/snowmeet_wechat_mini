// 选品牌弹层组件（components/brand_picker）：弹出后可以输入首字母筛选，点一项把它在传入列表里的位置交给页面
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadComponent, settle } = require('./reception_harness')

const brand = (brand_name, chinese_name) => ({
  brand_name,
  chinese_name: chinese_name || '',
  displayedName: chinese_name ? brand_name + '/' + chinese_name : brand_name
})
const LIST = [brand('Atomic', '阿托米克'), brand('Black Crows', '黑乌鸦'), brand('Burton', '伯顿'), brand('Head', '海德')]

function load(props) {
  const picker = loadComponent('components/brand_picker/brand_picker.js', {})
  picker.setProperty('brands', LIST)
  picker.setProperty('selected', (props && props.selected) || '')
  picker.setProperty('allowAdd', !!(props && props.allowAdd))
  return picker
}
async function open(picker) {
  picker.setProperty('show', true)
  await settle()
}
const names = (picker) => picker.data.rows.map((r) => r.name)
const input = (value) => ({ detail: { value } })
const tapRow = (index) => ({ currentTarget: { dataset: { index } } })

test('弹出后列出全部品牌，已选的那一项带着已选标记', async () => {
  const picker = load({ selected: 'Burton/伯顿' })
  await open(picker)
  assert.deepEqual(names(picker), LIST.map((b) => b.displayedName))
  assert.deepEqual(picker.data.rows.filter((r) => r.picked).map((r) => r.name), ['Burton/伯顿'])
})

test('输入首字母：只留下匹配的品牌；清空输入：回到全部', async () => {
  const picker = load()
  await open(picker)
  picker.onInput(input('b'))
  assert.deepEqual(names(picker), ['Black Crows/黑乌鸦', 'Burton/伯顿'])
  picker.onInput(input('bur'))
  assert.deepEqual(names(picker), ['Burton/伯顿'])
  picker.onClear()
  assert.equal(picker.data.keyword, '')
  assert.deepEqual(names(picker), LIST.map((b) => b.displayedName))
})

test('筛选之后点一项：交给页面的是它在传入列表里的位置，不是在筛选结果里的位置', async () => {
  const picker = load()
  await open(picker)
  picker.onInput(input('bur'))
  assert.equal(picker.data.rows[0].index, 2)
  picker.onPick(tapRow(picker.data.rows[0].index))
  assert.deepEqual(picker.events, [{ name: 'select', detail: { index: 2, name: 'Burton/伯顿' } }])
})

test('筛选后没有匹配：列表为空；有「＋ 新增品牌」时仍然可以点它', async () => {
  const picker = load({ allowAdd: true })
  await open(picker)
  picker.onInput(input('zzz'))
  assert.deepEqual(picker.data.rows, [])
  picker.onAdd()
  assert.deepEqual(picker.events, [{ name: 'add', detail: undefined }])
})

test('每次弹出都从全部品牌、没有输入开始', async () => {
  const picker = load()
  await open(picker)
  picker.onInput(input('h'))
  picker.setProperty('show', false)
  await open(picker)
  assert.equal(picker.data.keyword, '')
  assert.deepEqual(names(picker), LIST.map((b) => b.displayedName))
})

test('点遮罩 / 右上角叉：通知页面关闭', async () => {
  const picker = load()
  await open(picker)
  picker.onClose()
  assert.deepEqual(picker.events, [{ name: 'close', detail: undefined }])
})

test('界面：有输入框和列表；「＋ 新增品牌」只在页面允许时才有；盖在别的弹层上面', () => {
  const dir = path.join(__dirname, '..', 'components', 'brand_picker')
  const wxml = fs.readFileSync(path.join(dir, 'brand_picker.wxml'), 'utf8')
  const json = JSON.parse(fs.readFileSync(path.join(dir, 'brand_picker.json'), 'utf8'))
  assert.equal(json.component, true)
  assert.match(wxml, /<input[^>]*bindinput="onInput"/)
  assert.match(wxml, /wx:for="\{\{rows\}\}"/)
  assert.match(wxml, /wx:if="\{\{allowAdd\}\}"[^>]*catchtap="onAdd"|catchtap="onAdd"[^>]*wx:if="\{\{allowAdd\}\}"/)
  assert.match(wxml, /<van-popup[^>]*z-index="\{\{\s*\d+\s*\}\}"/)
})
