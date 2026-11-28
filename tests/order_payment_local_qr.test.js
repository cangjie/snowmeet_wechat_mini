const test = require('node:test')
const assert = require('node:assert/strict')
const { loadComponent, settle } = require('./reception_harness')

const png = Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]).buffer
async function waitFor(predicate) {
  for (let i = 0; i < 100; i++) {
    const value = predicate()
    if (value) return value
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  throw new Error('等待二维码请求超时')
}
function setup(t, local = true) {
  let imageRequest = null
  let nextId = 40
  global.getApp = () => ({ globalData: { requestPrefix: local ? 'https://localhost:5001/api/' : 'https://mini.snowmeet.top/api/', sessionKey: 'test', domainName: 'localhost:5001' } })
  const calls = []
  const toasts = []
  global.wx = {
    request(o) {
      calls.push(o)
      if (o.url.includes('MediaHelper/GetQRCode')) { imageRequest = o; return }
      setImmediate(() => o.success({ statusCode: 200, data: { code: 0, data: o.url.includes('Payment/') ? { id: ++nextId, order_id: 12 } : {} } }))
    },
    arrayBufferToBase64: data => Buffer.from(data).toString('base64'),
    showToast(o) { toasts.push(o.title) }, showLoading() {}, hideLoading() {},
    env: { USER_DATA_PATH: '/user' }
  }
  const c = loadComponent('components/order-payment/index.js', {}, { orderId: 12 })
  c.setData({ order: { id: 12 }, payMethod: 'wechat' })
  c.initWebSocket = () => {}
  c.startStatusPolling = () => {}
  c.closeSocket = () => {}
  t.after(() => { delete global.wx; delete global.getApp })
  return { c, calls, toasts, image: () => imageRequest }
}

test('本地微信和支付宝二维码通过 wx.request 加载为 PNG', async t => {
  const { c, image } = setup(t)
  c.showWepayQrCode(); await waitFor(image)
  assert.equal(image().responseType, 'arraybuffer')
  image().success({ statusCode: 200, data: png }); await settle()
  assert.match(c.data.qrCodeUrl, /^data:image\/png;base64,/)
  assert.equal(c.data.paymentId, 41)
  c.setData({ payMethod: 'alipay' })
  c.showAlipayMiniQrCode(); await waitFor(() => image() && image().url.includes('alipays'))
  image().success({ statusCode: 200, data: png }); await settle()
  assert.match(c.data.qrCodeUrl, /^data:image\/png;base64,/)
  assert.equal(c.data.paymentId, 42)
})

test('切换支付方式后迟到的本地二维码不能覆盖新状态', async t => {
  const { c, image } = setup(t)
  c.showWepayQrCode(); await waitFor(image)
  const old = image()
  c.onMethodTap({ currentTarget: { dataset: { method: 'other' } } })
  old.success({ statusCode: 200, data: png }); await settle()
  assert.equal(c.data.payMethod, 'other')
  assert.equal(c.data.qrCodeUrl, '')
  assert.equal(c.data.loadingQr, false)
})

test('正式域名继续直接使用图片地址', async t => {
  const { c, image } = setup(t, false)
  c.showWepayQrCode(); await settle()
  assert.match(c.data.qrCodeUrl, /^https:\/\/mini\.snowmeet\.top\/api\/MediaHelper\/GetQRCode/)
  assert.equal(image(), null)
})

test('本地图片加载失败时提示并结束加载状态', async t => {
  const { c, image, toasts } = setup(t)
  c.showWepayQrCode()
  const request = await waitFor(image)
  request.fail({ errMsg: 'request:fail' }); await settle()
  assert.equal(c.data.qrCodeUrl, '')
  assert.equal(c.data.loadingQr, false)
  assert.deepEqual(toasts, ['二维码加载失败，请重试'])
})

test('正式域名分享仍通过下载图片', async t => {
  const { c } = setup(t, false)
  c.setData({ qrCodeUrl: 'https://mini.snowmeet.top/api/MediaHelper/GetQRCode?qrCodeText=test' })
  let downloaded, shared
  wx.downloadFile = o => { downloaded = o.url; o.success({ statusCode: 200, tempFilePath: '/tmp/qrcode.png' }) }
  wx.showShareImageMenu = o => { shared = o.path }
  c.onShareQrCode()
  assert.equal(downloaded, c.data.qrCodeUrl)
  assert.equal(shared, '/tmp/qrcode.png')
})

test('本地二维码分享时先保存 PNG 到本地文件', async t => {
  const { c } = setup(t)
  c.setData({ qrCodeUrl: 'data:image/png;base64,iVBORw0KGgo=' })
  let saved, shared
  wx.getFileSystemManager = () => ({ writeFile(o) { saved = o; o.success() } })
  wx.showShareImageMenu = o => { shared = o.path }
  c.onShareQrCode()
  assert.equal(saved.encoding, 'base64')
  assert.equal(saved.data, 'iVBORw0KGgo=')
  assert.equal(shared, '/user/payment_share_qr.png')
})

test('身份核验二维码也能在本地加载，取消后迟到的图片不会出现', async t => {
  const { c, image } = setup(t)
  c._startVerifyPolling = () => {}
  c._stopVerifyPolling = () => {}
  c._openWechatVerify('writeoff')
  const first = await waitFor(image)
  assert.equal(first.responseType, 'arraybuffer')
  first.success({ statusCode: 200, data: png }); await settle()
  assert.match(c.data._verifyQrUrl, /^data:image\/png;base64,/)
  c._openWechatVerify('writeoff')
  const second = image()
  c.onWechatVerifyCancel()
  second.success({ statusCode: 200, data: png }); await settle()
  assert.equal(c.data._verifyShow, false)
  assert.equal(c.data._verifyQrUrl, '')
})
