// 打折表格：一列一档折扣，点一列就选中；实减默认等于折扣金额，选中的列可以手动改。
// 自助收款页、订单详情页共用。只算和显示，改完触发 change { percent, actual }，由页面记到优惠里；actual 为 null 表示没手动改。
const tools = require('../discount_tools.js')
const PRESETS = [100, 95, 90, 85, 80]
// 统一两位小数、不带 ¥，右对齐后小数点就对齐
const money = n => tools.round2(n).toFixed(2)

Component({
  properties: {
    base: { type: String, value: '' },      // 打折、赠菜之前的应收
    discounts: { type: Array, value: [] },
    orders: { type: Array, value: [] }      // 关联的美团单，用来分出酒水
  },
  data: { columns: [], selected: '100', actualInput: '', customInput: '', customFocus: false, scrollTo: '', small: false, hidden: false },
  observers: {
    'base, discounts, orders'() { this.render() }
  },
  methods: {
    // _actual、_custom 是正在输入、还没提交的内容；_pickCustom 表示点了“自定义”还没填折扣
    render() {
      const { base, discounts, orders } = this.data
      const now = tools.currentRate(discounts)
      const isPreset = PRESETS.includes(now.percent)
      const selected = this._pickCustom || !isPreset ? 'custom' : String(now.percent)
      let custom = isPreset ? null : now.percent
      if (this._custom != null) { try { custom = tools.parsePercent(this._custom) } catch (_) { custom = null } }
      // 菜品一行是打完折的金额，菜品 + 酒水 = 折后
      const columns = PRESETS.concat(custom).map((percent, i) => {
        // 固定的几档表头只写百分比，自定义那列才有名字
        const isCustom = i === PRESETS.length
        const key = isCustom ? 'custom' : String(percent), title = isCustom ? '自定义' : ''
        if (percent == null) return { key, title, percent: 0, rateText: '--', total: '--', food: '--', drink: '--', after: '--', auto: '--', autoNum: '', paid: '--' }
        let actual = null
        if (key === selected) {
          const typed = this._actual == null ? NaN : Number(this._actual)
          if (this._actual != null) actual = this._actual !== '' && Number.isFinite(typed) && typed >= 0 ? typed : null
          else if (this._custom == null && now.percent === percent && now.amount > 0) actual = now.amount
        }
        const c = tools.column(discounts, base, percent, actual, orders)
        return { key, title, percent, rateText: percent + '%', total: money(c.total), food: money(c.food - c.auto), drink: money(c.drink), after: money(c.after),
          auto: money(c.auto), autoNum: money(c.auto), paid: c.paid < 0 ? '超出' : money(c.paid) }
      })
      const shown = columns.find(c => c.key === selected)
      const changed = now.amount > 0 && this._custom == null && !this._pickCustom && (now.manual || money(now.amount) !== shown.autoNum)
      this.setData({
        columns, selected, customFocus: !!this._pickCustom,
        small: Number(columns[0].total) >= 1000,
        hidden: !(Number(base) > 0) || (discounts || []).some(d => d._key === 'entertain'),
        actualInput: this._actual != null ? this._actual : changed ? money(now.amount) : '',
        customInput: this._custom != null ? this._custom : isPreset ? '' : String(now.percent)
      })
      // 打开时已经选了靠右的档，滑过去让人看到；自己点的列不再滑动
      if (!this._scrolled && selected !== '100') { this._scrolled = true; this.setData({ scrollTo: 'col-' + selected }) }
    },
    commit(percent, actual) {
      const { base, discounts, orders } = this.data
      this._actual = null; this._custom = null; this._pickCustom = false
      try { tools.setRate(discounts, base, percent, actual, orders) } catch (err) {
        if (typeof err !== 'string') throw err
        wx.showToast({ title: err, icon: 'none' })
        return this.render()
      }
      this.triggerEvent('change', { percent, actual })
    },
    selectColumn(e) {
      const key = String(e.currentTarget.dataset.key)
      if (key === this.data.selected) return
      this._scrolled = true
      if (key === 'custom') { this._actual = null; this._pickCustom = true; return this.render() }
      this.commit(Number(key), null)
    },
    onCustomInput(e) { this._custom = e.detail.value.trim(); this.render() },
    customDone() {
      if (this._custom == null || this._custom === '') {
        if (this._custom == null && !this._pickCustom) return
        this._custom = null; this._pickCustom = false
        return this.render()
      }
      let percent
      try { percent = tools.parsePercent(this._custom) } catch (err) {
        if (typeof err !== 'string') throw err
        wx.showToast({ title: err, icon: 'none' })
        this._custom = null; this._pickCustom = false
        return this.render()
      }
      this.commit(percent, null)
    },
    onActualInput(e) { this._actual = e.detail.value.trim(); this.render() },
    actualDone() {
      if (this._actual == null) return
      const column = this.data.columns.find(c => c.key === this.data.selected)
      const text = this._actual
      if (!column || !column.percent) { this._actual = null; return this.render() }
      // 清空＝恢复成折扣金额
      this.commit(column.percent, text === '' ? null : Number(text))
    },
    noop() {}
  }
})
