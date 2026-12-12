// 养护订单详情「取消养护」弹窗：没填取消原因时给中文提示、必填星号变红、焦点落到原因输入框
const fs = require('fs')
const path = require('path')
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadPage, settle } = require('./reception_harness.js')

const PAGE = 'pages/admin/care/care_order_detail/care_order_detail.js'
const WXML = 'pages/admin/care/care_order_detail/care_order_detail.wxml'
const WXSS = 'pages/admin/care/care_order_detail/care_order_detail.wxss'
const waitFocus = () => new Promise(r => setTimeout(r, 200))

function setup(reason) {
  const calls = { pick: [], task: [], finishCode: [] }
  const toasts = []
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', requestPrefix: 'https://api.example/api/' } })
  global.wx = { showToast(o) { toasts.push(o.title) }, showModal() {}, showLoading() {}, hideLoading() {} }
  const page = loadPage(PAGE, {
    createCarePickByStaffPromise(careId) { calls.pick.push(careId); return new Promise(() => {}) },
    veriCareFinishCodePromise(careId) { calls.finishCode.push(careId); return new Promise(() => {}) },
    updateCareTaskStatusPromise(taskId) { calls.task.push(taskId); return new Promise(() => {}) },
    uploadFilePromise() { calls.task.push('upload'); return new Promise(() => {}) },
    stopScanQrCodePromise() { return Promise.resolve() }
  })
  page._uiState = { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} }
  page.setData({ cares: [{ id: 25693, _cancelMode: true, _cancelReason: reason, _tasks: [{ id: 9, task_name: '发板', status: '未开始' }] }] })
  page.onOpenCancelModal({ currentTarget: { dataset: { cidx: 0 } } })
  return { page, calls, toasts }
}

function cleanup(page) {
  page.onCloseCancelModal()
  delete global.getApp
  delete global.wx
}

const event = (extra) => ({ currentTarget: { dataset: Object.assign({ cidx: 0 }, extra) }, detail: {} })

const ACTIONS = {
  '扫码取板': page => page.onVeriTypeTap(event({ type: '扫码取板' })),
  '验证码（验证码也没填）': page => page.onVeriCodeConfirm(event()),
  '验证码（验证码已填）': page => { page.setData({ veriCode: '1234' }); page.onVeriCodeConfirm(event()) },
  '拍照凭证': page => page.onPickPhotoRead({ currentTarget: { dataset: { cidx: 0 } }, detail: { file: { tempFilePath: 'a.jpg' } } }),
  '店长确认': page => page.onMasterFinish(event())
}

Object.keys(ACTIONS).forEach(name => {
  test(name + '：没填取消原因时提示「请填写取消原因」、星号变红、聚焦输入框，且不提交', async () => {
    const { page, calls, toasts } = setup('   ')
    ACTIONS[name](page)
    assert.deepEqual(toasts, ['请填写取消原因'])
    assert.equal(page.data.cancelModal.reasonMissing, true)
    await waitFocus()
    assert.equal(page.data.cancelModal.reasonFocus, true)
    assert.deepEqual(calls, { pick: [], task: [], finishCode: [] })
    cleanup(page)
  })
})

test('再次点击时焦点先复位再置上（focus 只有由 false 变 true 才生效）', async () => {
  const { page } = setup('')
  ACTIONS['店长确认'](page)
  await waitFocus()
  ACTIONS['店长确认'](page)
  assert.equal(page.data.cancelModal.reasonFocus, false)
  await waitFocus()
  assert.equal(page.data.cancelModal.reasonFocus, true)
  cleanup(page)
})

test('开始填写后星号恢复；只打空格仍算没填', async () => {
  const { page } = setup('')
  ACTIONS['店长确认'](page)
  page.onCancelReasonBlur({ currentTarget: { dataset: { cidx: 0 } }, detail: { value: '  ' } })
  assert.equal(page.data.cancelModal.reasonMissing, true)
  page.onCancelReasonBlur({ currentTarget: { dataset: { cidx: 0 } }, detail: { value: '顾客改约' } })
  assert.equal(page.data.cancelModal.reasonMissing, false)
  assert.equal(page.data.cares[0]._cancelReason, '顾客改约')
  cleanup(page)
})

test('关闭弹窗后不再抢焦点，重新打开时星号和焦点是初始状态', async () => {
  const { page } = setup('')
  ACTIONS['店长确认'](page)
  page.onCloseCancelModal()
  await waitFocus()
  assert.notEqual(page.data.cancelModal.reasonFocus, true)
  page.onOpenCancelModal(event())
  assert.equal(page.data.cancelModal.reasonMissing, false)
  assert.equal(page.data.cancelModal.reasonFocus, false)
  cleanup(page)
})

test('填了原因就照常提交，不提示', async () => {
  const { page, calls, toasts } = setup('顾客改约')
  ACTIONS['扫码取板'](page)
  await settle()
  assert.deepEqual(calls.pick, [25693])
  assert.deepEqual(toasts, [])
  assert.notEqual(page.data.cancelModal.reasonMissing, true)
  cleanup(page)
})

test('模板：星号单独成元素并随状态变红，原因输入框绑定焦点', () => {
  const wxml = fs.readFileSync(path.join(__dirname, '..', WXML), 'utf8')
  const wxss = fs.readFileSync(path.join(__dirname, '..', WXSS), 'utf8')
  assert.match(wxml, /取消原因 <text class="required-mark \{\{cancelModal\.reasonMissing \? 'required-mark--error' : ''\}\}">\*<\/text>/)
  assert.match(wxml, /<textarea[^>]*focus="\{\{cancelModal\.reasonFocus\}\}"[^>]*bindinput="onCancelReasonBlur"/)
  assert.match(wxss, /\.required-mark--error\s*\{[^}]*color:\s*#e64340/i)
})
