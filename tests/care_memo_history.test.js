// 养护订单详情页：订单备注 & 装备单项备注修改记录，以及实时输入保存（onEditFieldInput）。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle, tap } = require('./reception_harness.js')

const PAGE = 'pages/admin/care/care_order_detail/care_order_detail.js'
const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages/admin/care/care_order_detail/care_order_detail.wxml'), 'utf8')

function loadDetail(stubs = {}) {
  const calls = { orderHistory: [], careHistory: [], updateCare: [] }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { id: 10, title_level: 100 } } })
  global.wx = { showToast() {}, showModal() {} }
  const page = loadPage(PAGE, {
    IMAGE_HOST: 'https://img.example',
    getOrderMemoHistoryPromise(orderId, sessionKey) {
      calls.orderHistory.push([orderId, sessionKey])
      return stubs.orderHistory ? stubs.orderHistory(orderId) : Promise.resolve([
        { time: '2026-11-29T14:05:00', staffName: '王店员', from: '下午取', to: '' },
        { time: '2026-11-29T13:50:00', staffName: '管理员', from: '', to: '下午取' }
      ])
    },
    getCareMemoHistoryPromise(careId, sessionKey) {
      calls.careHistory.push([careId, sessionKey])
      return stubs.careHistory ? stubs.careHistory(careId) : Promise.resolve([
        { time: '2026-11-29T14:00:00', staffName: '店员', from: '板底划痕', to: '轻修刃+打蜡' }
      ])
    },
    updateCarePromise(payload, scene) {
      calls.updateCare.push({ payload, scene })
      return Promise.resolve({})
    }
  })
  delete global.getApp
  page._uiState = { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} }
  page.loadOrder = () => {}
  return { page, calls, done() { delete global.wx } }
}

const careItem = (extra = {}) => Object.assign({
  id: 7, order_id: 11, equipment: '双板', brand: 'APO', scale: '178', memo: '轻修刃',
  careImages: [], tasks: [{ id: 1, care_id: 7, task_name: '安全检查', status: '已完成', sort: 10, valid: 1 }], valid: 1
}, extra)

test('顶部订单备注「修改记录」：调用订单备注历史接口并展示改前/改后/操作人/时间', async () => {
  const { page, calls, done } = loadDetail()
  page.setData({ order: { id: 11, code: 'WF_YH_261129_00011' } })

  page.onShowOrderMemoHistory()
  assert.equal(page.data.memoHistory.show, true)
  assert.equal(page.data.memoHistory.loading, true)
  assert.equal(page.data.memoHistory.title, '订单备注修改记录')
  assert.equal(page.data.memoHistory.subTitle, 'WF_YH_261129_00011')
  assert.deepEqual(calls.orderHistory, [[11, 'sk']])

  await settle()
  const h = page.data.memoHistory
  assert.equal(h.loading, false)
  assert.equal(h.failed, false)
  assert.deepEqual(h.rows.map(r => [r.fromText, r.toText, r.staffName]), [
    ['下午取', '（已清空）', '王店员'],
    ['（无）', '下午取', '管理员']
  ])
  assert.match(h.rows[0].timeStr, /2026-11-29 14:05/)
  done()
})

test('装备单项备注「修改记录」：无论只读还是编辑态都能查看该装备自己的备注修改记录', async () => {
  const { page, calls, done } = loadDetail()
  const rendered = page._renderCare(careItem({ memo: '' }))
  page.setData({ cares: [rendered] })

  page.onShowCareMemoHistory(tap({ cidx: 0 }))
  assert.deepEqual(calls.careHistory, [[7, 'sk']])
  assert.equal(page.data.memoHistory.title, '装备备注修改记录')
  assert.equal(page.data.memoHistory.subTitle, rendered._title)
  await settle()
  assert.deepEqual(page.data.memoHistory.rows.map(r => [r.fromText, r.toText, r.staffName]), [
    ['板底划痕', '轻修刃+打蜡', '店员']
  ])
  done()
})

test('备注历史：无记录与加载失败时状态收口；关闭弹窗后丢弃迟到响应', async () => {
  let resolveLate
  const { page, done } = loadDetail({
    orderHistory: () => new Promise(r => { resolveLate = r }),
    careHistory: () => Promise.reject(new Error('network'))
  })
  page.setData({ order: { id: 11, code: 'WF_YH_11' }, cares: [page._renderCare(careItem())] })

  page.onShowOrderMemoHistory()
  page.onCloseMemoHistory()
  resolveLate([{ time: '2026-11-29T12:00:00', staffName: 'X', from: 'A', to: 'B' }])
  await settle()
  assert.equal(page.data.memoHistory.show, false)
  assert.deepEqual(page.data.memoHistory.rows, [])

  page.onShowCareMemoHistory(tap({ cidx: 0 }))
  await settle()
  assert.equal(page.data.memoHistory.loading, false)
  assert.equal(page.data.memoHistory.failed, true)
  done()
})

test('输入长度和备注未触发 blur 就直接点保存，仍提交最新输入值', () => {
  const { page, calls, done } = loadDetail()
  const raw = careItem()
  page._rawCares = [JSON.parse(JSON.stringify(raw))]
  page.setData({ cares: [page._renderCare(raw)] })

  page.onEditFieldInput({ currentTarget: { dataset: { cidx: 0, field: 'scale' } }, detail: { value: '182' } })
  page.onEditFieldInput({ currentTarget: { dataset: { cidx: 0, field: 'memo' } }, detail: { value: '  新备注内容  ' } })
  page.onEditSave(tap({ cidx: 0 }))

  assert.equal(calls.updateCare.length, 1)
  assert.equal(calls.updateCare[0].payload.scale, '182')
  assert.equal(calls.updateCare[0].payload.memo, '新备注内容')
  done()
})

test('WXML：顶部订单备注、装备只读备注、装备编辑备注都有「修改记录」入口，且共用 memoHistory 弹窗', () => {
  const topStart = wxml.indexOf('class="order-memo-block"')
  const topMemo = wxml.slice(topStart, wxml.indexOf('</block>', topStart))
  assert.match(topMemo, /catchtap="onShowOrderMemoHistory">修改记录</)
  assert.equal((wxml.match(/catchtap="onShowCareMemoHistory">修改记录</g) || []).length, 2)
  const popup = wxml.slice(wxml.indexOf('memoHistory.show'), wxml.indexOf('<!-- 新增品牌 -->'))
  assert.match(popup, /改前：\{\{row\.fromText\}\}/)
  assert.match(popup, /改后：\{\{row\.toText\}\}/)
})
