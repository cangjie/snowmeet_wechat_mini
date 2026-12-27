// 顾客看到的订单明细文案：付款页（payment_entry）和支付卡片封面（pay_card_image）共用。
const careTitle = (care) => {
  const parts = []
  if (care.equipment) parts.push(care.equipment)
  if (care.brand) parts.push(String(care.brand).split('/')[0])
  if (care.scale) parts.push(care.scale + 'cm')
  return parts.join(' · ') || '养护装备'
}

// 文案口径对齐开单页 _svcChips
const careServices = (care) => {
  const svcs = []
  if (care.summer == 'now') svcs.push('非雪季·寄存')
  else if (care.summer == 'later') svcs.push('非雪季·先双项')
  else {
    if (care.maintain_board == 1) svcs.push(care.need_edge == 1 ? '修刃+养板' : '养板')
    else if (care.need_edge == 1 && care.need_wax == 1) svcs.push('双项(修刃+热蜡)')
    else if (care.need_edge == 1) svcs.push('修刃')
    else if (care.need_wax == 1) svcs.push('热蜡')
    if (care.free_wax == 1) svcs.push('机打蜡')
    if (care.need_unwax == 1 && care.need_wax != 1 && care.maintain_board != 1) svcs.push('刮蜡')
    if (care.seal_board == 1) svcs.push('封板')
    if (care.urgent == 1) svcs.push('立等')
  }
  if (care.repair_memo) svcs.push('维修(' + care.repair_memo + ')')
  if (care.warranty) svcs.push('质保')
  if (care.entertain) svcs.push('招待')
  return svcs.join('、') || '-'
}

const careAmount = (care) => (care.common_charge || 0) + (care.repair_charge || 0) - (care.discount || 0) - (care.ticket_discount || 0)

const rentalTitle = (rental) => rental.name || (rental.rentItems && rental.rentItems[0] && rental.rentItems[0].name) || '租赁'

// 日租金优先使用开单时配置的 pricePresets（付款前 rental_detail 尚未生成，totalRentalAmount=0）
const rentalDaily = (rental) => {
  const preset = (rental.pricePresets || []).reduce((sum, p) => sum + (p.price || 0) - (p.discount || 0), 0)
  return preset > 0 ? preset : (rental.totalRentalAmount || 0)
}

const retailTitle = (line) => (line.product && line.product.name) || line.retail_type || '商品'
const isEntertain = (line) => String(line.order_type || '').trim() === '招待'

module.exports = { careTitle, careServices, careAmount, rentalTitle, rentalDaily, retailTitle, isEntertain }
