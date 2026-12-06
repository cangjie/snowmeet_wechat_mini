const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle } = require('./reception_harness.js')

async function loadDetail(t, response) {
  global.getApp = () => ({ globalData: { sessionKey: 'session' } })
  global.wx = { showToast() {} }
  t.after(() => { delete global.getApp; delete global.wx })
  const page = loadPage('pages/admin/deposit/deposit_account_detail.js', {
    getDepositAccountDetailByStaffPromise: () => Promise.resolve(response)
  })
  page.setData({ accountId: 1 })
  page.getData()
  await settle()
  return page
}

test('按当前余额和倒序流水计算每笔交易后的余额', async t => {
  const page = await loadDetail(t, {
    account: { available: 7550 },
    balances: [
      { id: 4, amount: 7200, isCharge: true },
      { id: 3, amount: -200, isCharge: false },
      { id: 2, amount: -300, isCharge: false },
      { id: 1, amount: 850, isCharge: true }
    ]
  })
  assert.deepEqual(page.data.balances.map(x => x.balanceStr), ['¥7550.00', '¥350.00', '¥550.00', '¥850.00'])
})

test('按分计算避免浮点误差，缺少金额时不猜测更早余额', async t => {
  const page = await loadDetail(t, {
    account: { available: 0.3 },
    balances: [
      { id: 3, amount: 0.1, isCharge: true },
      { id: 2, amount: null },
      { id: 1, amount: 0.2, isCharge: true }
    ]
  })
  assert.deepEqual(page.data.balances.map(x => x.balanceStr), ['¥0.30', '¥0.20', '—'])
})
