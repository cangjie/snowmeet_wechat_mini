// 品牌列表页的纯函数：搜索、行上的文字、合并确认框的文字

// 英文名、中文名、旧名字里有关键字就算匹配，不分大小写；顺序不变
function filterBrands(rows, keyword) {
  const key = String(keyword || '').trim().toLowerCase()
  const list = rows || []
  if (!key) return list.slice()
  return list.filter(row => [row.brand_name, row.chinese_name].concat(row.aliases || [])
    .some(name => String(name || '').toLowerCase().indexOf(key) >= 0))
}

function countsText(row) {
  return '养护 ' + (row.careCount || 0) + ' · 装备 ' + (row.equipmentCount || 0)
}

function aliasText(row) {
  return row.aliases && row.aliases.length ? '旧名字：' + row.aliases.join('、') : ''
}

function mergeConfirmText(preview) {
  const lines = [
    '把「' + preview.fromName + '」合并到「' + preview.toName + '」',
    '养护记录 ' + preview.careCount + ' 条、顾客装备 ' + preview.equipmentCount + ' 件、季卡 ' + preview.cardCount + ' 张会改过去。',
    '合并后「' + preview.fromName + '」就没有了，小程序里不能撤销。'
  ]
  if (preview.hidesAfterMerge) lines.push('「' + preview.toName + '」是隐藏品牌，合并后选品牌时看不到它。')
  return lines.join('\n')
}

module.exports = { filterBrands, countsText, aliasText, mergeConfirmText }
