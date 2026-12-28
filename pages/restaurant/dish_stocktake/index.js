const app = getApp()
const util = require('../../../utils/util.js')
const api = require('./api.js')
const helper = require('../../../utils/dish_stocktake.js')
const DEFAULT_CATEGORY = '饮料'
// 打开已保存的盘点单时按它盘的分类显示，不然按「全部」盘的单会缺酒水
const stocktakeCategory = s => (s && ['饮料', '酒水'].includes(s.categories) ? s.categories : '全部')

Page({
  data: {
    staff: null,
    today: '',
    startDate: '',
    endDate: '',
    asOfTime: '',
    periodText: '',
    isRealtime: true,
    canStocktake: true,
    categories: DEFAULT_CATEGORY,
    catOptions: [
      { label: '全部', value: '全部' },
      { label: '饮料', value: '饮料' },
      { label: '酒水', value: '酒水' }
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
    places: [],
    summary: { totalCount: 0, trackedCount: 0, balanceSumText: '0', enteredCount: 0, diffCount: 0 },
    remark: '',
    loading: false,
    refreshing: false,
    saving: false,
    historyVisible: false,
    historyList: [],
    diffListVisible: false,
    diffListLoading: false,
    diffListFailed: false,
    diffListCount: 0,
    diffGroups: [],
    dishHistoryVisible: false,
    dishHistoryLoading: false,
    dishHistoryKey: '',
    dishHistoryStock: '',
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
    sortCategory: DEFAULT_CATEGORY,
    sortRows: [],
    sortNums: {},
    sortNumCount: 0,
    shortVisible: false,
    shortLoading: false,
    shortSaving: false,
    shortCategory: DEFAULT_CATEGORY,
    shortKeyword: '',
    shortItems: [],
    shortRows: [],
    shortEditCount: 0,
    dishShortVisible: false,
    dishShortName: '',
    dishShortEdit: '',
    specVisible: false,
    specSaving: false,
    specName: '',
    specMl: '',
    specCase: '',
    diffConfirmVisible: false,
    diffRows: [],
    placeVisible: false,
    placeSaving: false,
    placeRows: []
  },

  onLoad() {
    const today = helper.currentBizDate()
    this.setData({ today, startDate: today, endDate: today })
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
    // 加载中又换了条件时，只认最后一次的结果
    const seq = this._loadSeq = (this._loadSeq || 0) + 1
    this.setData({ loading: !refresh, refreshing: !!refresh })
    try {
      const d = await api.getSnapshot({
        startDate: this.data.startDate,
        date: this.data.endDate,
        categories: this.data.categories,
        stocktakeId: this.data.selectedStocktakeId || undefined,
        refresh: refresh ? 'true' : undefined
      })
      if (!d || seq !== this._loadSeq) return
      this._beforeConfirm = {}
      const asOf = String(d.as_of_time || '')
      const oneDay = this.data.startDate === this.data.endDate
      const dayStocktakes = (d.day_stocktakes || []).map(s => Object.assign({}, s, {
        as_of_time_short: String(s.as_of_time || '').slice(oneDay ? 11 : 5, 16)
      }))

      const allItems = (d.items || []).map(it => {
        const key = `${it.dish_code}__${it.dish_tag || ''}`
        const row = Object.assign({}, it, {
          cells: helper.placeCells(it, d.places),
          key,
          showName: helper.showNameOf(it),
          specShort: helper.specShort(it),
          theoreticalText: helper.formatQty(it.theoretical_qty),
          openingText: helper.formatQty(it.opening_qty),
          inText: helper.formatQty(it.stock_in_qty),
          saleText: helper.formatQty(it.sale_qty),
          note: it.saved_note || ''
        })
        Object.assign(row, helper.countRow(row))
        // 看已保存的盘点单：没卖过、盘的数和结余一致的，就是当时确认过的
        row.confirmed = row.canConfirm && row.actualNum !== null && row.diffNum === 0
        return row
      })

      this.setData({
        asOfTime: asOf,
        periodText: helper.periodText(d.period_start, asOf),
        isRealtime: !!d.is_realtime,
        canStocktake: d.can_stocktake !== false, // 能不能盘以前的日期由后端开关决定，旧后端不返回时都能盘
        lastSyncAt: d.last_sync_at || '',
        refreshWarning: d.refresh_warning || '',
        dayStocktakes,
        selectedStocktakeId: d.selected_stocktake ? d.selected_stocktake.id : '',
        remark: d.selected_stocktake && d.selected_stocktake.remark ? d.selected_stocktake.remark : '',
        places: d.places || [],
        allItems
      })
      this.applyFilter()
      this._savedPayload = d.selected_stocktake ? this._payloadKey() : ''
    } catch (_) {
      if (seq === this._loadSeq) wx.showToast({ title: '网络异常，请重试', icon: 'none' })
    } finally {
      if (seq === this._loadSeq) this.setData({ loading: false, refreshing: false })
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

  onDateRangeChange(e) {
    // 早上 6 点前还算前一个营业日，选到还没开始的那天时按当前营业日查
    const today = helper.currentBizDate()
    const cap = date => (date > today ? today : date)
    this.setData({ today, startDate: cap(e.detail.startDate), endDate: cap(e.detail.endDate), selectedStocktakeId: '' })
    this.loadSnapshot(false)
  },

  onRefreshRealtime() {
    if (this.data.refreshing) return
    this.setData({ selectedStocktakeId: '' })
    this.loadSnapshot(true)
  },

  onSelectStocktake(e) {
    const id = e.currentTarget.dataset.id
    const patch = { selectedStocktakeId: id || '' }
    if (id) patch.categories = stocktakeCategory(this.data.dayStocktakes.find(s => s.id === id))
    this.setData(patch)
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

  // 只更新这一行，菜多时逐字输入才不卡；也不重新筛选，免得正在填的行跳走
  onActualInput(e) {
    const { key, place } = e.currentTarget.dataset // place 是第几个位置
    const val = helper.naturalNumber(e.detail.value)
    const i = this.data.allItems.findIndex(it => it.key === key)
    if (i < 0) return val
    this._setCells(i, this.data.allItems[i].cells.map((c, n) => (n === place ? val : c.str)))
    return val
  },

  // 确认：一格没填的按推算的数填上，填了的要和结余一致，然后锁住这一行，随「保存盘点」一起保存。
  // 取消：解锁，恢复成确认前填的。只有点按钮才锁，手填到一致时不锁，免得还没输完就填不了
  onToggleConfirm(e) {
    const key = e.currentTarget.dataset.key
    const i = this.data.allItems.findIndex(it => it.key === key)
    const it = this.data.allItems[i]
    if (!it || !it.canConfirm) return
    if (it.confirmed) {
      this._setCells(i, this._beforeConfirm[key] || it.cells.map(() => ''), false)
      delete this._beforeConfirm[key]
    } else if (it.confirmOff) {
      wx.showToast({ title: it.actualNum === null ? '没盘点过，请先填各位置的数量' : '填的数量和结余对不上', icon: 'none' })
    } else {
      const strs = this._beforeConfirm[key] = it.cells.map(c => c.str)
      this._setCells(i, it.actualNum !== null ? strs : it.place_qtys.map(helper.formatQty), true)
    }
  },

  _setCells(i, strs, confirmed) {
    const old = this.data.allItems[i]
    const row = Object.assign({}, old, { cells: old.cells.map((c, n) => Object.assign({}, c, { str: strs[n] })), confirmed: !!confirmed })
    Object.assign(row, helper.countRow(row))
    const allItems = this.data.allItems.slice()
    allItems[i] = row
    const data = { [`allItems[${i}]`]: row, summary: helper.summarizeItems(allItems) }
    const v = this.data.visibleItems.findIndex(it => it.key === row.key)
    if (v >= 0) data[`visibleItems[${v}]`] = row
    this.setData(data)
  },

  onRemarkInput(e) {
    this.setData({ remark: e.detail.value })
  },

  _buildPayload() {
    const payload = helper.buildSavePayload({
      date: this.data.endDate,
      asOfTime: this.data.asOfTime,
      categories: this.data.categories,
      remark: this.data.remark,
      items: this.data.allItems
    })
    // 打开着盘点单时，备注清空就是要清掉
    if (this.data.selectedStocktakeId && !payload.remark) payload.remark = ''
    return payload
  },

  _payloadKey() {
    const p = this._buildPayload()
    return JSON.stringify([p.remark, p.lines, p.cleared])
  },

  // 保存填过数和点了「无误」的；有差不为 0 的先列出来确认
  async onSave() {
    if (this.data.saving) return
    if (!this.data.canStocktake) {
      wx.showToast({ title: '只能盘点当天的库存', icon: 'none' })
      return
    }
    if (this.data.selectedStocktakeId && this._savedPayload === this._payloadKey()) {
      wx.showToast({ title: '没有改动，不用重复保存', icon: 'none' })
      return
    }
    const diffRows = this.data.allItems.filter(it => it.actualNum !== null && it.diffNum).map(it => ({
      key: it.key,
      name: it.showName,
      balanceText: it.theoreticalText,
      actualText: helper.formatQty(it.actualNum),
      diffNum: it.diffNum,
      diffText: it.diffText
    }))
    if (diffRows.length) {
      this.setData({ diffRows, diffConfirmVisible: true })
      return
    }
    await this._saveStocktake()
  },

  onCloseDiffConfirm() {
    if (!this.data.saving) this.setData({ diffConfirmVisible: false })
  },

  async onConfirmDiffSave() {
    await this._saveStocktake()
  },

  async _saveStocktake() {
    if (this.data.saving) return
    const payload = this._buildPayload()
    if (!payload.lines.length) {
      wx.showToast({ title: '请至少录入一项实盘数量', icon: 'none' })
      return
    }
    this.setData({ saving: true })
    try {
      const saved = await api.saveStocktake(payload)
      if (!saved) return
      wx.showToast({ title: '盘点已保存', icon: 'success' })
      this.setData({ selectedStocktakeId: saved.id, diffConfirmVisible: false })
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
        categories: h.categories === 'all' ? '全部' : h.categories,
        as_of_time_short: String(h.as_of_time || '').slice(11, 16)
      }))
      this.setData({ historyList: list })
    } catch (_) {
    }
  },

  onCloseHistory() {
    this.setData({ historyVisible: false })
  },

  async onOpenDiffList() {
    if (this.data.diffListLoading) return
    this.setData({ diffListVisible: true, diffListLoading: true, diffListFailed: false, diffListCount: 0, diffGroups: [] })
    try {
      const list = await api.getStocktakeDiffs(helper.shiftDate(this.data.today, -30), this.data.today) || []
      this.setData({ diffListCount: list.length, diffGroups: helper.groupStocktakeDiffs(list) })
    } catch (_) {
      this.setData({ diffListFailed: true })
    } finally {
      this.setData({ diffListLoading: false })
    }
  },

  onCloseDiffList() {
    this.setData({ diffListVisible: false })
  },

  onPickHistory(e) {
    const date = e.currentTarget.dataset.date
    const id = e.currentTarget.dataset.id
    const categories = stocktakeCategory(this.data.historyList.find(h => h.id === id))
    this.setData({ historyVisible: false, startDate: date, endDate: date, selectedStocktakeId: id, categories })
    this.loadSnapshot(false)
  },

  async onOpenDishHistory(e) {
    const key = e.currentTarget.dataset.key
    const item = this.data.allItems.find(x => x.key === key)
    if (!item) return
    this.setData({
      dishHistoryVisible: true,
      dishHistoryLoading: true,
      dishHistoryKey: key,
      dishHistoryStock: item.theoreticalText,
      dishHistoryDays: []
    })
    this._refreshDishHistoryHead()
    try {
      const d = await api.getDishHistory(item.dish_code, item.dish_tag || '', 31)
      // 多取一天再截到 30 天：接口按零点截断，最早那个营业日会不完整
      const days = helper.buildDailyHistory(d && d.events, helper.shiftDate(this.data.today, -30), d && d.order_lines, d && d.unlinked_lines)
      const curText = d && d.tracked ? helper.formatQty(d.current_stock) : '未跟踪'
      this.setData({ dishHistoryStock: curText, dishHistoryDays: days })
      this._refreshDishHistoryHead()
    } catch (_) {
    } finally {
      this.setData({ dishHistoryLoading: false })
    }
  },

  _dishHistoryItem() {
    return this.data.allItems.find(x => x.key === this.data.dishHistoryKey)
  },

  // 标题是简称时，全称放在下面一行
  _refreshDishHistoryHead() {
    const item = this._dishHistoryItem()
    if (!item) return
    const dishInfo = [item.short_name && item.dish_name, item.category_name || '未分类', item.unit_name, helper.specText(item)].filter(Boolean).join(' · ')
    this.setData({ dishHistoryTitle: item.showName, dishHistorySub: `${dishInfo} · 当前结余 ${this.data.dishHistoryStock}` })
  },

  // 存放位置：增加、改名、上移、删除，列表的列跟着变；排第一的是默认位置
  onOpenPlaces() {
    this._removedPlaces = []
    this._placeSeq = 0
    this.setData({ placeVisible: true, placeRows: this.data.places.filter(p => !p.removed).map(p => ({ key: 'p' + p.id, id: p.id, name: p.name })) })
  },

  onClosePlaces() {
    if (!this.data.placeSaving) this.setData({ placeVisible: false })
  },

  onPlaceNameInput(e) {
    this.setData({ [`placeRows[${e.currentTarget.dataset.index}].name`]: e.detail.value || '' })
  },

  onAddPlace() {
    this._placeSeq++
    this.setData({ placeRows: this.data.placeRows.concat({ key: 'n' + this._placeSeq, id: 0, name: '' }) })
  },

  onMovePlaceUp(e) {
    const i = e.currentTarget.dataset.index
    if (!(i > 0)) return
    const rows = this.data.placeRows.slice()
    rows.splice(i - 1, 0, rows.splice(i, 1)[0])
    this.setData({ placeRows: rows })
  },

  onRemovePlace(e) {
    const rows = this.data.placeRows.slice()
    if (rows.length <= 1) {
      wx.showToast({ title: '至少要留一个位置', icon: 'none' })
      return
    }
    const [gone] = rows.splice(e.currentTarget.dataset.index, 1)
    if (gone.id) this._removedPlaces.push(gone.id)
    this.setData({ placeRows: rows })
  },

  async onSavePlaces() {
    if (this.data.placeSaving) return
    const items = this.data.placeRows.map(r => ({ id: r.id || null, name: r.name.trim() }))
    const names = items.map(x => x.name)
    const problem = names.includes('') ? '位置名称不能为空' : new Set(names).size < names.length ? '位置名称重复了' : ''
    if (problem) {
      wx.showToast({ title: problem, icon: 'none' })
      return
    }
    this.setData({ placeSaving: true })
    try {
      await api.savePlaces({ items, removed_ids: this._removedPlaces })
      // 列变了要重新加载，已经填了还没保存的数按位置放回去
      const typed = {}
      const confirmed = this.data.allItems.filter(it => it.confirmed).map(it => it.key)
      this.data.allItems.forEach(it => it.cells.forEach(c => { if (c.str) typed[it.key + '|' + c.id] = c.str }))
      this.setData({ placeVisible: false })
      await this.loadSnapshot(false)
      this.setData({
        allItems: this.data.allItems.map(it => {
          const row = Object.assign({}, it, { cells: it.cells.map(c => Object.assign({}, c, { str: typed[it.key + '|' + c.id] || c.str })) })
          Object.assign(row, helper.countRow(row))
          row.confirmed = confirmed.includes(row.key) && row.diffNum === 0
          return row
        })
      })
      this.applyFilter()
    } catch (_) {
      // 失败原因 performWebRequest 已经提示，改的内容留着
    } finally {
      this.setData({ placeSaving: false })
    }
  },

  // 明细弹窗里给当前这一个商品设置简称
  onOpenDishShort() {
    const item = this._dishHistoryItem()
    if (item) this.setData({ dishShortVisible: true, dishShortName: item.dish_name, dishShortEdit: item.short_name || '' })
  },

  onCloseDishShort() {
    if (!this.data.shortSaving) this.setData({ dishShortVisible: false })
  },

  onDishShortInput(e) {
    this.setData({ dishShortEdit: e.detail.value || '' })
  },

  async onSaveDishShort() {
    if (this.data.shortSaving) return
    const item = this._dishHistoryItem()
    const edit = this.data.dishShortEdit
    if (!item || edit.trim() === (item.short_name || '')) {
      this.setData({ dishShortVisible: false })
      return
    }
    if (await this._saveShortNames([Object.assign({}, item, { edit })])) {
      this.setData({ dishShortVisible: false })
      this._refreshDishHistoryHead()
    }
  },

  // 明细弹窗里给当前这一个商品设置规格：单瓶容量、整件数量，都可以留空
  onOpenDishSpec() {
    const item = this._dishHistoryItem()
    if (item) this.setData({ specVisible: true, specName: item.dish_name, specMl: String(item.bottle_ml || ''), specCase: String(item.bottles_per_case || '') })
  },

  onCloseDishSpec() {
    if (!this.data.specSaving) this.setData({ specVisible: false })
  },

  onSpecInput(e) {
    this.setData({ [e.currentTarget.dataset.field]: String(e.detail.value || '').replace(/\D/g, '') })
  },

  async onSaveDishSpec() {
    if (this.data.specSaving) return
    const item = this._dishHistoryItem()
    const { specMl, specCase } = this.data
    if ((specMl && !Number(specMl)) || (specCase && !Number(specCase))) {
      wx.showToast({ title: '规格不能填 0', icon: 'none' })
      return
    }
    const spec = { bottle_ml: Number(specMl) || null, bottles_per_case: Number(specCase) || null }
    if (!item || (spec.bottle_ml === (item.bottle_ml || null) && spec.bottles_per_case === (item.bottles_per_case || null))) {
      this.setData({ specVisible: false })
      return
    }
    this.setData({ specSaving: true })
    try {
      await api.saveSpec(Object.assign({ dish_code: item.dish_code, dish_tag: item.dish_tag }, spec))
      // 只换规格，不重新加载，免得冲掉还没保存的实盘数
      this.setData({ specVisible: false, allItems: this.data.allItems.map(it => it.key === item.key ? Object.assign({}, it, spec, { specShort: helper.specShort(spec) }) : it) })
      this.applyFilter()
      this._refreshDishHistoryHead()
      wx.showToast({ title: '规格已保存', icon: 'success' })
    } catch (_) {
      // 失败原因 performWebRequest 已经提示，填的内容留着
    } finally {
      this.setData({ specSaving: false })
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
      sortRows: [],
      sortCategory: DEFAULT_CATEGORY,
      sortNums: {},
      sortNumCount: 0,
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
        short_name: it.short_name || '',
        showName: helper.showNameOf(it),
        category_name: it.category_name || '',
        sort_order: it.sort_order
      }))
      this.setData({ sortItems, sortLoading: false })
      this._refreshSortRows()
      this._refreshPickVisible()
    } catch (_) {
      wx.showToast({ title: '加载全店菜品失败，请重试', icon: 'none' })
      this.setData({ sortVisible: false, sortLoading: false })
    }
  },

  // 设置简称：shortItems 里 edit 是输入框的内容，和 short_name 不同才算改过
  async onOpenShort() {
    this.setData({ shortVisible: true, shortLoading: true, shortCategory: DEFAULT_CATEGORY, shortKeyword: '', shortItems: [], shortRows: [], shortEditCount: 0 })
    try {
      const d = await api.getSnapshot({ date: this.data.today, categories: 'all' })
      const shortItems = (d.items || []).map(it => ({
        key: `${it.dish_code}__${it.dish_tag || ''}`,
        dish_code: it.dish_code,
        dish_tag: it.dish_tag || '',
        dish_name: it.dish_name,
        category_name: it.category_name || '',
        short_name: it.short_name || '',
        edit: it.short_name || ''
      }))
      this.setData({ shortItems, shortLoading: false })
      this._refreshShortRows()
    } catch (_) {
      wx.showToast({ title: '加载全店菜品失败，请重试', icon: 'none' })
      this.setData({ shortVisible: false, shortLoading: false })
    }
  },

  onCloseShort() {
    if (!this.data.shortSaving) this.setData({ shortVisible: false })
  },

  _refreshShortRows() {
    this.setData({ shortRows: helper.sortRowsOf(this.data.shortItems, this.data.shortCategory, null, this.data.shortKeyword).filter(r => r.hit) })
  },

  onSelectShortCategory(e) {
    this.setData({ shortCategory: e.currentTarget.dataset.val })
    this._refreshShortRows()
  },

  onShortKeywordInput(e) {
    this.setData({ shortKeyword: e.detail.value || '' })
    this._refreshShortRows()
  },

  onClearShortKeyword() {
    this.setData({ shortKeyword: '' })
    this._refreshShortRows()
  },

  _shortEdits() {
    return this.data.shortItems.filter(it => it.edit.trim() !== it.short_name)
  },

  onShortInput(e) {
    const key = e.currentTarget.dataset.key
    const edit = e.detail.value || ''
    const i = this.data.shortItems.findIndex(it => it.key === key)
    const r = this.data.shortRows.findIndex(it => it.key === key)
    if (i < 0) return
    this.setData({ [`shortItems[${i}].edit`]: edit, [`shortRows[${r}].edit`]: edit })
    this.setData({ shortEditCount: this._shortEdits().length })
  },

  async onSaveShort() {
    if (this.data.shortSaving || this.data.shortLoading) return
    const edits = this._shortEdits()
    if (!edits.length) {
      this.setData({ shortVisible: false })
      return
    }
    if (await this._saveShortNames(edits)) this.setData({ shortVisible: false })
  },

  // 两个设置简称的入口共用，成功返回 true
  async _saveShortNames(edits) {
    this.setData({ shortSaving: true })
    try {
      await api.saveShortNames({ items: edits.map(it => ({ dish_code: it.dish_code, dish_tag: it.dish_tag, short_name: it.edit.trim() })) })
      const saved = {}
      edits.forEach(it => { saved[it.key] = it.edit.trim() })
      // 只换名字，不重新加载，免得冲掉还没保存的实盘数
      const allItems = this.data.allItems.map(it => {
        if (!(it.key in saved)) return it
        const next = Object.assign({}, it, { short_name: saved[it.key] })
        return Object.assign(next, { showName: helper.showNameOf(next) })
      })
      this.setData({ allItems })
      this.applyFilter()
      wx.showToast({ title: '简称已保存', icon: 'success' })
      return true
    } catch (_) {
      // 失败原因 performWebRequest 已经提示，填的内容留着
      return false
    } finally {
      this.setData({ shortSaving: false })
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

  onSelectSortCategory(e) {
    const val = e.currentTarget.dataset.val
    if (val === this.data.sortCategory) return
    // 序号是在当前分类里的第几位，换分类前先按它排好
    this._applyNumbers()
    this.setData({ sortCategory: val, dragIndex: -1, dragOffset: 0 })
    this._refreshSortRows()
    this._refreshPickVisible()
  },

  _refreshSortRows() {
    this.setData({ sortRows: helper.sortRowsOf(this.data.sortItems, this.data.sortCategory, this.data.sortNums, this.data.sortKeyword) })
  },

  _commitSortRows(rows, extra) {
    this.setData(Object.assign({ sortRows: rows, sortItems: helper.mergeSortRows(this.data.sortItems, rows) }, extra))
  },

  onSortNumInput(e) {
    const key = e.currentTarget.dataset.key
    const val = helper.naturalNumber(e.detail.value).replace(/^0$/, '')
    const i = this.data.sortRows.findIndex(r => r.key === key)
    if (i < 0) return val
    const sortNums = Object.assign({}, this.data.sortNums, { [key]: val })
    this.setData({ [`sortRows[${i}].num`]: val, sortNums, sortNumCount: Object.keys(sortNums).filter(k => sortNums[k]).length })
    return val
  },

  _applyNumbers() {
    if (!this.data.sortNumCount) return
    const rows = helper.sortByNumbers(this.data.sortRows).map(r => Object.assign({}, r, { num: '' }))
    this._commitSortRows(rows, { sortNums: {}, sortNumCount: 0 })
  },

  onApplyNumbers() {
    if (this.data.sortNumCount) this._applyNumbers()
  },

  onSortKeywordInput(e) {
    this._setSortKeyword(e.detail.value || '')
  },

  onClearSortKeyword() {
    this._setSortKeyword('')
  },

  _setSortKeyword(sortKeyword) {
    this.setData({ sortKeyword, dragIndex: -1, dragOffset: 0 })
    this._refreshSortRows()
    this._refreshPickVisible()
  },

  _refreshPickVisible() {
    const pickedMap = {}
    ;(this.data.pickedKeys || []).forEach((k, idx) => { pickedMap[k] = idx + 1 })
    const pickVisibleItems = helper.sortRowsOf(this.data.sortItems, this.data.sortCategory, null, this.data.sortKeyword)
      .filter(it => it.hit)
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

  // 点选的排在最前。都在当前分类里时只在这个分类内排，跨分类点选的排到全店最前
  _pickedOrder() {
    const picked = this.data.pickedKeys || []
    const items = this.data.sortItems
    const inRows = picked.every(k => this.data.sortRows.some(r => r.key === k))
    const scope = inRows ? this.data.sortRows : items
    const byKey = {}
    scope.forEach(it => { byKey[it.key] = it })
    const chosen = picked.map(k => byKey[k]).filter(Boolean)
    return helper.mergeSortRows(items, chosen.concat(scope.filter(it => !picked.includes(it.key))))
  },

  onApplyPicked() {
    const picked = this.data.pickedKeys || []
    if (!picked.length) {
      wx.showToast({ title: '请先点选菜品', icon: 'none' })
      return
    }
    this.setData({ sortItems: this._pickedOrder(), pickedKeys: [], sortMode: 'drag', dragIndex: -1, dragOffset: 0 })
    this._refreshSortRows()
    wx.showToast({ title: '已按点选排好，可继续微调或保存', icon: 'none' })
  },

  onStepMove(e) {
    const ds = (e && e.currentTarget && e.currentTarget.dataset) || {}
    const index = Number(ds.index)
    const dir = Number(ds.dir)
    const rows = this.data.sortRows.slice()
    const target = index + dir
    if (target < 0 || target >= rows.length) return
    const tmp = rows[index]
    rows[index] = rows[target]
    rows[target] = tmp
    this._commitSortRows(rows)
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
    const items = this.data.sortRows.slice()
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
      this._commitSortRows(items, { dragIndex: cur, dragOffset: offset })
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
    this._applyNumbers()
    const picking = this.data.sortMode === 'pick' && (this.data.pickedKeys || []).length > 0
    const itemsToSave = picking ? this._pickedOrder() : this.data.sortItems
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
