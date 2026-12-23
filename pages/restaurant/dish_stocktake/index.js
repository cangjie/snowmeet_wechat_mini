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
    dishHistoryDays: [],
    sortVisible: false,
    sortLoading: false,
    sortMode: 'drag',
    sortItems: [],
    sortKeyword: '',
    pickedKeys: [],
    pickVisibleItems: [],
    dragIndex: -1,
    dragOffset: 0,
    sortSaving: false,
    movePopup: { show: false, fromIndex: -1, name: '', targetInput: '' }
  },

  onLoad() {
    const today = util.formatDate(new Date())
    this.setData({ today, date: today })
  },

  async onShow() {
    // 从订单详情返回时不重新加载，免得冲掉还没保存的实盘数
    if (this._viewingOrder) {
      this._viewingOrder = false
      return
    }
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
          prevDayText: helper.prevDayText(d.prev_date, it),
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
      dishHistoryDays: []
    })
    try {
      const d = await api.getDishHistory(item.dish_code, item.dish_tag || '', 31)
      // 多取一天再截到 30 天：接口按零点截断，最早那个营业日会不完整
      const days = helper.buildDailyHistory(d && d.events, helper.shiftDate(this.data.today, -30), d && d.order_lines, d && d.unlinked_lines)
      const curText = d && d.tracked ? helper.formatQty(d.current_stock) : '未跟踪'
      this.setData({
        dishHistorySub: `${item.category_name || '未分类'}${item.unit_name ? ' · ' + item.unit_name : ''} · 当前理论 ${curText}`,
        dishHistoryDays: days
      })
    } catch (_) {
    } finally {
      this.setData({ dishHistoryLoading: false })
    }
  },

  onToggleDayOrders(e) {
    const i = Number(e.currentTarget.dataset.index)
    const day = this.data.dishHistoryDays[i]
    if (day) this.setData({ [`dishHistoryDays[${i}].open`]: !day.open })
  },

  onOpenOrder(e) {
    const id = Number(e.currentTarget.dataset.id)
    if (!(id > 0) || this._viewingOrder) return
    this._viewingOrder = true
    wx.navigateTo({
      url: '/pages/restaurant/order_detail/index?id=' + id,
      fail: () => { this._viewingOrder = false }
    })
  },

  onCloseDishHistory() {
    this.setData({ dishHistoryVisible: false })
  },

  noop() {},

  async onOpenSort() {
    this.setData({
      sortVisible: true,
      sortLoading: true,
      sortMode: 'drag',
      sortItems: [],
      sortKeyword: '',
      pickedKeys: [],
      pickVisibleItems: [],
      dragIndex: -1,
      dragOffset: 0
    })
    try {
      const d = await api.getSnapshot({
        date: this.data.today,
        categories: 'all'
      })
      if (!d) {
        wx.showToast({ title: '加载全店菜品失败，请重试', icon: 'none' })
        this.setData({ sortVisible: false, sortLoading: false })
        return
      }
      const sortItems = (d.items || []).map(it => ({
        key: `${it.dish_code}__${it.dish_tag || ''}`,
        dish_code: it.dish_code,
        dish_tag: it.dish_tag || '',
        dish_name: it.dish_name,
        category_name: it.category_name || '',
        sort_order: it.sort_order
      }))
      this.setData({ sortItems, sortLoading: false })
      this._refreshPickVisible()
    } catch (_) {
      wx.showToast({ title: '加载全店菜品失败，请重试', icon: 'none' })
      this.setData({ sortVisible: false, sortLoading: false })
    }
  },

  onCloseSort() {
    if (!this.data.sortSaving) this.setData({ sortVisible: false, dragIndex: -1, dragOffset: 0 })
  },

  onSwitchSortMode(e) {
    const mode = (e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.mode) || 'drag'
    if (mode === this.data.sortMode) return
    this.setData({ sortMode: mode, dragIndex: -1, dragOffset: 0 })
    if (mode === 'pick') this._refreshPickVisible()
  },

  onSortKeywordInput(e) {
    this.setData({ sortKeyword: e.detail.value || '' })
    this._refreshPickVisible()
  },

  _refreshPickVisible() {
    const kw = (this.data.sortKeyword || '').trim().toLowerCase()
    const pickedMap = {}
    ;(this.data.pickedKeys || []).forEach((k, idx) => { pickedMap[k] = idx + 1 })
    const pickVisibleItems = (this.data.sortItems || [])
      .filter(it => !kw || (it.dish_name || '').toLowerCase().includes(kw) || (it.dish_code || '').toLowerCase().includes(kw))
      .map(it => Object.assign({}, it, { pickOrder: pickedMap[it.key] || 0 }))
    this.setData({ pickVisibleItems })
  },

  onTogglePickItem(e) {
    const key = e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.key
    if (!key) return
    const picked = (this.data.pickedKeys || []).slice()
    const idx = picked.indexOf(key)
    if (idx >= 0) picked.splice(idx, 1)
    else picked.push(key)
    this.setData({ pickedKeys: picked })
    this._refreshPickVisible()
  },

  onClearPicked() {
    this.setData({ pickedKeys: [] })
    this._refreshPickVisible()
  },

  onApplyPicked() {
    const picked = this.data.pickedKeys || []
    if (!picked.length) {
      wx.showToast({ title: '请先点选菜品', icon: 'none' })
      return
    }
    const byKey = {}
    ;(this.data.sortItems || []).forEach(it => { byKey[it.key] = it })
    const pickedSet = new Set(picked)
    const next = picked.map(k => byKey[k]).filter(Boolean)
      .concat((this.data.sortItems || []).filter(it => !pickedSet.has(it.key)))
    this.setData({ sortItems: next, sortMode: 'drag', dragIndex: -1, dragOffset: 0 })
    wx.showToast({ title: '已按点选排好，可继续微调或保存', icon: 'none' })
  },

  onStepMove(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {}
    const index = Number(ds.index)
    const dir = Number(ds.dir)
    const items = (this.data.sortItems || []).slice()
    const target = index + dir
    if (target < 0 || target >= items.length) return
    const tmp = items[index]
    items[index] = items[target]
    items[target] = tmp
    this.setData({ sortItems: items })
  },

  onOpenMovePopup(e) {
    const index = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index)
    const item = (this.data.sortItems || [])[index]
    if (!item) return
    this.setData({
      movePopup: { show: true, fromIndex: index, name: item.dish_name, targetInput: String(index + 1) }
    })
  },

  onCloseMovePopup() {
    this.setData({ 'movePopup.show': false })
  },

  onMoveInput(e) {
    this.setData({ 'movePopup.targetInput': e.detail.value || '' })
  },

  onMoveTop() { this._moveToIndex(0) },
  onMoveBottom() { this._moveToIndex((this.data.sortItems || []).length - 1) },

  onConfirmMove() {
    const n = parseInt(this.data.movePopup.targetInput, 10)
    const max = (this.data.sortItems || []).length
    if (!Number.isInteger(n) || n < 1 || n > max) {
      wx.showToast({ title: `请输入 1 ~ ${max}`, icon: 'none' })
      return
    }
    this._moveToIndex(n - 1)
  },

  _moveToIndex(toIdx) {
    const fromIdx = this.data.movePopup.fromIndex
    const items = (this.data.sortItems || []).slice()
    if (fromIdx < 0 || fromIdx >= items.length || toIdx < 0 || toIdx >= items.length) return
    const [moved] = items.splice(fromIdx, 1)
    items.splice(toIdx, 0, moved)
    this.setData({ sortItems: items, 'movePopup.show': false })
  },

  onDragStart(e) {
    const index = Number(e && e.currentTarget && e.currentTarget.dataset && e.currentTarget.dataset.index)
    const touch = e && e.touches && e.touches[0]
    if (!Number.isInteger(index) || index < 0 || !touch) return
    this._dragStartY = touch.clientY
    this.setData({ dragIndex: index, dragOffset: 0 })
  },

  onDragMove(e) {
    const idx = this.data.dragIndex
    const touch = e && e.touches && e.touches[0]
    if (idx < 0 || !touch) return
    const ROW_H = 48
    let offset = touch.clientY - this._dragStartY
    const items = (this.data.sortItems || []).slice()
    let cur = idx
    while (offset >= ROW_H / 2 && cur < items.length - 1) {
      const tmp = items[cur]
      items[cur] = items[cur + 1]
      items[cur + 1] = tmp
      cur++
      this._dragStartY += ROW_H
      offset -= ROW_H
    }
    while (offset <= -ROW_H / 2 && cur > 0) {
      const tmp = items[cur]
      items[cur] = items[cur - 1]
      items[cur - 1] = tmp
      cur--
      this._dragStartY -= ROW_H
      offset += ROW_H
    }
    if (cur !== idx) {
      this.setData({ sortItems: items, dragIndex: cur, dragOffset: offset })
    } else {
      this.setData({ dragOffset: offset })
    }
  },

  onDragEnd() {
    if (this.data.dragIndex >= 0) {
      this.setData({ dragIndex: -1, dragOffset: 0 })
    }
  },

  async onSaveSort() {
    if (this.data.sortSaving || this.data.sortLoading) return
    let itemsToSave = (this.data.sortItems || []).slice()
    if (this.data.sortMode === 'pick' && (this.data.pickedKeys || []).length > 0) {
      const picked = this.data.pickedKeys
      const byKey = {}
      itemsToSave.forEach(it => { byKey[it.key] = it })
      const pickedSet = new Set(picked)
      itemsToSave = picked.map(k => byKey[k]).filter(Boolean)
        .concat(itemsToSave.filter(it => !pickedSet.has(it.key)))
    }
    if (!itemsToSave.length) {
      this.setData({ sortVisible: false })
      return
    }
    this.setData({ sortSaving: true })
    try {
      const payload = {
        items: itemsToSave.map((it, idx) => ({
          dish_code: it.dish_code,
          dish_tag: it.dish_tag || '',
          sort_order: idx + 1
        }))
      }
      await api.saveSort(payload)
      const orderMap = {}
      payload.items.forEach(p => { orderMap[`${p.dish_code}__${p.dish_tag}`] = p.sort_order })
      const reordered = (this.data.allItems || []).map(it => Object.assign({}, it, {
        sort_order: orderMap[it.key] != null ? orderMap[it.key] : it.sort_order
      })).sort((a, b) => (a.sort_order ?? 999999) - (b.sort_order ?? 999999))
      this.setData({ allItems: reordered, sortVisible: false, dragIndex: -1, dragOffset: 0 })
      this.applyFilter()
      wx.showToast({ title: '排序已保存', icon: 'success' })
    } catch (_) {
      wx.showToast({ title: '保存排序失败，请重试', icon: 'none' })
    } finally {
      this.setData({ sortSaving: false })
    }
  },

  noop() {}
})
