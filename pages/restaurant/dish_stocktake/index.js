const app = getApp()
const util = require('../../../utils/util.js')
const api = require('./api.js')
const helper = require('../../../utils/dish_stocktake.js')

Page({
  data: {
    staff: null,
    today: '',
    date: '',
    time: '',
    timePickerValue: '09:00',
    asOfTime: '',
    asOfTimeShort: '--',
    isToday: true,
    isRealtime: true,
    categories: '饮料,酒水',
    catOptions: [
      { label: '饮料+酒水', value: '饮料,酒水' },
      { label: '饮料', value: '饮料' },
      { label: '酒水', value: '酒水' },
      { label: '全部', value: 'all' }
    ],
    selectedStocktakeId: '',
    dayStocktakes: [],
    lastSyncAt: '',
    refreshWarning: '',
    keyword: '',
    onlyTracked: false,
    onlyDiff: false,
    allItems: [],
    visibleItems: [],
    summary: { totalCount: 0, trackedCount: 0, theoreticalSumText: '0', enteredCount: 0, diffCount: 0 },
    remark: '',
    loading: false,
    refreshing: false,
    saving: false,
    historyVisible: false,
    historyList: [],
    dishHistoryVisible: false,
    dishHistoryLoading: false,
    dishHistoryTitle: '',
    dishHistorySub: '',
    dishHistoryEvents: []
  },

  onLoad() {
    const today = util.formatDate(new Date())
    this.setData({ today, date: today })
  },

  async onShow() {
    await app.loginPromiseNew
    this.setData({ staff: app.globalData.staff })
    if (app.globalData.staff && app.globalData.staff.title_level >= 100) {
      await this.loadSnapshot(false)
    }
  },

  onPullDownRefresh() {
    this.loadSnapshot(false).finally(() => wx.stopPullDownRefresh())
  },

  async loadSnapshot(refresh) {
    if (this.data.loading) return
    this.setData({ loading: !refresh, refreshing: !!refresh })
    try {
      const d = await api.getSnapshot({
        date: this.data.date,
        time: this.data.time || undefined,
        categories: this.data.categories,
        stocktakeId: this.data.selectedStocktakeId || undefined,
        refresh: refresh ? 'true' : undefined
      })
      if (!d) return
      const asOf = String(d.as_of_time || '')
      const shortTime = asOf.length >= 16 ? asOf.slice(5, 16) : asOf
      const hm = asOf.length >= 16 ? asOf.slice(11, 16) : '09:00'
      const dayStocktakes = (d.day_stocktakes || []).map(s => Object.assign({}, s, {
        as_of_time_short: String(s.as_of_time || '').slice(11, 16)
      }))

      const allItems = (d.items || []).map(it => {
        const key = `${it.dish_code}__${it.dish_tag || ''}`
        const actualStr = it.saved_actual_qty !== null && it.saved_actual_qty !== undefined ? helper.formatQty(it.saved_actual_qty) : ''
        const diff = helper.calcDiff(actualStr, it.theoretical_qty)
        return Object.assign({}, it, {
          key,
          theoreticalText: helper.formatQty(it.theoretical_qty),
          anchorQtyText: helper.formatQty(it.anchor_qty),
          anchorTimeShort: it.anchor_time ? String(it.anchor_time).slice(5, 16) : '',
          deductText: helper.formatQty(it.deduct_qty),
          returnText: helper.formatQty(it.return_qty),
          actualStr,
          actualNum: diff.actualNum,
          diffNum: diff.diffNum,
          diffText: diff.diffText,
          diffClass: diff.diffClass,
          note: it.saved_note || ''
        })
      })

      this.setData({
        asOfTime: asOf,
        asOfTimeShort: shortTime,
        timePickerValue: hm,
        isToday: !!d.is_today,
        isRealtime: !!d.is_realtime,
        lastSyncAt: d.last_sync_at || '',
        refreshWarning: d.refresh_warning || '',
        dayStocktakes,
        selectedStocktakeId: d.selected_stocktake ? d.selected_stocktake.id : '',
        remark: d.selected_stocktake && d.selected_stocktake.remark ? d.selected_stocktake.remark : '',
        allItems
      })
      this.applyFilter()
    } catch (_) {
      wx.showToast({ title: '网络异常，请重试', icon: 'none' })
    } finally {
      this.setData({ loading: false, refreshing: false })
    }
  },

  applyFilter() {
    const visibleItems = helper.filterItems(this.data.allItems, {
      keyword: this.data.keyword,
      onlyTracked: this.data.onlyTracked,
      onlyDiff: this.data.onlyDiff
    })
    const summary = helper.summarizeItems(this.data.allItems)
    this.setData({ visibleItems, summary })
  },

  onPrevDate() {
    this.setData({ date: helper.shiftDate(this.data.date, -1), time: '', selectedStocktakeId: '' })
    this.loadSnapshot(false)
  },

  onNextDate() {
    if (this.data.date >= this.data.today) return
    this.setData({ date: helper.shiftDate(this.data.date, 1), time: '', selectedStocktakeId: '' })
    this.loadSnapshot(false)
  },

  onBackToday() {
    this.setData({ date: this.data.today, time: '', selectedStocktakeId: '' })
    this.loadSnapshot(false)
  },

  onDateChange(e) {
    this.setData({ date: e.detail.value, time: '', selectedStocktakeId: '' })
    this.loadSnapshot(false)
  },

  onTimeChange(e) {
    this.setData({ time: e.detail.value + ':00', selectedStocktakeId: '' })
    this.loadSnapshot(false)
  },

  onRefreshRealtime() {
    if (this.data.refreshing) return
    this.setData({ time: '', selectedStocktakeId: '' })
    this.loadSnapshot(true)
  },

  onSelectStocktake(e) {
    const id = e.currentTarget.dataset.id
    this.setData({ selectedStocktakeId: id || '', time: '' })
    this.loadSnapshot(false)
  },

  onSelectCategory(e) {
    this.setData({ categories: e.currentTarget.dataset.val })
    this.loadSnapshot(false)
  },

  onKeywordInput(e) {
    this.setData({ keyword: e.detail.value })
    this.applyFilter()
  },

  onToggleTracked() {
    this.setData({ onlyTracked: !this.data.onlyTracked })
    this.applyFilter()
  },

  onToggleDiff() {
    this.setData({ onlyDiff: !this.data.onlyDiff })
    this.applyFilter()
  },

  updateRow(key, patchFn) {
    const allItems = this.data.allItems.map(it => (it.key === key ? patchFn(Object.assign({}, it)) : it))
    this.setData({ allItems })
    this.applyFilter()
  },

  onActualInput(e) {
    const key = e.currentTarget.dataset.key
    const val = e.detail.value
    this.updateRow(key, it => {
      const diff = helper.calcDiff(val, it.theoretical_qty)
      it.actualStr = val
      it.actualNum = diff.actualNum
      it.diffNum = diff.diffNum
      it.diffText = diff.diffText
      it.diffClass = diff.diffClass
      return it
    })
  },

  onFillSame(e) {
    const key = e.currentTarget.dataset.key
    this.updateRow(key, it => {
      const val = it.theoreticalText === '--' ? '' : it.theoreticalText
      const diff = helper.calcDiff(val, it.theoretical_qty)
      it.actualStr = val
      it.actualNum = diff.actualNum
      it.diffNum = diff.diffNum
      it.diffText = diff.diffText
      it.diffClass = diff.diffClass
      return it
    })
  },

  onNoteInput(e) {
    const key = e.currentTarget.dataset.key
    const val = e.detail.value
    this.updateRow(key, it => { it.note = val; return it })
  },

  onRemarkInput(e) {
    this.setData({ remark: e.detail.value })
  },

  async onSave() {
    if (this.data.saving) return
    const payload = helper.buildSavePayload({
      date: this.data.date,
      asOfTime: this.data.asOfTime,
      categories: this.data.categories,
      remark: this.data.remark,
      items: this.data.allItems
    })
    if (!payload.lines.length) {
      wx.showToast({ title: '请至少录入一项实盘数量', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      const saved = await api.saveStocktake(payload)
      if (!saved) return
      wx.showToast({ title: '盘点已保存', icon: 'success' })
      this.setData({ selectedStocktakeId: saved.id })
      await this.loadSnapshot(false)
    } catch (_) {
    } finally {
      this.setData({ saving: false })
    }
  },

  async onOpenHistory() {
    this.setData({ historyVisible: true })
    try {
      const start = helper.shiftDate(this.data.today, -30)
      const raw = await api.getHistory(start, this.data.today)
      const list = (Array.isArray(raw) ? raw : []).map(h => Object.assign({}, h, {
        as_of_time_short: String(h.as_of_time || '').slice(11, 16)
      }))
      this.setData({ historyList: list })
    } catch (_) {
    }
  },

  onCloseHistory() {
    this.setData({ historyVisible: false })
  },

  onPickHistory(e) {
    const date = e.currentTarget.dataset.date
    const id = e.currentTarget.dataset.id
    this.setData({ historyVisible: false, date, selectedStocktakeId: id, time: '' })
    this.loadSnapshot(false)
  },

  async onOpenDishHistory(e) {
    const key = e.currentTarget.dataset.key
    const item = this.data.allItems.find(x => x.key === key)
    if (!item) return
    this.setData({
      dishHistoryVisible: true,
      dishHistoryLoading: true,
      dishHistoryTitle: item.dish_name,
      dishHistorySub: `${item.category_name || '未分类'}${item.unit_name ? ' · ' + item.unit_name : ''} · 当前理论 ${item.theoreticalText}`,
      dishHistoryEvents: []
    })
    try {
      const d = await api.getDishHistory(item.dish_code, item.dish_tag || '', 30)
      const events = ((d && d.events) || []).map(helper.formatHistoryEvent).filter(Boolean)
      const curText = d && d.tracked ? helper.formatQty(d.current_stock) : '未跟踪'
      this.setData({
        dishHistorySub: `${item.category_name || '未分类'}${item.unit_name ? ' · ' + item.unit_name : ''} · 当前理论 ${curText}`,
        dishHistoryEvents: events
      })
    } catch (_) {
    } finally {
      this.setData({ dishHistoryLoading: false })
    }
  },

  onCloseDishHistory() {
    this.setData({ dishHistoryVisible: false })
  },

  noop() {}
})
