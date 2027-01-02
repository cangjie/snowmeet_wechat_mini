// 餐饮订单列表：不同状态不同颜色（用户 2027-01-02 定的配色）
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { display } = require('../utils/restaurant_order.js')
const read = ext => fs.readFileSync(path.join(__dirname, '../pages/restaurant/order_list/index.' + ext), 'utf8')

test('每种状态都有对应的颜色，没列到的用原来的样子', () => {
  const expected = { 待支付: 'unpaid', 待生成: 'no-code', 部分支付: 'partial', 支付成功: 'done', 已下单: 'free', 挂账: 'account', 挂账未结: 'account',
    挂账部分结: 'account', 挂账已结: 'account-done', 已招待: 'entertain', 部分退款: 'refund', 全额退款: 'refund', 订单关闭: 'closed', 未定义: 'other' }
  const wxss = read('wxss')
  for (const [orderStatus, tone] of Object.entries(expected)) {
    assert.equal(display({ id: 1, orderStatus }).statusTone, tone, orderStatus)
    if (tone === 'other') continue
    assert.ok(wxss.includes(`.tone--${tone} {`) && wxss.includes(`.chip--${tone} {`), tone)
  }
  assert.equal(display({ id: 1 }).statusTone, 'other')
  // 黄色只给「小程序收讫、美团还没结账」
  const meituan = (orderStatus, firstStatusName) => display({ id: 1, orderStatus, meituanSummary: { linked: true, firstStatusName } }).statusTone
  assert.equal(meituan('支付成功', '待结账'), 'meituan-open')
  assert.equal(meituan('支付成功', '已结账'), 'done')
  assert.equal(meituan('部分支付', '待结账'), 'partial')
  // 小程序没付、美团已结账：另一种橙色
  assert.equal(meituan('待支付', '已结账'), 'meituan-settled')
  assert.equal(meituan('待生成', '已结账'), 'meituan-settled')
  assert.equal(meituan('部分支付', '已结账'), 'partial')
  assert.equal(meituan('挂账未结', '已结账'), 'account')
  assert.ok(wxss.includes('.tone--meituan-settled {') && wxss.includes('.chip--meituan-settled {'))
  assert.ok(wxss.includes('.tone--meituan-open { background: #fdeab0; }') && wxss.includes('.chip--meituan-open {'))
  const wxml = read('wxml')
  assert.match(wxml, /class="order-card tone--\{\{item\.statusTone\}\}"/)
  assert.match(wxml, /class="status-chip chip--\{\{item\.statusTone\}\}"/)
  // 颜色规则要写在基础样式后面才盖得住
  assert.ok(wxss.indexOf('.status-chip {') < wxss.indexOf('.chip--unpaid'))
})
