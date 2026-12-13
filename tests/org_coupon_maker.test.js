// 分销商「发放优惠券」（2026-12-13）：按管理员释放的模板批次发单张券（小程序卡片 / 二维码），领取时才生成。
const test = require('node:test')
const assert = require('node:assert/strict')
const api = require('../pages/coach/common/api.js')
const { loadPage, settle } = require('./reception_harness.js')

const OK = data => ({ code: 0, message: '', data })
const ERR = (code, message) => ({ code, message, data: null })

function setup(t, handler) {
  const app = { loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', requestPrefix: 'https://x/api/', env: 'trial' } }
  const calls = [], modals = [], toasts = []
  global.getApp = () => app
  global.wx = {
    hideShareMenu() {},
    showToast(o) { toasts.push(o.title) },
    showModal(o) { modals.push(o.title); o.success && o.success({ confirm: true }) },
    navigateTo() {},
    stopPullDownRefresh() {},
    createCanvasContext() {
      return {
        drawImage() {}, setTextAlign() {}, setTextBaseline() {}, setFillStyle() {}, setFontSize() {},
        measureText: s => ({ width: String(s || '').length * 20 }), fillText() {},
        draw(_r, cb) { cb && cb() }
      }
    },
    getImageInfo(o) { o.success && o.success({ path: '/tmp/bg.jpg' }) },
    canvasToTempFilePath(o) { o.success && o.success({ tempFilePath: '/tmp/cover.jpg' }) }
  }
  api.setTransport(o => {
    const url = o.url.replace('https://x/api/', '').split('?')[0]
    calls.push({ url, body: o.data })
    const res = handler(url, o.data)
    setImmediate(() => o.success({ statusCode: 200, data: res }))
  })
  t.after(() => { delete global.getApp; delete global.wx; api.setTransport(o => wx.request(o)) })
  return { calls, modals, toasts }
}

test('发放优惠券页：展示管理员释放的批次，点分享二维码占 1 个名额并打开二维码', async t => {
  const s = setup(t, (url, body) => {
    if (url === 'Distributor/ListMyCouponQuota') return OK({
      canIssue: true, reason: '', name: '张教练',
      batches: [{
        id: 5, templateId: 16, name: '老顾客券', memo: '说明', batchMemo: '12月',
        status: 'active', templateValid: true, templateExpired: false, validityText: '长期有效',
        total: 10, issued: 1, claimed: 0, pending: 1, remaining: 9, canShare: true, createDate: '2026-12-13T10:00:00',
        shares: [{ id: 101, status: 'issued', channel: 'card', sharePath: '/pages/coach/coupon_claim/coupon_claim?s=tok101', canReshare: true, canRevoke: true, invalidatedByBatch: false, createDate: '2026-12-13T10:05:00' }]
      }]
    })
    if (url === 'Distributor/CreateMyCouponShare') return OK({ shareId: 102, quotaBatchId: body.quotaBatchId, name: '老顾客券', channel: body.channel, sharePath: '/pages/coach/coupon_claim/coupon_claim?s=tok102' })
    return OK({})
  })
  const page = loadPage('pages/coach/coupon_maker/coupon_maker.js', {})
  page.onReady()
  await page.onLoad(); await settle()
  assert.equal(page.data.blocked, '')
  assert.equal(page.data.batches.length, 1)
  assert.equal(page.data.batches[0].statusText, '可发放')
  await page.onShareQr({ currentTarget: { dataset: { id: 5, name: '老顾客券' } } }); await settle()
  assert.ok(s.calls.some(c => c.url === 'Distributor/CreateMyCouponShare' && c.body.quotaBatchId === 5 && c.body.channel === 'qr'))
  assert.equal(page.data.qr.show, true)
  assert.match(page.data.qr.url, /Distributor\/GetCouponShareQr\?sessionKey=sk&shareId=102/)
})

test('发放优惠券页：分享小程序卡片在 promise 里占名额；再次分享已有待领记录不新占名额；撤回退回名额', async t => {
  const s = setup(t, url => {
    if (url === 'Distributor/ListMyCouponQuota') return OK({ canIssue: true, reason: '', name: '张教练', batches: [] })
    if (url === 'Distributor/CreateMyCouponShare') return OK({ shareId: 201, name: '老顾客券', sharePath: '/pages/coach/coupon_claim/coupon_claim?s=tok201' })
    if (url === 'Distributor/RevokeMyCouponShare') return OK({ shareId: 101, quotaBatchId: 5 })
    return OK({})
  })
  const page = loadPage('pages/coach/coupon_maker/coupon_maker.js', {})
  await page.onLoad(); await settle()

  // 从批次点「分享小程序卡片」
  const share1 = page.onShareAppMessage({ target: { dataset: { batchId: 5, name: '老顾客券', cover: '/tmp/c.jpg' } } })
  const resolved = await share1.promise
  assert.equal(resolved.path, '/pages/coach/coupon_claim/coupon_claim?s=tok201')
  assert.equal(s.calls.filter(c => c.url === 'Distributor/CreateMyCouponShare').length, 1)

  // 从发放记录点「再次分享」（已有 path）→ 不再调 CreateMyCouponShare
  const share2 = page.onShareAppMessage({ target: { dataset: { path: '/pages/coach/coupon_claim/coupon_claim?s=tok101', name: '老顾客券', cover: '/tmp/c.jpg' } } })
  assert.equal(share2.path, '/pages/coach/coupon_claim/coupon_claim?s=tok101')
  assert.equal(share2.promise, undefined)
  assert.equal(s.calls.filter(c => c.url === 'Distributor/CreateMyCouponShare').length, 1)

  // 撤回待领取分享
  await page.onRevokeShare({ currentTarget: { dataset: { id: 101 } } }); await settle()
  assert.ok(s.calls.some(c => c.url === 'Distributor/RevokeMyCouponShare' && c.body.shareId === 101))
})

test('发放优惠券页：非分销商被拦截（code 3）', async t => {
  setup(t, () => ERR(3, '你还不是教练或机构'))
  const page = loadPage('pages/coach/coupon_maker/coupon_maker.js', {})
  await page.onLoad(); await settle()
  assert.equal(page.data.blocked, '你还不是教练或机构')
})
