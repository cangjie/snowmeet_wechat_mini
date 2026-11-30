const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const read = name => fs.readFileSync(path.join(root, name), 'utf8')

test('新旧版都不再注册聚合支付页面，同时保留普通收款页面', () => {
  const app = JSON.parse(read('app.json'))
  const pages = [...app.pages, ...app.subPackages.flatMap(p => p.pages.map(page => `${p.root}/${page}`))]
  assert.equal(pages.filter(p => /(?:^|\/)unipay\/|(?:^|\/)uni_pay$/.test(p)).length, 0)
  assert.ok(pages.includes('pages/order/payment_entry'))
  assert.ok(pages.includes('pages/payment/settle/index'))
  for (const dir of ['pages/admin/unipay', 'legacy/pages/admin/unipay']) {
    assert.equal(fs.existsSync(path.join(root, dir)), false)
  }
  assert.equal(fs.existsSync(path.join(root, 'legacy/pages/payment/uni_pay.js')), false)
})

test('新旧版员工首页均无聚合支付入口或跳转', () => {
  for (const dir of ['pages/admin', 'legacy/pages/admin'].filter(dir => fs.existsSync(path.join(root, dir)))) {
    assert.doesNotMatch(read(`${dir}/admin.wxml`), /id=["']unipay["']|聚合支付/)
    assert.doesNotMatch(read(`${dir}/admin.js`), /["']unipay["']|\/unipay\//)
  }
})
