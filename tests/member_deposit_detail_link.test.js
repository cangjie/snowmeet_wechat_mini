const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle } = require('./reception_harness.js')

function setup(t, search, phone = '13800000000') {
  global.getApp = () => ({ globalData: { sessionKey: 'session' }, loginPromiseNew: Promise.resolve() })
  global.wx = {
    showLoading() {}, hideLoading() {},
    navigateTo(o) { this.url = o.url },
    showToast(o) { this.toast = o.title },
    showActionSheet(o) { this.sheet = o }
  }
  t.after(() => { delete global.getApp; delete global.wx })
  const page = loadPage('pages/admin/member/member_detail.js', { searchDepositAccountsByStaffPromise: search })
  page.setData({ memberId: 15271, member: { phone } })
  return page
}

test('按会员 ID 确认账户后直接打开流水，手机号相同的其他会员不会误跳转', async t => {
  const page = setup(t, () => Promise.resolve({ total: 2, items: [
    { memberId: 123, accounts: [{ id: 10 }] },
    { memberId: 15271, accounts: [{ id: 20 }] }
  ] }))
  page.gotoDepositDetails()
  await settle()
  assert.equal(wx.url, '/pages/admin/deposit/deposit_account_detail?accountId=20')
})

test('没有手机号时继续分页寻找指定会员，多个账户可以选择', async t => {
  const calls = []
  const page = setup(t, (cell, index) => {
    calls.push([cell, index])
    return Promise.resolve(index === 1
      ? { total: 101, items: [{ memberId: 1, accounts: [{ id: 1 }] }] }
      : { total: 101, items: [{ memberId: 15271, accounts: [
        { id: 21, type: '服务储值', available: 7550 }, { id: 22, type: '现金预存', available: 10 }
      ] }] })
  }, '')
  page.gotoDepositDetails()
  await settle()
  assert.deepEqual(calls, [['', 1], ['', 2]])
  assert.equal(wx.sheet.itemList.length, 2)
  wx.sheet.success({ tapIndex: 1 })
  assert.equal(wx.url, '/pages/admin/deposit/deposit_account_detail?accountId=22')
})

test('无账户时提示，查询失败后可以重试', async t => {
  let attempt = 0
  const page = setup(t, () => ++attempt === 1
    ? Promise.reject(new Error('network'))
    : Promise.resolve({ total: 0, items: [] }))
  page.gotoDepositDetails()
  await settle()
  assert.equal(page._loadingDepositDetails, false)
  page.gotoDepositDetails()
  await settle()
  assert.equal(wx.toast, '暂无储值账户')
  assert.equal(wx.url, undefined)
})
