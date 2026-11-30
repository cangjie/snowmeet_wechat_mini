const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const root = path.join(__dirname, '..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')

test('旧版演示分包和入口已移除，正常后台仍保留', () => {
  const app = JSON.parse(read('app.json'))
  assert.equal(fs.existsSync(path.join(root, 'legacy')), false)
  assert.ok(app.pages.includes('pages/admin/admin'))
  assert.ok(!app.subPackages.some(p => p.root === 'legacy' || p.name === 'legacy'))
  assert.doesNotMatch(read('pages/admin/admin.js'), /legacy-demo|legacy_demo|\/legacy\//)
  assert.doesNotMatch(read('pages/admin/admin.wxml'), /legacy-demo|legacy_demo|旧版演示/)
})

test('移除无引用的旧 payment 组件，保留当前收款组件', () => {
  assert.equal(fs.existsSync(path.join(root, 'components/payment')), false)
  assert.equal(fs.existsSync(path.join(root, 'components/order-payment/index.js')), true)
})

test('没有使用的全局组件及其注册已移除', () => {
  const app = JSON.parse(read('app.json'))
  for (const tag of ['fui-backdrop', 'fui-swipeaction-group', 'fui-swipe-action', 'member-info', 'date-selector', 'van-divider', 'van-goods-action', 'van-goods-action-icon', 'van-grid', 'van-grid-item', 'van-dropdown-menu', 'van-dropdown-item']) {
    assert.equal(Object.hasOwn(app.usingComponents, tag), false, tag)
  }
  for (const file of ['components/firstui/fui-backdrop/fui-backdrop.js', 'components/firstui/fui-swipeaction-group/fui-swipeaction-group.js', 'components/firstui/fui-swipe-action/fui-swipe-action.js', 'components/user_info/member_info.js', 'components/date_selector/date_selector.js']) {
    assert.equal(fs.existsSync(path.join(root, file)), false, file)
  }
})
