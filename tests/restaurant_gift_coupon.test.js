// 餐饮订单赠券：选券和张数，同桌各自扫码领，或者全部发给订单会员
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadComponent, settle, tap } = require('./reception_harness')

const gift = patch => ({ batchId: 7, name: '修刃机打蜡二选一', way: 'qr', total: 4, claimed: 0, open: true, stopped: false, staffName: '店员', time: '2027-01-02 19:00', ...patch })
const state = (gifts, member = { name: '张三', cellTail: '0001' }) => ({ canGive: true, member, templates: [{ id: 26, name: '修刃机打蜡二选一', type: '养护券' }], gifts })
async function setup(t, reply, member) {
  const calls = [], toasts = [], modals = []
  global.getApp = () => ({ globalData: { requestPrefix: 'https://mini.snowmeet.top/api/', sessionKey: 'a b', env: 'trial' } })
  global.wx = {
    request(o) {
      const [action, query] = o.url.split('/RestaurantGiftCoupon/')[1].split('?')
      calls.push([action, o.data, query])
      setImmediate(() => { const r = reply(action, o.data); typeof r === 'string' ? o.success({ statusCode: 200, data: { code: 1, message: r } }) : o.success({ statusCode: 200, data: { code: 0, data: r } }) })
    },
    showToast(o) { toasts.push(o.title) }, showLoading() {}, hideLoading() {},
    showModal(o) { modals.push(o.content); o.success({ confirm: global.wx.agree !== false }) }
  }
  const c = loadComponent('components/restaurant-gift-coupon/index.js', {}, {})
  t.after(() => { c.stopPoll(); delete global.wx; delete global.getApp })
  c.setData({ orderId: 5 }); await c.load()
  return { c, calls, toasts, modals, of: a => calls.filter(x => x[0] === a).map(x => x[1]) }
}

test('出二维码：没选券、张数不对不提交；出码后显示领取进度，领满后停止查询', async t => {
  let gifts = []
  const { c, toasts, modals, of } = await setup(t, action => action === 'Give' ? { batchId: 7, state: state(gifts = [gift()]) } : state(gifts))
  assert.equal(c.data.memberText, '张三（尾号 0001）')
  c.open(); await c.submit()
  c.pickTemplate(tap({ id: 26 }))
  for (const bad of ['', '0', '51', 'a']) { assert.equal(c.countInput({ detail: { value: bad } }), undefined); await c.submit() }
  assert.deepEqual([toasts, of('Give')], [['请选择赠券', '请填写 1～50 张', '请填写 1～50 张', '请填写 1～50 张', '请填写 1～50 张'], []])
  c.countInput({ detail: { value: '3' } }); c.step(tap({ by: 1 }))
  await Promise.all([c.submit(), c.submit()])
  const [{ requestId, ...sent }, ...more] = of('Give')
  assert.match(requestId, /^[0-9a-f-]{36}$/)
  assert.deepEqual([sent, more, modals, c.data.show], [{ orderId: 5, templateId: 26, count: 4, way: 'qr' }, [], [], false])
  assert.equal(c.data.qr.url, 'https://mini.snowmeet.top/api/RestaurantGiftCoupon/QrCode?batchId=7&sessionKey=a%20b&envVersion=trial')
  assert.equal(c.data.qr.progress, '已领 0 / 4')
  assert.ok(c._timer)
  gifts = [gift({ claimed: 4, open: false })]; await c.load()
  assert.deepEqual([c.data.qr.progress, c.data.qr.open, c._timer], ['已领 4 / 4', false, null])
})

test('全部发给会员：先核对再发，取消不发；失败重试用同一个编号，不会发两次', async t => {
  let fail = true
  const { c, toasts, modals, of } = await setup(t, action => action === 'Give' ? (fail ? '操作繁忙' : { batchId: 8, state: state([gift({ way: 'member', open: false, claimed: 4 })]) }) : state([]))
  c.open(); c.pickTemplate(tap({ id: 26 })); c.pickWay(tap({ way: 'member' })); c.countInput({ detail: { value: '4' } })
  global.wx.agree = false; await c.submit()
  assert.deepEqual([of('Give'), c.data.show, c.data.busy], [[], true, false])
  global.wx.agree = true; await c.submit()
  assert.equal(c.data.show, true)
  fail = false; await c.submit()
  assert.equal(modals[0], '给 张三（尾号 0001） 发 4 张「修刃机打蜡二选一」？')
  assert.equal(of('Give')[0].requestId, of('Give')[1].requestId)
  assert.deepEqual([toasts.at(-1), c.data.qr, c.data.gifts[0].progress], ['已发 4 张', null, '已发给会员'])
})

test('没有会员只能出二维码；二维码可以停用', async t => {
  const { c, calls } = await setup(t, action => action === 'Stop' ? { state: state([gift({ claimed: 1, open: false, stopped: true })], null) } : state([gift({ claimed: 1 })], null))
  assert.deepEqual([c.data.memberText, c.data.way], ['', 'qr'])
  c.showQr(tap({ id: 7 }))
  global.wx.agree = false; await c.stopQr()
  assert.ok(c.data.qr)
  global.wx.agree = true; await c.stopQr()
  assert.deepEqual([c.data.qr, c._timer, c.data.gifts[0].progress], [null, null, '已领 1 / 4，已停用'])
  assert.match(calls.find(x => x[0] === 'Stop')[2], /^batchId=7&/)
  await settle()
})

test('列出每张券是谁领的、几时领的、用了没有；转赠的写明给了谁', async t => {
  const row = patch => ({ code: 'c1', name: '张三', cellTail: '0001', time: '01-02 19:05', status: '未使用', usedTime: '', transferredTo: null, ...patch })
  const { c } = await setup(t, () => state([gift({ claimed: 3, tickets: [row(), row({ code: 'c2', name: '', status: '已使用', usedTime: '01-03 09:05' }),
    row({ code: 'c3', transferredTo: { name: '李四', cellTail: '0002' } })] }), gift({ batchId: 6 })]))
  assert.deepEqual(c.data.gifts[0].tickets.map(x => [x.who, x.time, x.status, x.used, x.transferText]), [
    ['张三（尾号 0001）', '01-02 19:05 领取', '未使用', false, ''],
    ['未填姓名（尾号 0001）', '01-02 19:05 领取', '已使用 01-03 09:05', true, ''],
    ['张三（尾号 0001）', '01-02 19:05 领取', '未使用', false, '已转赠给 李四（尾号 0002）']])
  assert.deepEqual(c.data.gifts[1].tickets, [])
})

test('停用且没人领过的不显示；二维码开着时被别人停用，弹窗仍显示已停用', async t => {
  let gifts = [gift(), gift({ batchId: 6, open: false, stopped: true }), gift({ batchId: 5, open: false, stopped: true, claimed: 1 }), gift({ batchId: 4 })]
  const { c } = await setup(t, () => state(gifts))
  assert.deepEqual(c.data.gifts.map(x => x.batchId), [7, 5, 4])
  c.showQr(tap({ id: 7 }))
  gifts = [gift({ open: false, stopped: true })]; await c.load()
  assert.deepEqual([c.data.gifts, c.data.qr.progress, c.data.qr.open, c._timer], [[], '已领 0 / 4，已停用', false, null])
})
