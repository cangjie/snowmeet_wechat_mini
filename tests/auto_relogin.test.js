const test = require('node:test')
const assert = require('node:assert/strict')
const { wrap } = require('../utils/auto_relogin.js')

const refused = (message = '没有权限') => ({ statusCode: 200, data: { code: 1, message, data: null } })
const good = { statusCode: 200, data: { code: 0, message: '', data: 'ok' } }
const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve() }

// valid：后端现在认哪个登录；loginOk：重新登录能不能成功；level：拒绝时的说法
function setup({ staff = { id: 1 }, key = 'old%3D', loginOk = true, never = false, refusal = refused() } = {}) {
  const log = { urls: [], logins: 0 }
  const app = { globalData: { sessionKey: key, staff, member: { id: 7 } }, loginPromiseNew: Promise.resolve({}),
    retryLogin() {
      log.logins++
      return (this.loginPromiseNew = Promise.resolve().then(() => {
        if (!loginOk) { Object.assign(this.globalData, { sessionKey: '', staff: null, member: null }); return { authenticated: false } }
        this.globalData.sessionKey = 'new%3D'
        return { authenticated: true }
      }))
    } }
  const request = wrap(o => {
    log.urls.push(o.url)
    const res = !never && /sessionKey=new%(25)?3D/.test(o.url) ? good : refusal
    queueMicrotask(() => { o.success(res); if (o.complete) o.complete(res) })
    return { abort() {} }
  }, () => app)
  const send = (url, extra) => {
    const got = { success: [], complete: 0 }
    got.task = request({ url, success: r => got.success.push(r.data), complete: () => got.complete++, ...extra })
    return got
  }
  return { app, log, send }
}

test('登录过期：自动重新登录并用新的登录重发，页面只收到成功的结果', async () => {
  const { log, send } = setup()
  const got = send('https://x/api/A?sessionKey=old%3D&id=1', { method: 'POST', data: { a: 1 } })
  assert.ok(got.task.abort)
  await tick()
  assert.deepEqual(got.success.map(d => d.code), [0])
  assert.equal(got.complete, 1)
  assert.equal(log.logins, 1)
  assert.equal(log.urls[1], 'https://x/api/A?sessionKey=new%3D&id=1')
})

test('又编码过一次的写法换成新登录时也一样', async () => {
  const { log, send } = setup()
  const got = send('https://x/api/A?id=1&sessionKey=old%253D')
  await tick()
  assert.equal(log.urls[1], 'https://x/api/A?id=1&sessionKey=new%253D')
  assert.equal(got.success[0].code, 0)
})

test('几个请求同时被拒绝只登录一次', async () => {
  const { log, send } = setup()
  const all = [1, 2, 3].map(i => send('https://x/api/A?sessionKey=old%3D&id=' + i))
  await tick()
  assert.equal(log.logins, 1)
  assert.ok(all.every(g => g.success.length === 1 && g.success[0].code === 0))
})

test('重新登录后还是不行：查询不提示，提交说明原因，都不出现「没有权限」，也不反复登录', async () => {
  const { log, send } = setup({ never: true })
  const get = send('https://x/api/A?sessionKey=old%3D'); await tick()
  const post = send('https://x/api/A?sessionKey=new%3D', { method: 'POST' }); await tick()
  assert.equal(get.success[0].message, '')
  assert.equal(get.success[0].code, 1)
  assert.equal(post.success[0].message, '此操作仅管理员可用')
  assert.equal(log.logins, 1)
})

test('重新登录没成功：原来的身份还在，提交提示重试', async () => {
  const { app, send } = setup({ loginOk: false })
  const post = send('https://x/api/A?sessionKey=old%3D', { method: 'POST' }); await tick()
  assert.equal(post.success[0].message, '自动登录没有成功，请重试')
  assert.deepEqual([app.globalData.sessionKey, app.globalData.staff, app.globalData.member], ['old%3D', { id: 1 }, { id: 7 }])
})

test('请求比登录先发出：等登录完再发，不另外登录', async () => {
  const { app, log, send } = setup({ staff: null, key: '' })
  app.loginPromiseNew = Promise.resolve().then(() => { app.globalData.sessionKey = 'new%3D' })
  const got = send('https://x/api/A?sessionKey='); await tick()
  assert.equal(got.success[0].code, 0)
  assert.equal(log.logins, 0)
})

test('顾客的手机、别的错误、没有登录参数的请求都照旧', async () => {
  const customer = setup({ staff: null })
  const got = customer.send('https://x/api/A?sessionKey=old%3D'); await tick()
  assert.equal(got.success[0].message, '没有权限')
  assert.equal(customer.log.logins, 0)
  const app = { globalData: { staff: { id: 1 } } }
  const seen = []
  wrap(o => { o.success(refused('桌号无效')); o.complete() }, () => app)({ url: 'https://x?sessionKey=a', success: r => seen.push(r.data.message), complete: () => seen.push('完') })
  assert.deepEqual(seen, ['桌号无效', '完'])
  let failed = 0, done = 0
  wrap(o => { o.fail({}); o.complete({}) }, () => app)({ url: 'https://x?sessionKey=a', fail: () => failed++, complete: () => done++ })
  assert.deepEqual([failed, done], [1, 1])
})

// 美团相关接口登录过期时回的样子：状态码 401，内容里没有 code
const http401 = { statusCode: 401, data: { type: 'https://tools.ietf.org/html/rfc9110', title: 'Unauthorized', status: 401 } }

test('状态码 401 也自动重新登录并重发，提交的内容原样带上', async () => {
  const { log, send } = setup({ refusal: http401 })
  const all = [send('https://x/api/Tables?sessionKey=old%253D'), send('https://x/api/Draft?sessionKey=old%253D', { method: 'POST', data: { a: 1 } })]
  await tick()
  assert.equal(log.logins, 1)
  assert.ok(all.every(g => g.success.length === 1 && g.success[0].code === 0 && g.complete === 1))
  assert.equal(log.urls[2], 'https://x/api/Tables?sessionKey=new%253D')
})

test('重新登录后还是 401：不把 401 交给页面，也不反复登录', async () => {
  const { log, send } = setup({ refusal: http401, never: true })
  const codes = []
  send('https://x/api/A?sessionKey=old%3D', { success: r => codes.push([r.statusCode, r.data.code, r.data.message]) }); await tick()
  send('https://x/api/A?sessionKey=new%3D', { method: 'POST', success: r => codes.push([r.statusCode, r.data.code, r.data.message]) }); await tick()
  assert.deepEqual(codes, [[200, 1, ''], [200, 1, '此操作仅管理员可用']])
  assert.equal(log.logins, 1)
})

test('顾客的手机收到 401 照旧', async () => {
  const { log, send } = setup({ staff: null, refusal: http401 })
  const codes = []
  send('https://x/api/A?sessionKey=old%3D', { success: r => codes.push(r.statusCode) }); await tick()
  assert.deepEqual(codes, [401])
  assert.equal(log.logins, 0)
})
