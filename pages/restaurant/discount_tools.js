// 餐饮优惠的计算（自助收款页、订单详情页共用）。优惠列表每项：{ type, amount, reason, _key }，
// _key 标出同类只留一份的：rate 打折表格、oddment 抹零（只有以前的订单有）、entertain 整单招待、dish:美团单号:菜品序号 赠菜
const round2 = n => Math.round(Number(n) * 100) / 100
const sum = list => round2((list || []).reduce((s, d) => s + Number(d.amount || 0), 0))
const without = (list, key) => (list || []).filter(d => !d || d._key !== key)
const positive = (amount, name) => { if (!Number.isFinite(amount) || amount <= 0) throw '请输入大于0的' + name + '金额' }

function giftedKeys(discounts) {
  const map = {}
  for (const d of (discounts || [])) if (d && typeof d._key === 'string' && d._key.startsWith('dish:')) map[d._key.slice(5)] = true
  return map
}
const serialize = discounts => (discounts || []).map(d => ({ type: d.type, amount: d.amount, reason: d.reason || '' }))

// 打折的原因写“8.5折”，实减手动改过的写“8.5折 手动”（后端只认前一种，美团加菜后才按折扣重算），不打折只填实减的写“手动减免”
const RATE_REASON = /^(\d+(?:\.\d+)?)折( 手动)?$/
const MANUAL_REASON = '手动减免'

// 后端给的优惠没有 _key，按类型、原因和菜品价格认回来，撤销和重复设置才对得上
function withKeys(rows, meituanOrders) {
  const used = {}
  let rated = false
  return (rows || []).map(d => {
    const row = { type: String(d.type || '').trim(), amount: round2(d.amount), reason: String(d.reason || '').trim() }
    if (row.type === '餐饮抹零') row._key = 'oddment'
    else if (row.type === '餐饮减免' && !rated && (RATE_REASON.test(row.reason) || row.reason === MANUAL_REASON)) { row._key = 'rate'; rated = true }
    else if (row.type === '餐饮招待' && row.reason === '整单招待') row._key = 'entertain'
    else if (row.type === '餐饮赠菜') {
      for (const mt of (meituanOrders || [])) {
        const dish = (mt.dishes || []).find(x => !x.isReturned && !x.isGift && x.name === row.reason
          && round2(x.totalPrice) === row.amount && !used[mt.orderNo + ':' + x.idx])
        if (dish) { used[mt.orderNo + ':' + dish.idx] = true; row._key = 'dish:' + mt.orderNo + ':' + dish.idx; break }
      }
    }
    return row
  })
}
const restore = (records, meituanOrders) => withKeys((records || [])
  .filter(d => d && Number(d.valid) === 1 && d.sub_biz_type === 'mini_selfpay')
  .map(d => ({ type: d.biz_type, amount: d.amount, reason: d.memo })), meituanOrders)
function toggleDish(list, orderNo, idx, name, price) {
  const key = 'dish:' + orderNo + ':' + idx
  return (list || []).some(d => d._key === key) ? without(list, key)
    : (list || []).concat([{ type: '餐饮赠菜', amount: round2(price), reason: name, _key: key }])
}
// 不参与打折的菜（酒水、饮料、咖啡、特调饮品，后端标 noRateDiscount）合计；退掉的、赠送的本来就不收钱，不算
function excludedFromRate(list, meituanOrders) {
  const gifted = giftedKeys(list)
  return round2((meituanOrders || []).reduce((total, mt) => total + (mt.dishes || [])
    .filter(d => d.noRateDiscount && !d.isReturned && !d.isGift && !gifted[mt.orderNo + ':' + d.idx])
    .reduce((s, d) => s + (Number(d.totalPrice) || 0), 0), 0))
}
// 打折表格里一列的各行金额。percent：付百分之几（85 就是八五折，100 是不打折）；actual：手动改过的实减，没改传 null
function column(list, base, percent, actual, meituanOrders) {
  const rest = without(without(without(list, 'rate'), 'oddment'), 'entertain')
  const total = Math.max(0, round2((Number(base) || 0) - sum(rest)))
  const drink = Math.min(total, excludedFromRate(list, meituanOrders))
  const food = round2(total - drink)
  // 先换成分再乘，免得小数误差少算一分
  const auto = round2(Math.round(Math.round(food * 100) * (1000 - Math.round(percent * 10)) / 1000) / 100)
  const reduced = actual == null ? auto : round2(actual)
  const oddment = sum((list || []).filter(d => d._key === 'oddment'))
  return { total, food, drink, after: round2(total - auto), auto, reduced, paid: round2(total - reduced - oddment) }
}
// 现在选的是哪一档：{ percent, manual, amount }，没打折是 100
function currentRate(list) {
  const d = (list || []).find(x => x._key === 'rate')
  if (!d) return { percent: 100, manual: false, amount: 0 }
  const m = RATE_REASON.exec(d.reason || '')
  return { percent: m ? round2(Number(m[1]) * 10) : 100, manual: !m || !!m[2], amount: d.amount }
}
// “自定义”列填的折扣：88 是 88%，填 8.8 也按 8.8 折算
function parsePercent(text) {
  const n = Number(text)
  const percent = Math.round((n > 0 && n < 10 ? n * 10 : n) * 10) / 10
  if (!String(text).trim() || !Number.isFinite(percent) || percent <= 0 || percent >= 100) throw '请输入 1~99 之间的折扣，如 88'
  return percent
}
// 选一档折扣、或手动改实减（actual），整单只留一份
function setRate(list, base, percent, actual, meituanOrders) {
  const rest = without(list, 'rate')
  if (actual != null && (!Number.isFinite(actual) || actual < 0)) throw '请输入正确的实减金额'
  const col = column(rest, base, percent, actual, meituanOrders)
  if (col.paid < 0) throw '实减不能超过可减的金额'
  const manual = col.reduced !== col.auto
  if (percent < 100 && col.auto <= 0 && !manual) throw '没有可打折的菜品（酒水、饮料、咖啡、特调饮品不打折）'
  if (col.reduced <= 0) return rest
  const reason = percent < 100 ? round2(percent / 10) + '折' + (manual ? ' 手动' : '') : MANUAL_REASON
  return rest.concat([{ type: '餐饮减免', amount: col.reduced, reason, _key: 'rate' }])
}
// 赠菜、招待变了以后：折扣按剩下的菜重算（手动改过的实减不动，只是不超过剩下的金额），整单招待补足到 0
function rebalance(list, base, meituanOrders) {
  let next = list || []
  const now = currentRate(next)
  if (next.some(d => d._key === 'rate')) {
    const col = column(next, base, now.percent, null, meituanOrders)
    const amount = now.manual ? Math.min(now.amount, Math.max(0, col.paid + col.auto)) : col.auto
    next = amount > 0 ? next.map(d => d._key === 'rate' ? { ...d, amount: round2(amount) } : d) : without(next, 'rate')
  }
  if (next.some(d => d._key === 'entertain')) {
    const left = round2(base - sum(without(next, 'entertain')))
    next = left > 0 ? next.map(d => d._key === 'entertain' ? { ...d, amount: left } : d) : without(next, 'entertain')
  }
  return next
}
function entertain(list, amount, reason) {
  positive(amount, '招待')
  return (list || []).concat([{ type: '餐饮招待', amount: round2(amount), reason }])
}
function entertainAll(list, base) {
  const rest = without(list, 'entertain')
  const amount = Math.max(0, round2(base - sum(rest)))
  if (amount <= 0) throw '当前应收已为0'
  return rest.concat([{ type: '餐饮招待', amount, reason: '整单招待', _key: 'entertain' }])
}
module.exports = { round2, sum, without, giftedKeys, serialize, withKeys, restore, toggleDish, excludedFromRate, column, currentRate, parsePercent, setRate, rebalance, entertain, entertainAll }
