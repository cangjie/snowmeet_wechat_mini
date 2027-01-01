// 入库登记和到期日：显示和登记用的计算，不依赖页面
const { formatQty, specShort } = require('../../../../utils/dish_stocktake.js')
const SOON_DAYS = 30

const pad = n => String(n).padStart(2, '0')
const dayOf = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
const utc = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d) }
const daysLeft = (expire, today) => Math.round((utc(expire) - utc(today)) / 86400000)

// 到期当天还不算过期
function levelOf(expire, today) {
  const n = daysLeft(expire, today)
  return n < 0 ? 'over' : n <= SOON_DAYS ? 'soon' : ''
}

function leftText(expire, today) {
  const n = daysLeft(expire, today)
  return n < 0 ? `已过期 ${-n} 天` : n === 0 ? '今天到期' : `还有 ${n} 天`
}

// 今年的不写年份，别的年份写成 27-05-20
const shortDate = (expire, today) => (expire.slice(0, 4) === today.slice(0, 4) ? expire.slice(5) : expire.slice(2))

// 生产日期加保质期，和后端一样：没有那一天的取月底
function addMonths(date, months) {
  const [y, m, d] = date.split('-').map(Number)
  const first = new Date(Date.UTC(y, m - 1 + months, 1))
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate()
  return `${first.getUTCFullYear()}-${pad(first.getUTCMonth() + 1)}-${pad(Math.min(d, last))}`
}

// 盘点表一行里到期日相关的几个字段；开关没开时 expiry 是空的，全都不显示
function rowFields(it, today) {
  const e = it.expiry
  if (!e) return { expText: '', expLevel: '' }
  const over = e.lots.filter(x => daysLeft(x.expire_date, today) < 0)
  const first = e.lots[0]
  return {
    expText: over.length ? `已过期，还剩 ${formatQty(over.reduce((sum, x) => sum + Number(x.qty), 0))}`
      : first ? `${shortDate(first.expire_date, today)} 到期 ${formatQty(first.qty)}` : '',
    expLevel: first ? levelOf(first.expire_date, today) : ''
  }
}

// 临期商品：每个商品的每个到期日一行，早到期的在前
function soonRows(items, today) {
  const rows = []
  ;(items || []).forEach(it => ((it.expiry && it.expiry.lots) || []).forEach(x => rows.push({
    key: `${it.dish_code}__${it.dish_tag || ''}__${x.expire_date}`,
    dish_code: it.dish_code,
    dish_tag: it.dish_tag || '',
    name: it.short_name || it.dish_name || '',
    spec: specShort(it),
    expire_date: x.expire_date,
    qtyText: formatQty(x.qty),
    level: levelOf(x.expire_date, today),
    leftText: leftText(x.expire_date, today)
  })))
  return rows.sort((a, b) => a.expire_date.localeCompare(b.expire_date) || a.name.localeCompare(b.name))
}

function soonSummary(items, today) {
  const count = level => new Set(soonRows(items, today).filter(r => r.level === level).map(r => r.dish_code + r.dish_tag)).size
  const over = count('over')
  const soon = count('soon')
  return { over, soon, text: [over ? `已过期 ${over} 种` : '', soon ? `${SOON_DAYS} 天内到期 ${soon} 种` : ''].filter(Boolean).join('，') }
}

const KIND = { op: '入库', count: '首次盘点', fix: '补登' }

function inboundView(x, today) {
  const filled = x.batches.reduce((sum, b) => sum + Number(b.qty), 0)
  return Object.assign({}, x, {
    timeText: x.time.slice(5, 16),
    title: `${KIND[x.kind] || '入库'} ${formatQty(x.qty)}`,
    lines: x.batches.map((b, i) => {
      const text = [b.pack_count ? `${b.pack_count}件×${b.units_per_pack}` : '', b.loose_qty ? `散 ${b.loose_qty}` : ''].filter(Boolean).join(' ')
      return {
        key: i,
        dateText: b.expire_date,
        level: b.expire_date ? levelOf(b.expire_date, today) : '', // 到期日可以不填
        text,
        label: [text, b.expire_date ? `${b.expire_date} 到期` : ''].filter(Boolean).join(' · '),
        qtyText: formatQty(b.qty)
      }
    }),
    restText: !x.ignored && x.batches.length && filled !== Number(x.qty)
      ? (filled < x.qty ? `还有 ${formatQty(x.qty - filled)} 没登记` : `比入库多填了 ${formatQty(filled - x.qty)}`) : ''
  })
}

// 明细里每次设置总数登记的内容，按那次的时间找。只有调高总数的才有
function byOpTime(inbounds, today) {
  const map = {}
  ;(inbounds || []).filter(x => x.kind === 'op').forEach(x => { map[x.time] = { key: x.source_key, ignored: x.ignored, supplier: x.supplier || '', lines: inboundView(x, today).lines } })
  return map
}

const num = s => Number(s || 0)

// 登记表里的一行算出多少瓶、哪天到期。units 是这一行每件多少瓶，没选就只算散瓶
function countEditRow(row) {
  const months = num(row.months)
  return Object.assign({}, row, {
    qty: num(row.packs) * num(row.units) + num(row.loose),
    expireText: row.byMade ? (row.made && months ? addMonths(row.made, months) : '') : row.expire
  })
}

// 一个数量按每件多少瓶拆成件数和散瓶
function splitQty(qty, units) {
  const packs = units ? Math.floor(qty / units) : 0
  return { packs: packs ? String(packs) : '', loose: qty - packs * units ? String(qty - packs * units) : '' }
}

// limit：qty 是数量上限；exact 表示这是一次入库：到期日可以不填，合计对不上由 mismatchText 让店员确认。
// 否则是给现有库存补登：必须有到期日，也不能超过
function editProblem(rows, limit) {
  const exact = !!(limit && limit.exact)
  if (!rows.length) return exact ? '请先加一行' : '请先加一个到期日'
  for (const r of rows) {
    if (!r.qty) return '每一行都要填数量'
    if (r.byMade && r.made && !num(r.months)) return '请填保质期几个月'
    if (!r.expireText && !exact) return r.byMade ? '请选生产日期' : '请选到期日'
  }
  const diff = limit && limit.qty ? rows.reduce((sum, r) => sum + r.qty, 0) - limit.qty : 0
  return diff > 0 && !exact ? `多填了 ${formatQty(diff)}，不能超过 ${formatQty(limit.qty)}` : ''
}

// 入库登记的合计和入库数对不上时给店员看的话；对得上返回空
function mismatchText(filled, qty) {
  const diff = filled - qty
  return diff ? `系统算的入库是 ${formatQty(qty)} 瓶，你填了 ${formatQty(filled)} 瓶，${diff > 0 ? '多' : '少'} ${formatQty(Math.abs(diff))} 瓶。确认实际进货就是这么多？` : ''
}

// 盘点表「入库」那一格：todo 有还没登记的，done 都登记了，空是这段时间没有入库
function inboundMark(it) {
  const list = it.inbounds || []
  return !list.length ? '' : list.some(x => !x.registered) ? 'todo' : 'done'
}

const saveItems = rows => rows.map(r => {
  const packs = num(r.units) ? num(r.packs) : 0
  return Object.assign({ pack_count: packs, units_per_pack: packs ? num(r.units) : null, loose_qty: num(r.loose) },
    r.byMade && r.made ? { production_date: r.made, shelf_months: num(r.months) } : !r.byMade && r.expire ? { expire_date: r.expire } : {})
})

module.exports = { dayOf, daysLeft, levelOf, leftText, shortDate, addMonths, rowFields, soonRows, soonSummary, inboundView, byOpTime, countEditRow, splitQty, editProblem, mismatchText, inboundMark, saveItems }
