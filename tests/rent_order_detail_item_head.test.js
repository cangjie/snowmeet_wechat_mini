const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const DIR = path.join(__dirname, '../pages/admin/rent/rent_order_detail')
const WXML = fs.readFileSync(path.join(DIR, 'rent_order_detail.wxml'), 'utf8')
const WXSS = fs.readFileSync(path.join(DIR, 'rent_order_detail.wxss'), 'utf8')

test('rentItemCard: 租赁物名称独占整行，状态与异店标签在下一行', () => {
  const tplStart = WXML.indexOf('<template name="rentItemCard">')
  const tplEnd = WXML.indexOf('</template>', tplStart)
  const tpl = WXML.slice(tplStart, tplEnd)

  assert.doesNotMatch(tpl, /rid-head-icon/, '不应再有左侧图标挤占名称宽度')

  const titleMatch = tpl.match(/<view class="rid-head-title">([\s\S]*?)<\/view>/)
  assert.ok(titleMatch, '应存在 .rid-head-title')
  assert.match(titleMatch[1], /\{\{rentItem\.name \|\| '—'\}\}/)
  assert.doesNotMatch(titleMatch[1], /_statusLabel|pickup_shop/, '状态和异店标签不应与名称挤在同一行')

  const tagsStart = tpl.indexOf('<view class="rid-head-tags">')
  const tagsEnd = tpl.indexOf('<view class="rid-head-sub">', tagsStart)
  assert.ok(tagsStart > -1 && tagsEnd > tagsStart, '应存在 .rid-head-tags')
  const tagsBlock = tpl.slice(tagsStart, tagsEnd)
  assert.match(tagsBlock, /\{\{rentItem\._statusLabel\}\}/)
  assert.match(tagsBlock, /异店：\{\{rentItem\.pickup_shop\}\}/)
  assert.ok(tagsStart > tpl.indexOf('rid-head-title'), '标签行应在名称行之后')
})

test('rentItemCard 样式: 头部纵向排列且名称允许完整换行不截断', () => {
  const headMatch = WXSS.match(/(?:^|\n)\.rid-head\s*\{([\s\S]*?)\}/)
  assert.ok(headMatch, '应存在 .rid-head 样式')
  assert.match(headMatch[1], /flex-direction:\s*column/)

  const nameMatch = WXSS.match(/\.rid-name\s*\{([\s\S]*?)\}/)
  assert.ok(nameMatch, '应存在 .rid-name 样式')
  assert.doesNotMatch(nameMatch[1], /white-space:\s*nowrap/, '名称不应强制单行')
  assert.doesNotMatch(nameMatch[1], /text-overflow:\s*ellipsis/, '名称不应省略号截断')
})
