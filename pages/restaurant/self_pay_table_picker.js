// 自助收款两个页面共用的桌号选择：出码页（先选桌）和扫码后的页面（修改桌号和金额）
const tableList = require('../../utils/restaurant_tables.js')
const CUSTOM = '自定义'
// “散台”不在美团名单里也保留，不分号码，点一下直接加入
const WALK_IN = '散台'

function money(s) { return /^(?:0|[1-9]\d{0,7})(?:\.\d{1,2})?$/.test(s) && Number(s) <= 10000000 }
function defaultAmounts(tables, total) { return tables.map((t, i) => ({ ...t, amount: i === 0 ? (total == null ? '' : String(total)) : '0' })) }
const withExtra = areas => areas.filter(a => a !== CUSTOM && a !== WALK_IN).concat(WALK_IN, CUSTOM)
function initialData() {
  const list = tableList.layout(tableList.DEFAULT_TABLES)
  return { areas: withExtra(list.areas), tableNumbers: list.numbers, area: '', numbers: [], custom: '', tables: [], totalAmount: null }
}

// 页面需自行置好 this._editing、this._defaultAllocation
const methods = {
  // 页面打开时调一次：先用上次的名单，再取当天最新的
  async loadTableList() {
    this.applyTableList(tableList.cached())
    this.applyTableList(await tableList.refresh())
  },
  applyTableList(list) {
    if (!list) return
    const area = this.data.area
    this.setData({ areas: withExtra(list.areas), tableNumbers: list.numbers, numbers: list.numbers[area] || [],
      area: area === CUSTOM || list.numbers[area] ? area : '' })
  },
  // 点一下就选中的桌（后门冷柜、散台），不用再选号码
  isSingleTable(area) { return area !== CUSTOM && !this.data.tableNumbers[area] },
  areaTap(e) {
    const area = e.currentTarget.dataset.area
    if (this.isSingleTable(area)) { this.setData({ area: '', numbers: [], custom: '' }); return this.add(area) }
    this._editing = true
    this.setData({ area, numbers: this.data.tableNumbers[area] || [], custom: '' })
  },
  numberTap(e) { return this.add(this.data.area + e.currentTarget.dataset.number) },
  customInput(e) { this._editing = true; this.setData({ custom: e.detail.value }) },
  addCustom() { return this.add(this.data.custom.trim()) },
  add(tableNo) {
    if (!tableNo || tableNo.length > 30) return wx.showToast({ title: '请输入桌号', icon: 'none' })
    if (this.data.tables.some(x => x.tableNo === tableNo)) return wx.showToast({ title: '桌号已选择', icon: 'none' })
    if (this.data.tables.length >= 20) return wx.showToast({ title: '最多选择20桌', icon: 'none' })
    this._editing = true
    const tables = this.data.tables.concat({ tableNo, amount: '0' })
    this.setData({ tables: this._defaultAllocation ? defaultAmounts(tables, this.data.totalAmount) : tables, custom: '' })
  },
  remove(e) { const tables = this.data.tables.slice(); tables.splice(e.currentTarget.dataset.index, 1); this._editing = true; this.setData({ tables: this._defaultAllocation ? defaultAmounts(tables, this.data.totalAmount) : tables }) },
  amountInput(e) { this._editing = true; this._defaultAllocation = false; this.setData({ ['tables[' + e.currentTarget.dataset.index + '].amount']: e.detail.value }) },
  tableError() {
    const { tables, totalAmount } = this.data
    if (!tables.length) return '请选择桌号'
    if (tables.some(t => t.amount !== '' && !money(t.amount))) return '请填写正确金额'
    if (this._defaultAllocation) return ''
    if (tables.length > 1 && tables.some(t => t.amount === '')) return '多桌请填写每桌金额'
    if (totalAmount != null && tables.every(t => t.amount !== '') &&
        tables.reduce((sum, t) => sum + Math.round(Number(t.amount) * 100), 0) !== Math.round(Number(totalAmount) * 100))
      return '各桌金额合计须等于顾客付款金额'
    return ''
  },
  tableSelection() {
    return { tables: this.data.tables.map(t => ({ tableNo: t.tableNo, amount: t.amount === '' ? null : Number(t.amount) })),
      allocationMode: this._defaultAllocation ? 'first' : 'manual' }
  }
}

module.exports = { initialData, methods, defaultAmounts, money, WALK_IN }
