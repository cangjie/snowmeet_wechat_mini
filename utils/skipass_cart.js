// 雪票购物车（所有人都能用，存在本机；2026-11-06 起开放，之前只给店员）。
// 一条 = 票种 + 游玩日期 + 接收短信的手机号，相同的合并成一条、张数累加（供应商一单只能 1 张，
// 结算时后端按张数拆成一张一单）。价格只用来显示，后端结算时按当天价格行重新算。
const STORAGE_KEY = 'skipass_cart_v1'
const MAX_TICKETS = 10

// 购物车上的 distributorId（扫了教练 / 机构的订票码）只有有值时才出现；和 staffId 互斥，后扫的覆盖先扫的
function withItems(cart, items) {
  const next = { items, staffId: cart.staffId }
  if (cart.distributorId) next.distributorId = cart.distributorId
  return next
}

function emptyCart() {
  return { items: [], staffId: '' }
}

function lineKey(productId, date, cell) {
  return [productId, date, String(cell || '').trim()].join('|')
}

function load() {
  try {
    const stored = wx.getStorageSync(STORAGE_KEY)
    if (stored && Array.isArray(stored.items)) {
      const loaded = { items: stored.items.filter(it => it && it.count > 0), staffId: stored.staffId || '' }
      if (stored.distributorId) loaded.distributorId = String(stored.distributorId)
      return loaded
    }
  } catch (e) {
    // 读不到就当空车
  }
  return emptyCart()
}

function save(cart) {
  try {
    wx.setStorageSync(STORAGE_KEY, cart)
  } catch (e) {
    // 存不上不影响本次使用
  }
}

function ticketCount(cart) {
  return cart.items.reduce((n, it) => n + it.count, 0)
}

function total(cart) {
  const sum = cart.items.reduce((s, it) => s + it.price * it.count, 0)
  return Math.round(sum * 100) / 100
}

// item: { productId, title, date, cell, name, price, source }；返回 { cart, error }，出错时 cart 原样不变
function addItem(cart, item, count) {
  const n = count || 1
  if (ticketCount(cart) + n > MAX_TICKETS) {
    return { cart, error: '购物车最多 ' + MAX_TICKETS + ' 张票' }
  }
  const key = lineKey(item.productId, item.date, item.cell)
  const items = cart.items.map(it => Object.assign({}, it))
  const hit = items.find(it => it.key === key)
  if (hit) {
    hit.count += n
  } else {
    items.push({
      key, productId: item.productId, title: item.title, date: item.date, cell: String(item.cell).trim(),
      name: item.name, price: item.price, source: item.source || '', resort: item.resort || '万龙', count: n
    })
  }
  let staffId = item.staffId || cart.staffId || ''
  let distributorId = cart.distributorId || ''
  if (item.distributorId) { distributorId = String(item.distributorId); staffId = '' } else if (item.staffId) { distributorId = '' }
  const next = { items, staffId }
  if (distributorId) next.distributorId = distributorId
  return { cart: next, error: '' }
}

// delta 为 +1 / -1；减到 0 就删掉这一条；超过上限的加一返回原车
function changeCount(cart, key, delta) {
  const hit = cart.items.find(it => it.key === key)
  if (!hit) return { cart, error: '' }
  if (delta > 0 && ticketCount(cart) + delta > MAX_TICKETS) {
    return { cart, error: '购物车最多 ' + MAX_TICKETS + ' 张票' }
  }
  const items = cart.items
    .map(it => it.key === key ? Object.assign({}, it, { count: it.count + delta }) : Object.assign({}, it))
    .filter(it => it.count > 0)
  return { cart: withItems(cart, items), error: '' }
}

// 改一条的日期（带上新日期的价格）或手机号。改完和别的条目票种、日期、手机号都相同时合并成一条（张数相加，
// 价格取新的）。changes: { date?, price?, cell? }。手机号不合法返回错误，购物车不变。
const CELL_REGEX = /^1[3-9]\d{9}$/

function editLine(cart, key, changes) {
  const hit = cart.items.find(it => it.key === key)
  if (!hit) return { cart, error: '' }
  const next = Object.assign({}, hit)
  if (changes.cell !== undefined) {
    const cell = String(changes.cell).trim()
    if (!CELL_REGEX.test(cell)) return { cart, error: '请填写正确的手机号' }
    next.cell = cell
  }
  if (changes.date !== undefined) next.date = changes.date
  if (changes.price !== undefined) next.price = changes.price
  if (changes.productId !== undefined) next.productId = changes.productId
  if (changes.title !== undefined) next.title = changes.title
  if (changes.source !== undefined) next.source = changes.source
  next.key = lineKey(next.productId, next.date, next.cell)
  const items = []
  let merged = false
  cart.items.forEach(it => {
    if (it.key === key) {
      items.push(next)
    } else {
      items.push(Object.assign({}, it))
    }
  })
  const dup = items.find(it => it !== next && it.key === next.key)
  if (dup) {
    dup.count += next.count
    dup.price = next.price
    merged = true
  }
  return { cart: withItems(cart, merged ? items.filter(it => it !== next) : items), error: '' }
}

function remove(cart, key) {
  return withItems(cart, cart.items.filter(it => it.key !== key).map(it => Object.assign({}, it)))
}

// 结算请求体：后端只认商品、日期、手机号、姓名、张数
function toRequest(cart) {
  const request = {
    staffId: cart.staffId ? Number(cart.staffId) : null,
    items: cart.items.map(it => ({ productId: it.productId, date: it.date, cell: it.cell, name: it.name, count: it.count }))
  }
  // 分销商码：服务端校验启用、教练或机构、不是顾客本人；没扫码就不带这个字段
  if (cart.distributorId) request.introducerId = Number(cart.distributorId)
  return request
}

function fmtMoney(n) {
  return '¥' + (Math.round(n * 100) / 100).toFixed(2)
}

module.exports = {
  STORAGE_KEY, MAX_TICKETS, emptyCart, lineKey, load, save, ticketCount, total, addItem, changeCount, editLine, remove, toRequest, fmtMoney
}
