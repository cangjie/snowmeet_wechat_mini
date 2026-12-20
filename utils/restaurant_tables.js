// 餐饮选桌用的桌台名单：采集机每天从美团抓一次，自助收款、接待开单共用。
// 名字以号码结尾的（厅1、教室2、前门桌1A）先选“厅”再选号码，前缀按美团里的顺序；其余的（后门冷柜、VIP）按拼音排在后面，点一下就选中。
const util = require('./util.js')
const STORAGE_KEY = 'restaurant_table_list'
// 从没取到过名单时用：2026-12-20 的美团桌台
const DEFAULT_TABLES = ['厅1', '厅2', '厅3', '厅4', '厅5', '厅6', '厅7', '厅8', '卡1', '卡2', '卡3', '包1', '包2', '散1', '散2', '散3', '散4', '教室1', '教室2',
  ['VIP', 'VIP'], ['咖啡吧台', 'KFBT'], ['披萨吧台', 'PSBT'], '前门桌1A', '前门桌1B', '前门桌2A', '前门桌2B', '前门桌3', '前门桌4', '前门桌5', '前门桌6', '前门桌7',
  '后门桌1', '后门桌2', ['前门冷柜', 'QMLG'], ['后门冷柜', 'HMLG']].map(t => Array.isArray(t) ? { name: t[0], pinyin: t[1] } : { name: t, pinyin: '' })

const compare = (a, b) => a < b ? -1 : a > b ? 1 : 0
const parse = name => { const m = /^(.*[^\d])(\d+[A-Za-z]?)$/.exec(name); return m ? { area: m[1], number: String(Number(m[2])) === m[2] ? Number(m[2]) : m[2] } : null }

// 返回 { areas: 前缀在前、单独的桌在后, numbers: { 前缀: [号码] } }；不在 numbers 里的 area 本身就是桌名
function layout(tables) {
  const numbers = {}, singles = []
  for (const t of tables) {
    const p = parse(t.name)
    if (!p) singles.push(t)
    else (numbers[p.area] || (numbers[p.area] = [])).push(p.number)
  }
  for (const area of Object.keys(numbers)) numbers[area].sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || compare(String(a), String(b)))
  singles.sort((a, b) => compare(String(a.pinyin || a.name).toUpperCase(), String(b.pinyin || b.name).toUpperCase()))
  return { areas: Object.keys(numbers).concat(singles.map(t => t.name)), numbers }
}
// 把桌名拆回选择状态；名单里没有的返回 null
function locate(current, name) {
  const p = parse(name || '')
  if (p && (current.numbers[p.area] || []).includes(p.number)) return p
  return current.areas.includes(name) && !current.numbers[name] ? { area: name, number: null } : null
}
const valid = tables => Array.isArray(tables) && tables.length > 0 && tables.every(t => t && typeof t.name === 'string' && t.name)

// 上次取到的名单，没有就用自带的
function cached() {
  let saved
  try { saved = wx.getStorageSync(STORAGE_KEY) } catch (_) {}
  return layout(valid(saved) ? saved : DEFAULT_TABLES)
}
// 取最新名单；取不到返回 null，页面继续用手上的
async function refresh() {
  try {
    const app = getApp()
    await app.loginPromiseNew
    const res = await util.performWebRequest(app.globalData.requestPrefix + 'MeituanCollector/Tables?sessionKey=' + encodeURIComponent(app.globalData.sessionKey))
    if (!res || !valid(res.tables)) return null
    try { wx.setStorageSync(STORAGE_KEY, res.tables) } catch (_) {}
    return layout(res.tables)
  } catch (_) { return null }
}
module.exports = { DEFAULT_TABLES, layout, locate, cached, refresh }
