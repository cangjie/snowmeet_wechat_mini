const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage } = require('./reception_harness.js')

const pages = [
  ['租赁', 'pages/admin/rent/new_rent_list', 8],
  ['养护', 'pages/admin/care/care_order_list', 5],
]
for (const [name, file, index] of pages) {
  test(name + '储值筛选默认全部，传递选择并可与手机查询叠加', async () => {
    let calls = []
    global.getApp = () => ({ globalData: { sessionKey: 'session', IMAGE_HOST: '' } })
    global.wx = { showToast() {} }
    const p = loadPage(file + '.js', { IMAGE_HOST: '', getRentOrdersByStaffPagedPromise: (...args) => { calls.push(args); return new Promise(() => {}) } })
    assert.equal(p.data.queryOptions[index].key, 'hasDeposit')
    assert.equal(p._buildQueryParams().hasDeposit, null)
    for (const [value, expected] of [['true', true], ['false', false], ['null', null]]) {
      p.setQueryOptionValue('hasDeposit', value)
      p.setData({ cell: '7788' })
      assert.equal(p._buildQueryParams().hasDeposit, expected)
      p.getData(1, 10)
      assert.equal(calls.at(-1)[29], expected)
    }
    const wxml = fs.readFileSync(path.join(__dirname, '..', file + '.wxml'), 'utf8')
    assert.match(wxml, /id="hasDeposit"/)
    assert.match(wxml, /含储值/)
    assert.match(wxml, /不含储值/)
  })

  test(name + '旧后端忽略筛选时不展示误导性结果', async () => {
    global.getApp = () => ({ globalData: { sessionKey: 'session', IMAGE_HOST: '' } })
    let toast
    global.wx = { showToast(value) { toast = value.title } }
    const unavailable = Object.assign(new Error('后端尚未支持储值筛选'), { code: 'DEPOSIT_FILTER_UNAVAILABLE' })
    const p = loadPage(file + '.js', { IMAGE_HOST: '', getRentOrdersByStaffPagedPromise: () => Promise.reject(unavailable) })
    p.setQueryOptionValue('hasDeposit', 'true')
    p.setData({ orders: [{ id: 1 }], total: 1, querying: true })
    p.getData(1, 10)
    await new Promise(resolve => setImmediate(resolve))
    assert.equal(p.data.total, 0)
    assert.deepEqual(p.data.orders, [])
    assert.equal(p.data.querying, false)
    assert.equal(toast, '后端尚未支持储值筛选')
  })
}

test('指定储值筛选时，旧后端未确认过滤会报错而不是展示全部', async () => {
  global.getApp = () => ({ globalData: { requestPrefix: 'https://example.test/api/' } })
  const dataPath = require.resolve('../utils/data.js')
  delete require.cache[dataPath]
  const data = require(dataPath)
  let requested
  global.wx = { request: opts => { requested = opts.url; opts.success({ statusCode: 200, data: { code: 0, data: { items: [], total: 0 } } }) } }
  const args = Array(30).fill(null); args[14] = 'test'; args[25] = 1; args[26] = 10; args[29] = true
  await assert.rejects(data.getRentOrdersByStaffPagedPromise(...args), e => e.code === 'DEPOSIT_FILTER_UNAVAILABLE')
  assert.match(requested, /hasDeposit=true/)
  global.wx.request = opts => { requested = opts.url; opts.success({ statusCode: 200, data: { code: 0, data: { items: [], total: 0, depositFilterApplied: true } } }) }
  args[29] = false
  assert.equal((await data.getRentOrdersByStaffPagedPromise(...args)).total, 0)
  assert.match(requested, /hasDeposit=false/)
  global.wx.request = opts => { requested = opts.url; opts.success({ statusCode: 200, data: { code: 0, data: { items: [], total: 0 } } }) }
  args[29] = null
  assert.equal((await data.getRentOrdersByStaffPagedPromise(...args)).total, 0)
  assert.doesNotMatch(requested, /hasDeposit=/)
  delete require.cache[dataPath]
})
