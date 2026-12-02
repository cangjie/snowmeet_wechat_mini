// 选品牌弹层里「输入首字母筛选」的规则（utils/brand_filter.js）
const test = require('node:test')
const assert = require('node:assert/strict')
const { filterBrandOptions, pickerBrands } = require('../utils/brand_filter.js')

const brand = (brand_name, chinese_name) => ({
  brand_name,
  chinese_name: chinese_name || '',
  displayedName: chinese_name ? brand_name + '/' + chinese_name : brand_name
})

// 服务端按英文名排好序给过来
const LIST = [
  brand('Atomic', '阿托米克'),
  brand('Black Crows', '黑乌鸦'),
  brand('Blizzard', '暴风雪'),
  brand('Burton', '伯顿'),
  brand('Head', '海德'),
  brand('K2', '凯图'),
  brand('Rossi Blue'),
  // 库里有 54 个品牌的中文名是历史遗留的 undefined / null 字样
  brand('Salomon', 'undefined'),
  brand('Nidecker', 'null')
]
const names = (rows) => rows.map((r) => r.name)

test('没输入：全部原样列出，每一项带着它在原列表里的位置', () => {
  const rows = filterBrandOptions(LIST, '')
  assert.deepEqual(names(rows), LIST.map((b) => b.displayedName))
  assert.deepEqual(rows.map((r) => r.index), LIST.map((_, i) => i))
  assert.deepEqual(names(filterBrandOptions(LIST, '   ')), LIST.map((b) => b.displayedName))
  assert.deepEqual(names(filterBrandOptions(LIST, undefined)), LIST.map((b) => b.displayedName))
})

test('输入开头的字母：英文名以它开头的留下，不分大小写、不看首尾空格', () => {
  assert.deepEqual(names(filterBrandOptions(LIST, 'bur')), ['Burton/伯顿'])
  assert.deepEqual(names(filterBrandOptions(LIST, 'BUR')), ['Burton/伯顿'])
  assert.deepEqual(names(filterBrandOptions(LIST, ' h ')), ['Head/海德'])
  assert.deepEqual(names(filterBrandOptions(LIST, 'k2')), ['K2/凯图'])
})

test('留下的项带着原列表里的位置，点选时按这个位置取品牌', () => {
  const rows = filterBrandOptions(LIST, 'bur')
  assert.equal(rows.length, 1)
  assert.equal(rows[0].index, 3)
  assert.equal(LIST[rows[0].index].brand_name, 'Burton')
})

test('后面的单词开头也算：Crows 找得到 Black Crows，名字开头的排在前面', () => {
  assert.deepEqual(names(filterBrandOptions(LIST, 'c')), ['Black Crows/黑乌鸦'])
  assert.deepEqual(names(filterBrandOptions(LIST, 'b')),
    ['Black Crows/黑乌鸦', 'Blizzard/暴风雪', 'Burton/伯顿', 'Rossi Blue'])
})

test('各个单词的首字母连起来也算：bc 找到 Black Crows', () => {
  assert.deepEqual(names(filterBrandOptions(LIST, 'bc')), ['Black Crows/黑乌鸦'])
  assert.deepEqual(names(filterBrandOptions(LIST, 'BC')), ['Black Crows/黑乌鸦'])
})

test('带空格输入一个以上单词：black c 找到 Black Crows', () => {
  assert.deepEqual(names(filterBrandOptions(LIST, 'black c')), ['Black Crows/黑乌鸦'])
})

test('只认开头，不认中间：ton 找不到 Burton', () => {
  assert.deepEqual(filterBrandOptions(LIST, 'ton'), [])
})

test('输的是英文字母时不看中文名：历史遗留的 undefined / null 不会让一堆品牌冒出来', () => {
  assert.deepEqual(filterBrandOptions(LIST, 'u'), [])
  assert.deepEqual(names(filterBrandOptions(LIST, 'n')), ['Nidecker/null'])
})

test('输的是汉字：按中文名里有没有这几个字找', () => {
  assert.deepEqual(names(filterBrandOptions(LIST, '伯')), ['Burton/伯顿'])
  assert.deepEqual(names(filterBrandOptions(LIST, '托米')), ['Atomic/阿托米克'])
  assert.deepEqual(filterBrandOptions(LIST, '没有这个'), [])
})

test('列表为空或没传：返回空', () => {
  assert.deepEqual(filterBrandOptions([], 'a'), [])
  assert.deepEqual(filterBrandOptions(null, 'a'), [])
  assert.deepEqual(filterBrandOptions(undefined, ''), [])
})

test('交给弹层的品牌：只留显示名、英文名、中文名，编号和隐藏标记不带；没传返回空', () => {
  const full = Object.assign(brand('Burton', '伯顿'), { id: 5, hidden: true, origin: '美国', create_date: '2026-01-01' })
  assert.deepEqual(pickerBrands([full]), [{ displayedName: 'Burton/伯顿', brand_name: 'Burton', chinese_name: '伯顿' }])
  assert.deepEqual(pickerBrands(null), [])
  assert.deepEqual(pickerBrands(undefined), [])
})
