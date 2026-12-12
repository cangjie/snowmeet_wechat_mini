// 养护订单详情页：含包 / 含杖的展示与非编辑字段在保存时的保留，以及装备信息编辑面板仅保留「品牌 / 长度 / 序列号 / 备注」。
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, tap } = require('./reception_harness.js')

const PAGE = 'pages/admin/care/care_order_detail/care_order_detail.js'
const taskOf = (name, status, sort) => ({ id: sort + 1, care_id: 7, task_name: name, status, sort, valid: 1 })
const tasks = () => [taskOf('安全检查', '已完成', 10), taskOf('发板', '未开始', 60)]

function detail() {
  const calls = { update: [], toasts: [] }
  global.getApp = () => ({ loginPromiseNew: Promise.resolve(), globalData: { sessionKey: 'sk', staff: { id: 5, title_level: 100 } } })
  global.wx = { showToast(o) { calls.toasts.push(o.title) } }
  const page = loadPage(PAGE, {
    IMAGE_HOST: 'https://img.example',
    updateCarePromise(payload, scene) { calls.update.push({ payload, scene }); return Promise.resolve({}) }
  })
  delete global.getApp
  page._uiState = { expanded: {}, veriType: {}, safeCheck: {}, cancelReason: {} }
  page.loadOrder = () => {}
  return { page, calls, done() { delete global.wx } }
}
const rendered = (page, extra) => page._renderCare(Object.assign({ id: 7, order_id: 11, equipment: '双板', brand: 'ATOMIC', scale: '170', careImages: [], tasks: tasks() }, extra || {}))

test('装备卡的服务 chip：含包有「含包」带包图标，含杖有「含杖」带杖图标，都没带的没有；附件一行写雪包 / 雪杖', () => {
  const { page, done } = detail()
  const bag = rendered(page, { with_bag: true })
  const bagChip = bag._chips.find(c => c.text === '含包')
  assert.deepEqual([bagChip.cls, bagChip.icon], ['chip-extra chip-extra--bag', '/images/care/icon-bag.svg'])
  assert.equal(bag._chips.some(c => c.text === '含杖'), false)
  assert.equal(bag._extrasText, '雪包')
  const pole = rendered(page, { with_pole: true })
  const poleChip = pole._chips.find(c => c.text === '含杖')
  assert.deepEqual([poleChip.cls, poleChip.icon], ['chip-extra chip-extra--pole', '/images/care/icon-pole.svg'])
  assert.equal(pole._extrasText, '雪杖')
  const none = rendered(page, { with_bag: null, with_pole: null })
  assert.equal(none._chips.some(c => c.text === '含包' || c.text === '含杖'), false)
  assert.equal(none._extrasText, '')
  const both = rendered(page, { with_bag: true, with_pole: true })
  assert.deepEqual(both._chips.filter(c => c.text === '含包' || c.text === '含杖').map(c => c.text), ['含包', '含杖'])
  assert.equal(both._extrasText, '雪包 雪杖')
  const board = rendered(page, { equipment: '单板', with_bag: true })
  assert.equal(board._extrasText, '雪包')
  done()
})

function saved(page, calls, raw, patch) {
  const care = rendered(page, Object.assign({}, raw, patch))
  page.setData({ cares: [care] })
  page._rawCares = [JSON.parse(JSON.stringify(Object.assign({ id: 7, order_id: 11, careImages: [], tasks: tasks() }, raw)))]
  page.onEditSave(tap({ cidx: 0 }))
  return calls.update.at(-1).payload
}

test('保存装备信息：仅提交品牌、长度、序列号、备注的修改；原有的含包/含杖/鞋长/前脚/其他附件原样保留', () => {
  const { page, calls, done } = detail()
  const bag = saved(page, calls, {
    equipment: '双板',
    brand: 'APO',
    scale: '170',
    boot_length: '295',
    with_bag: true,
    with_pole: false,
    others_associates: '护具'
  }, { brand: 'Atomic', scale: '175', serials: 'S-9', memo: '轻磨刃' })
  assert.equal(bag.brand, 'Atomic')
  assert.equal(bag.scale, '175')
  assert.equal(bag.serials, 'S-9')
  assert.equal(bag.memo, '轻磨刃')
  assert.equal(bag.boot_length, '295')
  assert.equal(bag.others_associates, '护具')
  assert.deepEqual([bag.with_bag, bag.with_pole], [true, false])

  const both = saved(page, calls, { equipment: '双板', with_bag: true, with_pole: true }, {})
  assert.deepEqual([both.with_bag, both.with_pole], [true, true])

  const board = saved(page, calls, { equipment: '单板', board_front: '左', with_pole: true }, {})
  assert.equal(board.board_front, '左')
  assert.deepEqual([board.with_bag, board.with_pole], [false, false])
  done()
})

// ---------------- 页面结构 ----------------
const wxml = fs.readFileSync(path.join(__dirname, '..', 'pages/admin/care/care_order_detail/care_order_detail.wxml'), 'utf8')

test('模板：chip 带小图标；附件一行用 _extrasText；编辑面板只保留品牌/长度/序列号/备注四项', () => {
  assert.match(wxml, /<view wx:for="\{\{care\._chips\}\}"[^>]*class="chip \{\{chip\.cls\}\}"><image wx:if="\{\{chip\.icon\}\}" class="chip-icon" src="\{\{chip\.icon\}\}"/)
  assert.match(wxml, /care\._extrasText/)
  assert.doesNotMatch(wxml, /care\.with_pole \? '雪杖 '/)
  const panel = wxml.slice(wxml.indexOf('class="edit-panel"'), wxml.indexOf('<!-- 打印：'))
  assert.match(panel, /品牌/)
  assert.match(panel, /长度\(cm\)/)
  assert.match(panel, /序列号/)
  assert.match(panel, /备注/)
  assert.doesNotMatch(panel, /鞋长|前脚|onBoardFrontTap|雪包|雪杖|onWithBagTap|onWithPoleTap|其他附件|装备照片|onEditPhotoRead|onEditPhotoDelete/)
})
