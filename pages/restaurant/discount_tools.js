// 餐饮优惠的计算（自助收款页、订单详情页共用）。优惠列表每项：{ type, amount, reason, _key }，
// _key 标出同类只留一份的：rate 打折、oddment 抹零、entertain 整单招待、dish:美团单号:菜品序号 赠菜
const round2 = n => Math.round(Number(n) * 100) / 100
const sum = list => round2((list || []).reduce((s, d) => s + Number(d.amount || 0), 0))
const without = (list, key) => (list || []).filter(d => !d || d._key !== key)
const positive = (amount, name) => { if (!Number.isFinite(amount) || amount <= 0) throw '请输入大于0的' + name + '金额' }

function oddmentHints(baseAmount) {
  const cents = Math.round(Math.max(0, Number(baseAmount) || 0) * 100)
  const hints = []
  const frac = cents % 100
  if (frac > 0) hints.push({ label: '抹角分', amount: frac / 100 })
  const ones = cents % 1000
  if (ones > 0 && ones !== frac && baseAmount >= 10) hints.push({ label: '抹个位', amount: ones / 100 })
  return hints
}
function giftedKeys(discounts) {
  const map = {}
  for (const d of (discounts || [])) if (d && typeof d._key === 'string' && d._key.startsWith('dish:')) map[d._key.slice(5)] = true
  return map
}
const serialize = discounts => (discounts || []).map(d => ({ type: d.type, amount: d.amount, reason: d.reason || '' }))

// 库里的优惠没有 _key，按类型、原因和菜品价格认回来，撤销和重复设置才对得上
function restore(records, meituanOrders) {
  const used = {}
  return (records || []).filter(d => d && Number(d.valid) === 1 && d.sub_biz_type === 'mini_selfpay').map(d => {
    const row = { type: String(d.biz_type || '').trim(), amount: round2(d.amount), reason: String(d.memo || '').trim() }
    if (row.type === '餐饮抹零') row._key = 'oddment'
    else if (row.type === '餐饮减免' && /^\d+(\.\d+)?折$/.test(row.reason)) row._key = 'rate'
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
function rate(list, base, value, meituanOrders) {
  if (!Number.isFinite(value) || value <= 0 || value >= 10) throw '请输入 0~10 之间的折扣，如 8.5'
  const others = sum(without(without(list, 'rate'), 'oddment'))
  const before = Math.max(0, round2(base - others - excludedFromRate(list, meituanOrders)))
  const amount = round2(before * (1 - value / 10))
  if (amount <= 0) throw '没有可打折的菜品（酒水、饮料、咖啡、特调饮品不打折）'
  return without(list, 'rate').concat([{ type: '餐饮减免', amount, reason: value + '折', _key: 'rate' }])
}
function manual(list, amount, reason) {
  positive(amount, '减免')
  return (list || []).concat([{ type: '餐饮减免', amount: round2(amount), reason }])
}
function oddment(list, amount, reason) {
  positive(amount, '抹零')
  return without(list, 'oddment').concat([{ type: '餐饮抹零', amount: round2(amount), reason, _key: 'oddment' }])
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
module.exports = { round2, sum, without, oddmentHints, giftedKeys, serialize, restore, toggleDish, excludedFromRate, rate, manual, oddment, entertain, entertainAll }
