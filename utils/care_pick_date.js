// 养护装备取板时间纯函数工具：不依赖 wx / app，避免 new Date('YYYY-MM-DD') 的时区与 iOS JSCore 坑。

function pad2(n) {
  return n < 10 ? '0' + n : String(n)
}

function parseDateParts(value) {
  if (value == null || value === '') return null
  if (value instanceof Date) {
    if (isNaN(value.getTime())) return null
    return {
      year: value.getFullYear(),
      month: value.getMonth() + 1,
      day: value.getDate()
    }
  }
  if (typeof value === 'object' && value.year && value.month && value.day) {
    return {
      year: Number(value.year),
      month: Number(value.month),
      day: Number(value.day)
    }
  }
  const m = String(value).trim().match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/)
  if (!m) return null
  const year = Number(m[1])
  const month = Number(m[2])
  const day = Number(m[3])
  const probe = new Date(Date.UTC(year, month - 1, day))
  if (probe.getUTCFullYear() !== year || probe.getUTCMonth() + 1 !== month || probe.getUTCDate() !== day) {
    return null
  }
  return { year, month, day }
}

function formatYmd(parts) {
  if (!parts) return ''
  return `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`
}

function formatIsoLocalMidnight(parts) {
  if (!parts) return null
  return `${formatYmd(parts)}T00:00:00`
}

function addDaysParts(baseParts, deltaDays) {
  if (!baseParts) return null
  const d = new Date(Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + Number(deltaDays || 0)))
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate()
  }
}

function diffDays(targetParts, baseParts) {
  if (!targetParts || !baseParts) return null
  const t = Date.UTC(targetParts.year, targetParts.month - 1, targetParts.day)
  const b = Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day)
  return Math.round((t - b) / 86400000)
}

function quickPickDate(offsetDays, now = new Date()) {
  const base = parseDateParts(now)
  if (!base) return null
  return formatIsoLocalMidnight(addDaysParts(base, offsetDays))
}

function normalizePickDate(value) {
  const parts = parseDateParts(value)
  return parts ? formatIsoLocalMidnight(parts) : null
}

function formatPickDateLabel(value, now = new Date()) {
  const target = parseDateParts(value)
  const base = parseDateParts(now)
  if (!target || !base) return ''
  const d = diffDays(target, base)
  const md = `${target.month}月${target.day}日`
  if (d === 0) return `今天（${md}）`
  if (d === 1) return `明天（${md}）`
  if (d === 2) return `后天（${md}）`
  if (d === -1) return `昨天（${md}）`
  return target.year === base.year ? md : `${target.year}年${md}`
}

function formatPickDateInfo(value, now = new Date()) {
  const target = parseDateParts(value)
  const base = parseDateParts(now)
  if (!target || !base) {
    return { hasValue: false, ymd: '', iso: '', mode: '', label: '', diffDays: null, cls: '' }
  }
  const d = diffDays(target, base)
  const mode = d === 0 ? 'today' : d === 1 ? 'tomorrow' : d === 2 ? 'day_after' : 'other'
  const cls = d < 0 ? 'overdue' : d === 0 ? 'today' : d === 1 ? 'tomorrow' : 'future'
  return {
    hasValue: true,
    ymd: formatYmd(target),
    iso: formatIsoLocalMidnight(target),
    mode,
    label: formatPickDateLabel(target, base),
    diffDays: d,
    cls
  }
}

const TONE_PRIORITY = { overdue: 0, today: 1, tomorrow: 2, future: 3 }

function summarizeOrderPickDates(careRows) {
  const rows = careRows || []
  const live = rows.filter(r => r && r.statusClass !== 'cancel')
  const source = live.length > 0 ? live : rows
  const byYmd = new Map()
  source.forEach(r => {
    if (!r || !r.pickDateYmd) return
    if (!byYmd.has(r.pickDateYmd)) byYmd.set(r.pickDateYmd, r)
  })
  if (byYmd.size === 0) return { label: '', cls: '' }
  const unique = Array.from(byYmd.values()).sort((a, b) => a.pickDateYmd.localeCompare(b.pickDateYmd))
  const allClosed = live.length === 0 || live.every(r => r.statusClass === 'done' || r.statusClass === 'cancel')
  let cls = 'muted'
  if (!allClosed) {
    cls = unique.reduce((best, r) => {
      const c = r.pickDateClass || 'future'
      if (!best) return c
      return (TONE_PRIORITY[c] ?? 9) < (TONE_PRIORITY[best] ?? 9) ? c : best
    }, '') || 'future'
  }
  let label = ''
  if (unique.length === 1) label = unique[0].pickDateLabel
  else if (unique.length === 2) label = `${unique[0].pickDateLabel} / ${unique[1].pickDateLabel}`
  else label = `${unique[0].pickDateLabel} 等${unique.length}个时间`
  return { label, cls }
}

module.exports = {
  parseDateParts,
  formatYmd,
  formatIsoLocalMidnight,
  addDaysParts,
  diffDays,
  quickPickDate,
  normalizePickDate,
  formatPickDateLabel,
  formatPickDateInfo,
  summarizeOrderPickDates
}
