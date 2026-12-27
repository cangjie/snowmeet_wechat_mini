// 支付卡片的封面（2026-12-27 用户定）：把店铺、日期、订单号、明细、优惠和待付金额画在图上，不用点开就能看到。
// 只画付款页本来就给顾客看的内容，不画手机号、姓名、券码。画不出来时用 logo，不影响发卡片。
// 用到的页面要在 wxml 根部放 <canvas type="2d" id="payCardCanvas" class="...">。
const util = require('./util.js')
const items = require('./order_items.js')

const CANVAS_ID = 'payCardCanvas'
const WIDTH = 500, HEIGHT = 400, LEFT = 24, RIGHT = 476
// 明细从大到小四档：note 是说明另起一行的行高，0 = 说明跟在名称后面
const SIZES = [{ font: 26, row: 46, note: 34 }, { font: 22, row: 35, note: 0 }, { font: 21, row: 31, note: 0 }, { font: 18, row: 26, note: 0 }]
const TIMEOUT_MS = 2500      // 微信最多等 3 秒，超了就用 logo
const TITLES = { '租赁': '租赁订单', '养护': '养护订单', '零售': '零售订单', '餐饮': '餐饮账单' }
const money = (n) => util.showAmount(n || 0)

// 订单 → 封面内容：lines 是明细（name 一行，note 是它下面的小字，right 靠右），notes 是金额区左边的小字
function fromOrder(order, amount) {
  const type = String((order && order.type) || '').trim()
  let lines = []
  if (type === '养护') {
    lines = (order.cares || []).filter((c) => c && c.valid != 0 && !c.is_cancel)
      .map((c) => ({ name: items.careTitle(c), note: items.careServices(c), right: money(items.careAmount(c)) }))
  } else if (type === '租赁') {
    lines = (order.rentals || []).filter((r) => r && r.valid != 0).map((r) => ({
      name: items.rentalTitle(r),
      note: '日租金 ' + money(items.rentalDaily(r)) + ((r.rentItems || []).length > 1 ? ' · ' + r.rentItems.length + ' 件' : ''),
      right: '押金 ' + money(r.guaranty)
    }))
  } else if (type === '零售') {
    lines = (order.retails || []).filter((r) => r && r.valid != 0)
      .map((r) => ({ name: items.retailTitle(r), note: items.isEntertain(r) ? '招待' : '', right: money(r.deal_price) }))
  } else if (type === '餐饮') {
    lines = (order.restaurantLines || []).map((l) => ({ name: '桌号 ' + (l.table_no || '未登记'), note: l.entertain ? '招待' : '', right: money(l.amount) }))
    if (!lines.length && order.restaurantInfo && order.restaurantInfo.table_no) lines = [{ name: '桌号 ' + order.restaurantInfo.table_no }]
  }
  const off = type === '餐饮' && order.restaurantManualDiscountAmount != null ? order.restaurantManualDiscountAmount : order.discountAmount
  const notes = []
  if (Number(off) > 0) notes.push('已优惠 ' + money(off))
  if (Number(order.paidAmount) > 0) notes.push('已支付 ' + money(order.paidAmount))
  return { type, shop: order.shop || '', code: order.code || '', date: order.biz_date ? util.formatDate(new Date(order.biz_date)) : '', lines, notes, amount }
}

// 餐饮支付页：顾客看到的账单（SelfPayCustomerBill）
function fromBill(bill) {
  const lines = (bill.dishes || []).map((d) => ({ name: d.name + (d.isGift ? '（赠）' : ''), right: [d.qtyStr, d.amountStr].filter(Boolean).join('  ') }))
  const off = (bill.discounts || []).map((d) => d.name + ' ' + d.amountStr)
  return { type: '餐饮', table: bill.tablesText || '', lines: lines.length ? lines : (bill.lines || []).map((l) => ({ name: l.name, right: l.amountStr })),
    notes: off.concat(bill.paidStr ? ['已支付 ' + bill.paidStr] : []), amountStr: bill.dueStr }
}

function clip(ctx, text, width) {
  const value = String(text || '').replace(/\s+/g, ' ').trim()
  if (ctx.measureText(value).width <= width) return value
  const chars = Array.from(value)
  while (chars.length && ctx.measureText(chars.join('') + '…').width > width) chars.pop()
  return chars.join('') + '…'
}

function draw(ctx, info) {
  const text = (value, x, y, size, color, opt) => {
    const o = opt || {}
    ctx.font = (o.bold ? 'bold ' : '') + size + 'px sans-serif'
    ctx.textAlign = o.right ? 'right' : 'left'; ctx.fillStyle = color
    const shown = clip(ctx, value, o.width || RIGHT - LEFT)
    ctx.fillText(shown, x, y)
    return ctx.measureText(shown).width
  }
  ctx.textBaseline = 'middle'
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, WIDTH, HEIGHT)
  ctx.fillStyle = '#2496c4'; ctx.fillRect(0, 0, WIDTH, 70)
  const titleWidth = text(TITLES[info.type] || '订单', LEFT, 36, 34, '#ffffff', { bold: true, width: 200 })
  text(info.table ? '桌号 ' + info.table : info.shop, RIGHT, 37, 24, '#ffffff', { right: true, width: RIGHT - LEFT - titleWidth - 20 })

  let y = 70
  const meta = [info.date, info.code].filter(Boolean).join('   ')
  if (meta) { text(meta, LEFT, 93, 20, '#7a8a94'); y = 112 }

  // 明细区到 y=296：放得下就用大字、说明另起一行；放不下缩小字号，说明跟在名称后面；还放不下的合成一句
  const lines = info.lines || [], room = 298 - y
  const size = SIZES.find((z) => lines.reduce((h, l) => h + z.row + (l.note ? z.note : 0), 0) <= room) || SIZES[SIZES.length - 1]
  const max = Math.floor(room / size.row)
  const shown = size.note || lines.length <= max ? lines : lines.slice(0, max - 1)
  shown.forEach((line) => {
    const mid = y + size.row / 2 + 2
    const right = line.right ? text(line.right, RIGHT, mid, size.font - 2, '#1f2d36', { right: true, width: 230 }) + 14 : 0
    const free = RIGHT - LEFT - right
    const name = text(line.name, LEFT, mid, size.font, '#1f2d36', { bold: !!size.note, width: line.note && !size.note ? free * 0.68 : free })
    y += size.row
    if (!line.note) return
    if (size.note) { text(line.note, LEFT, mid + size.note, 22, '#5c6d78'); y += size.note }
    else if (free - name > 50) text(line.note, LEFT + name + 10, mid, size.font - 3, '#5c6d78', { width: free - name - 10 })
  })
  if (shown.length < lines.length) text('…… 共 ' + lines.length + ' 项，点开看全部', LEFT, y + size.row / 2, size.font - 1, '#7a8a94')

  ctx.fillStyle = '#dfe7ec'; ctx.fillRect(LEFT, 304, RIGHT - LEFT, 2)
  const due = info.amountStr || (Number(info.amount) > 0 ? money(info.amount) : '')
  const dueWidth = due ? text(due, RIGHT, 352, 48, '#d9480f', { right: true, bold: true, width: 300 }) : 0
  const notes = info.notes || []
  text(due ? '待支付' : '点开付款', LEFT, notes.length ? 332 : 352, 28, '#1f2d36', { bold: true, width: RIGHT - LEFT - dueWidth - 12 })
  if (notes.length) text(notes.join('  '), LEFT, 370, 19, '#5c6d78', { width: RIGHT - LEFT - dueWidth - 12 })
}

function render(page, info) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('生成支付卡片封面超时')), TIMEOUT_MS)
    const fail = (err) => { clearTimeout(timer); reject(err || new Error('生成支付卡片封面失败')) }
    try {
      wx.createSelectorQuery().in(page).select('#' + CANVAS_ID).fields({ node: true, size: true }).exec((result) => {
        try {
          const canvas = result && result[0] && result[0].node
          if (!canvas) return fail(new Error('没有封面画布'))
          canvas.width = WIDTH * 2; canvas.height = HEIGHT * 2
          const ctx = canvas.getContext('2d')
          ctx.scale(2, 2)
          draw(ctx, info)
          wx.canvasToTempFilePath({ canvas, x: 0, y: 0, width: WIDTH * 2, height: HEIGHT * 2, destWidth: WIDTH * 2, destHeight: HEIGHT * 2,
            fileType: 'jpg', quality: 0.9,
            success: (r) => { if (!r || !r.tempFilePath) return fail(); clearTimeout(timer); resolve(r.tempFilePath) }, fail }, page)
        } catch (err) { fail(err) }
      })
    } catch (err) { fail(err) }
  })
}

// 同一页面共用一个画布，排队画；内容没变就用画好的那张，失败的下次重画
function prepare(page, info) {
  const key = JSON.stringify(info)
  const state = page._payCardCover || (page._payCardCover = { key: '', path: '', promise: null, queue: Promise.resolve() })
  if (state.key === key && state.promise) return state.promise
  const job = state.queue.then(() => render(page, info))
  Object.assign(state, { key, path: '', promise: job, queue: job.catch(() => {}) })
  job.then((path) => { if (state.key === key) state.path = path },
    (err) => { console.warn('支付卡片封面没有生成', err); if (state.key === key) { state.key = ''; state.promise = null } })
  return job
}

// 提前画好，点发送时不用等；info 为空或画不出来都不影响页面
const warm = (page, info) => { if (info) prepare(page, info).catch(() => {}) }

// 给卡片配封面：画好了直接用；还没画好就让微信等一下，等不到用 card 自带的 logo
function withCover(page, card, info) {
  if (!info) return card
  const job = prepare(page, info)
  const state = page._payCardCover
  if (state.path) return Object.assign({}, card, { imageUrl: state.path })
  return Object.assign({}, card, { promise: job.then((imageUrl) => Object.assign({}, card, { imageUrl }), () => card) })
}

module.exports = { CANVAS_ID, fromOrder, fromBill, draw, prepare, warm, withCover }
