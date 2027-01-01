const app = getApp()
const util = require('../../../utils/util.js')
const api = require('./api.js')
const helper = require('../../../utils/dish_stocktake.js')
const expiry = require('./expiry/helper.js')
const DEFAULT_CATEGORY = '饮料'
const SORT_PLACE_KEY = 'dish_stocktake_sort_place' // 列表按哪个位置的顺序看，记在手机上
const KB_GAP = 12 // 正在填的那行和键盘之间留的空（px）
const DRAFT_DELAY = 500 // 停下来这么久没再填，就把草稿存到服务器
// 打开已保存的盘点单时按它盘的分类显示，不然按「全部」盘的单会缺酒水
const known = v => v !== null && v !== undefined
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
    kbHeight: 0, // 填数量时键盘的高度，页面底部垫高这么多才滚得上来
    keyword: '',
    onlyTracked: false,
    onlyDiff: false,
    allItems: [],
    visibleItems: [],
    places: [],
    expiryOn: false, // 入库登记和到期日，由后端开关决定；没开时相关的都不显示
    expirySummary: {},
    summary: { totalCount: 0, trackedCount: 0, balanceSumText: '0', enteredCount: 0, diffCount: 0 },
    remark: '',
    draftText: '',
    draftFailed: false,
    loading: false,
    refreshing: false,
    saving: false,
    historyVisible: false,
    historyList: [],
    historyGroups: [],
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
    opExpiry: {}, // 明细里每次设置总数登记的内容，按时间找
    sortPlace: 0, // 列表按哪个位置的顺序排；0 只在后端还不支持按位置排、或没有位置时用
    sortPlaceOn: false, // 后端支持各位置单独排序
    sortTarget: 0, // 弹层里正在调整哪一套
    sortPlaces: [],
    sortOwn: true,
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
    setVisible: false,
    setSaving: false,
    setName: '',
    setForm: { packs: [] }, // 商品设置弹窗里填的内容，见 helper.settingsForm
    productNames: [], // 全店用过的商品名
    diffConfirmVisible: false,
    diffRows: [],
    placeVisible: false,
    placeSaving: false,
    placeRows: []
  },

  onLoad() {
    this._queue = {} // 还没传到服务器的草稿改动，按盘点单分开（0 是新盘点）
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
      // 第一次进来直接打开自己没保存的草稿；来电话再回来的留在原来那张
      await this.loadSnapshot(false, !this._opened)
    }
  },

  onHide() {
    this._flushDraft()
  },

  onUnload() {
    clearTimeout(this._kbTimer)
    this._flushDraft()
  },

  onPullDownRefresh() {
    this.loadSnapshot(false).finally(() => wx.stopPullDownRefresh())
  },

  // 草稿只存当天的盘点
  _draftOn() {
    return !!this.data.today && this.data.endDate === this.data.today
  },

  _queueOf(id) {
    return this._queue[id] || (this._queue[id] = { items: {} })
  },

  _touchDraft(edit) {
    if (!this._draftOn()) return
    const q = this._queueOf(this.data.selectedStocktakeId || 0)
    q.date = this.data.endDate
    q.startDate = this.data.startDate
    q.categories = this.data.categories
    edit(q)
    this._showDraft()
    clearTimeout(this._draftTimer)
    this._draftTimer = setTimeout(() => this._flushDraft(), DRAFT_DELAY)
  },

  // 记下这一行的改动。数量变了才记时间，那就是这个商品的盘点时间；只点「确认」、取消不变
  _draftRow(row, qtyChanged) {
    const qtys = strs => row.cells.map((c, n) => ({ place_id: c.id, qty: strs[n] })).filter(x => x.qty).map(x => ({ place_id: x.place_id, qty: Number(x.qty) }))
    this._touchDraft(q => {
      const old = q.items[row.key]
      const before = row.confirmed && this._beforeConfirm[row.key]
      q.items[row.key] = {
        dish_code: row.dish_code,
        dish_tag: row.dish_tag || '',
        category_name: row.category_name || '',
        qtys: qtys(row.cells.map(c => c.str)),
        before: before ? qtys(before) : null,
        confirmed: !!row.confirmed,
        remove: this._cellsKey(row) === row.savedKey,
        at: qtyChanged ? Date.now() : old && old.at
      }
    })
  },

  _cellsKey: row => row.cells.map(c => c.str).join() + (row.confirmed ? '|1' : ''),

  // 把没传的改动存到服务器，返回有没有都存上。force 时没有改动也请求一次，取最新的核对数字
  async _flushDraft(force) {
    clearTimeout(this._draftTimer)
    if (this._flushing) await this._flushing
    if (this.data.saving) return false // 正在保存盘点，存完再传
    const work = this._sendDraft(force)
    this._flushing = work
    const ok = await work
    if (this._flushing === work) this._flushing = null
    return ok
  },

  async _sendDraft(force) {
    const current = this.data.selectedStocktakeId || 0
    if (force && this._draftOn()) Object.assign(this._queueOf(current), { date: this.data.endDate, startDate: this.data.startDate, categories: this.data.categories })
    let ok = true
    for (const id of Object.keys(this._queue)) {
      const batch = this._queue[id]
      delete this._queue[id]
      const keys = Object.keys(batch.items)
      try {
        const now = Date.now()
        const d = await api.saveDraft({
          stocktake_date: batch.date,
          start_date: batch.startDate,
          stocktake_id: Number(id),
          categories: batch.categories,
          remark: batch.remark === undefined ? null : batch.remark,
          remove_remark: !!batch.removeRemark,
          items: keys.map(k => {
            const { at, ...item } = batch.items[k]
            return Object.assign(item, at ? { age_seconds: Math.max(0, (now - at) / 1000) } : {})
          })
        })
        this._applyDraft(Number(id), d)
      } catch (_) {
        ok = false
        // 没存上的放回去，下次一起传；途中又改过的以新的为准，但数量没再变时盘点时间还是原来的
        const q = this._queue[id]
        this._queue[id] = q ? Object.assign({}, batch, q, { items: Object.assign({}, batch.items, q.items) }) : batch
        if (q) keys.forEach(k => { if (q.items[k] && !q.items[k].at) q.items[k].at = batch.items[k].at })
      }
    }
    if (this.data.draftFailed === ok) this.setData({ draftFailed: !ok })
    return ok
  },

  // 存上之后，盘过的行换成按它盘点时刻算的结余、销售；正在填的行不动
  _applyDraft(id, d) {
    if (!d || id !== (this.data.selectedStocktakeId || 0) || !this._draftOn()) return
    this._draft = d.draft
    const pending = (this._queue[id] || { items: {} }).items
    const rows = {}
    ;(d.items || []).forEach(it => { rows[this._keyOf(it)] = it })
    const update = row => {
      const it = rows[row.key]
      if (!it || pending[row.key]) return row
      const next = Object.assign({}, row, this._numbersOf(it), {
        cells: row.cells.map((c, i) => Object.assign({}, c, { now: it.place_qtys ? helper.formatQty(it.place_qtys[i]) : '--' }))
      })
      Object.assign(next, helper.countRow(next))
      return next
    }
    const allItems = this.data.allItems.map(update)
    this.setData({ allItems, visibleItems: this.data.visibleItems.map(update), summary: helper.summarizeItems(allItems) })
    this._showDraft()
  },

  _keyOf: it => `${it.dish_code}__${it.dish_tag || ''}`,

  // 一行里会随核对时刻变的数字
  _numbersOf(it) { return Object.assign({}, it, expiry.rowFields(it, this._expiryDay), {
    theoreticalText: helper.formatQty(it.theoretical_qty),
    openingText: helper.formatQty(it.opening_qty),
    inText: helper.formatQty(it.stock_in_qty),
    inMark: expiry.inboundMark(it),
    saleText: helper.formatQty(it.sale_qty),
    countText: it.count_time ? String(it.count_time).slice(11, 16) + ' 盘' : ''
  }) },

  _showDraft() {
    let text = ''
    if (this._draftOn()) {
      const q = this._queue[this.data.selectedStocktakeId || 0] || { items: {} }
      const items = {}
      ;((this._draft && this._draft.items) || []).forEach(x => { items[this._keyOf(x)] = x })
      Object.keys(q.items).forEach(k => { if (q.items[k].remove) delete items[k]; else items[k] = q.items[k] })
      const hasRemark = q.remark !== undefined || (!q.removeRemark && !!this._draft && known(this._draft.remark))
      text = helper.draftText(Object.values(items), hasRemark)
    }
    if (text !== this.data.draftText) this.setData({ draftText: text })
  },

  onRetryDraft() {
    if (this.data.draftFailed) this._flushDraft()
  },

  onClearDraft() {
    wx.showModal({
      title: '清空草稿',
      content: `${this.data.draftText}，清空后不能恢复`,
      confirmText: '清空',
      success: async res => {
        if (!res.confirm) return
        const id = this.data.selectedStocktakeId || 0
        clearTimeout(this._draftTimer)
        if (this._flushing) await this._flushing
        try {
          await api.saveDraft({ stocktake_date: this.data.endDate, stocktake_id: id, clear: true })
          delete this._queue[id]
          this.setData({ draftFailed: false })
          await this.loadSnapshot(false)
        } catch (_) {
          wx.showToast({ title: '清空失败，请重试', icon: 'none' })
        }
      }
    })
  },

  async loadSnapshot(refresh, openDraft) {
    // 加载中又换了条件时，只认最后一次的结果
    const seq = this._loadSeq = (this._loadSeq || 0) + 1
    this.setData({ loading: !refresh, refreshing: !!refresh })
    try {
      if (Object.keys(this._queue || {}).length) await this._flushDraft()
      if (seq !== this._loadSeq) return
      const d = await api.getSnapshot({
        startDate: this.data.startDate,
        date: this.data.endDate,
        categories: this.data.categories,
        stocktakeId: this.data.selectedStocktakeId || undefined,
        draft: this._draftOn() ? 'true' : undefined,
        openDraft: openDraft ? 'true' : undefined,
        refresh: refresh ? 'true' : undefined
      })
      if (!d || seq !== this._loadSeq) return
      this._beforeConfirm = {}
      const asOf = String(d.as_of_time || '')
      this._expiryDay = asOf.slice(0, 10) // 看以前的日期时，按那天算过没过期
      const oneDay = this.data.startDate === this.data.endDate
      const dayStocktakes = (d.day_stocktakes || []).map(s => Object.assign({}, s, {
        as_of_time_short: String(s.as_of_time || '').slice(oneDay ? 11 : 5, 16)
      }))

      this._opened = true
      const selectedStocktakeId = d.selected_stocktake ? d.selected_stocktake.id : ''
      const savedRemark = this._savedRemark = (d.selected_stocktake && d.selected_stocktake.remark) || ''
      this._draft = this._draftOn() ? d.draft : null
      const typed = {}
      ;((this._draft && this._draft.items) || []).forEach(x => { typed[this._keyOf(x)] = x })
      // 加载途中又填的、没传上去的，以手机上的为准
      const queue = (this._draftOn() && this._queue && this._queue[selectedStocktakeId || 0]) || { items: {} }
      Object.keys(queue.items).forEach(k => { if (queue.items[k].remove) delete typed[k]; else typed[k] = queue.items[k] })
      const remark = queue.remark !== undefined ? queue.remark
        : this._draft && known(this._draft.remark) && !queue.removeRemark ? this._draft.remark : savedRemark

      const allItems = (d.items || []).map(it => {
        const key = this._keyOf(it)
        const row = Object.assign(this._numbersOf(it), {
          cells: helper.placeCells(it, d.places),
          key,
          showName: helper.showNameOf(it),
          specShort: helper.specShort(it),
          note: it.saved_note || ''
        })
        Object.assign(row, helper.countRow(row))
        // 看已保存的盘点单：没卖过、盘的数和结余一致的，按当时核对无误显示
        row.confirmed = it.sale_qty === 0 && row.actualNum !== null && row.diffNum === 0
        row.savedKey = this._cellsKey(row)
        const draftRow = typed[key]
        if (draftRow) {
          const strAt = (qtys, c) => { const x = (qtys || []).find(q => q.place_id === c.id); return x ? helper.formatQty(x.qty) : '' }
          row.cells = row.cells.map(c => Object.assign({}, c, { str: strAt(draftRow.qtys, c) }))
          Object.assign(row, helper.countRow(row))
          row.confirmed = !!draftRow.confirmed && row.actualNum !== null
          if (draftRow.before) this._beforeConfirm[key] = row.cells.map(c => strAt(draftRow.before, c))
        }
        return row
      })

      const patch = openDraft && d.draft ? { categories: d.draft.categories || this.data.categories } : {}
      this.setData(Object.assign(patch, {
        asOfTime: asOf,
        periodText: helper.periodText(d.period_start, asOf),
        isRealtime: !!d.is_realtime,
        canStocktake: d.can_stocktake !== false, // 能不能盘以前的日期由后端开关决定，旧后端不返回时都能盘
        lastSyncAt: d.last_sync_at || '',
        refreshWarning: d.refresh_warning || '',
        dayStocktakes,
        selectedStocktakeId,
        remark,
        places: d.places || [],
        productNames: d.product_names || [],
        expiryOn: !!d.expiry_on,
        expirySummary: d.expiry_on ? expiry.soonSummary(allItems, this._expiryDay) : {},
        sortPlaceOn: allItems.some(it => it.place_sorts),
        sortPlace: allItems.some(it => it.place_sorts) ? this._sortPlaceIn(d.places) : 0,
        allItems
      }))
      this.applyFilter()
      this._showDraft()
      // 有草稿就是有改动，要让保存
      this._savedPayload = d.selected_stocktake && !allItems.some(it => typed[it.key]) && remark === savedRemark ? this._payloadKey() : ''
    } catch (_) {
      if (seq === this._loadSeq) wx.showToast({ title: '网络异常，请重试', icon: 'none' })
    } finally {
      if (seq === this._loadSeq) this.setData({ loading: false, refreshing: false })
    }
  },

  // 上次选的位置；没选过、已经删掉的按第一个位置
  _sortPlaceIn(places) {
    if (this._sortPlace === undefined) {
      try { this._sortPlace = Number(wx.getStorageSync(SORT_PLACE_KEY)) || 0 } catch (_) { this._sortPlace = 0 }
    }
    return this._placeOr(places, this._sortPlace)
  },

  _placeOr(places, id) {
    const list = places || []
    return list.some(p => p.id === id) ? id : list.length ? list[0].id : 0
  },

  _setSortPlace(id) {
    this._sortPlace = id
    try { wx.setStorageSync(SORT_PLACE_KEY, id) } catch (_) {}
    this.setData({ sortPlace: id })
    this.applyFilter()
  },

  onSelectListOrder(e) {
    this._setSortPlace(Number(e.currentTarget.dataset.id) || 0)
  },

  applyFilter() {
    const visibleItems = helper.orderByPlace(helper.filterItems(this.data.allItems, {
      keyword: this.data.keyword,
      onlyTracked: this.data.onlyTracked,
      onlyDiff: this.data.onlyDiff
    }), this.data.sortPlace)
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

  // 有些安卓机型系统自己顶页面顶不够，最后几行会被键盘盖住，所以关掉 adjust-position 自己滚
  onQtyFocus(e) {
    clearTimeout(this._kbTimer)
    this._kbRow = e.currentTarget.dataset.row
    const height = Number(e.detail.height) || this.data.kbHeight
    if (height > 0) this._liftRow(height)
    // 有的机型不报键盘高度，等一会儿还没有就按屏幕的 45% 算
    else this._kbTimer = setTimeout(() => {
      if (['android', 'ohos'].includes(this._platform())) this._liftRow(Math.round(this._windowHeight() * 0.45))
    }, 400)
  },

  onQtyKeyboard(e) {
    const height = Number(e.detail.height) || 0
    if (height <= 0 || this._kbRow === undefined) return // 收起由 onQtyBlur 处理
    clearTimeout(this._kbTimer)
    this._liftRow(height)
  },

  // 换到另一格时先失焦再聚焦，等一下再收，免得页面跳
  onQtyBlur() {
    clearTimeout(this._kbTimer)
    this._kbTimer = setTimeout(() => {
      this._kbRow = undefined
      this.setData({ kbHeight: 0 })
    }, 200)
  },

  _platform: () => (wx.getDeviceInfo ? wx.getDeviceInfo() : wx.getSystemInfoSync()).platform,
  _windowHeight: () => (wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()).windowHeight,

  // 底部垫高后，把正在填的那行滚到键盘上方；本来就露着的不动
  _liftRow(height) {
    const row = this._kbRow
    const lift = () => {
      const query = wx.createSelectorQuery()
      query.select('#row' + row).boundingClientRect()
      query.selectViewport().scrollOffset()
      query.exec(([rect, view]) => {
        if (!rect || !view || row !== this._kbRow) return
        const over = rect.bottom + KB_GAP - (this._windowHeight() - height)
        if (over > 0) wx.pageScrollTo({ scrollTop: view.scrollTop + over, duration: 150 })
      })
    }
    if (height === this.data.kbHeight) lift()
    else this.setData({ kbHeight: height }, lift)
  },

  // 确认：至少填一格就能点，有差也可以。点了空着的格变成 0、锁住这一行，先存草稿，随「保存盘点」生效。
  // 取消：解锁，恢复成点之前填的。只有点按钮才锁
  onToggleConfirm(e) {
    const key = e.currentTarget.dataset.key
    const i = this.data.allItems.findIndex(it => it.key === key)
    const it = this.data.allItems[i]
    if (!it) return
    if (it.confirmed) {
      const strs = this._beforeConfirm[key] || it.cells.map(() => '')
      delete this._beforeConfirm[key]
      this._setCells(i, strs, false, false)
    } else if (it.confirmOff) {
      wx.showToast({ title: '请先填盘点数量，至少填一格', icon: 'none' })
    } else {
      const strs = this._beforeConfirm[key] = it.cells.map(c => c.str)
      this._setCells(i, strs.map(s => s || '0'), true, false)
    }
  },

  // counted：是不是重新盘了（改变盘点时间），确认、取消时补 0、恢复空格不算
  _setCells(i, strs, confirmed, counted) {
    const old = this.data.allItems[i]
    const row = Object.assign({}, old, { cells: old.cells.map((c, n) => Object.assign({}, c, { str: strs[n] })), confirmed: !!confirmed })
    Object.assign(row, helper.countRow(row))
    const allItems = this.data.allItems.slice()
    allItems[i] = row
    const data = { [`allItems[${i}]`]: row, summary: helper.summarizeItems(allItems) }
    const v = this.data.visibleItems.findIndex(it => it.key === row.key)
    if (v >= 0) data[`visibleItems[${v}]`] = row
    this.setData(data)
    this._draftRow(row, counted !== false && old.cells.some((c, n) => c.str !== strs[n]))
  },

  onRemarkInput(e) {
    const remark = e.detail.value
    this.setData({ remark })
    this._touchDraft(q => {
      q.removeRemark = remark === this._savedRemark
      q.remark = q.removeRemark ? undefined : remark
    })
  },

  _buildPayload() {
    const payload = helper.buildSavePayload({
      date: this.data.endDate,
      // 新盘点单的时刻是第一个商品的盘点时间，各商品另有自己的时间
      asOfTime: (!this.data.selectedStocktakeId && this._draftOn() && this._draft && this._draft.as_of_time) || this.data.asOfTime,
      categories: this.data.categories,
      remark: this.data.remark,
      items: this.data.allItems
    })
    // 打开着盘点单时，备注清空就是要清掉
    if (this.data.selectedStocktakeId && !payload.remark) payload.remark = ''
    if (this._draftOn()) payload.draft_stocktake_id = Number(this.data.selectedStocktakeId) || 0
    return payload
  },

  _payloadKey() {
    const p = this._buildPayload()
    return JSON.stringify([p.remark, p.lines, p.cleared])
  },

  // 保存填过数和点了「确认」的；有差不为 0 的先列出来确认
  async onSave() {
    if (this.data.saving || this._checking) return
    if (!this.data.canStocktake) {
      wx.showToast({ title: '只能盘点当天的库存', icon: 'none' })
      return
    }
    if (this.data.selectedStocktakeId && this._savedPayload === this._payloadKey()) {
      wx.showToast({ title: '没有改动，不用重复保存', icon: 'none' })
      return
    }
    if (this._draftOn()) {
      // 先把草稿存全，顺便按最新的美团数据核对一遍
      this._checking = true
      const ok = await this._flushDraft(true)
      this._checking = false
      if (!ok) {
        wx.showToast({ title: '网络异常，请重试', icon: 'none' })
        return
      }
    }
    const diffRows = this.data.allItems.filter(it => it.actualNum !== null && it.diffNum).map(it => ({
      key: it.key,
      name: it.showName,
      spec: it.specShort,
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
      // 保存途中又填的，接着记在刚存的这张单下
      const id = this.data.selectedStocktakeId || 0
      if (this._queue && this._queue[id] && id !== saved.id) {
        this._queue[saved.id] = this._queue[id]
        delete this._queue[id]
      }
      wx.showToast({ title: '盘点已保存', icon: 'success' })
      this.setData({ selectedStocktakeId: saved.id, diffConfirmVisible: false, saving: false })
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
      // 有异常的在上面，无异常的在下面；没有记录的那段不显示
      this.setData({ historyList: list, historyGroups: [
        { key: 'diff', title: '有异常', list: list.filter(h => h.diff_items > 0) },
        { key: 'ok', title: '无异常', list: list.filter(h => !(h.diff_items > 0)) }
      ].filter(g => g.list.length) })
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
      dishHistoryDays: [],
      opExpiry: {}
    })
    this._refreshDishHistoryHead()
    const opExpiry = this._loadOpExpiry()
    try {
      const d = await api.getDishHistory(item.dish_code, item.dish_tag || '', 31)
      // 多取一天再截到 30 天：接口按零点截断，最早那个营业日会不完整
      const days = helper.buildDailyHistory(d && d.events, helper.shiftDate(this.data.today, -30), d && d.order_lines, d && d.unlinked_lines)
      const curText = d && d.tracked ? helper.formatQty(d.current_stock) : '未跟踪'
      await opExpiry // 一起显示，免得点到还没对上入库的按钮
      this.setData({ dishHistoryStock: curText, dishHistoryDays: days })
      this._refreshDishHistoryHead()
    } catch (_) {
    } finally {
      this.setData({ dishHistoryLoading: false })
    }
  },

  onOpenSoonList() {
    this.selectComponent('#expiry').openList()
  },

  // 点盘点表里的入库数：只有一次入库就直接登记，几次的打开明细选
  onTapInbound(e) {
    const item = this.data.allItems.find(x => x.key === e.currentTarget.dataset.key)
    if (!item || !this.data.expiryOn || !(item.inbounds || []).length) return
    if (item.inbounds.length > 1) return this.onOpenDishHistory(e)
    this.selectComponent('#expiry').openEdit(item, item.inbounds[0].source_key)
  },

  // 明细里有入库的「设置总数」才有按钮，登记那次入库
  onOpenOpExpiry(e) {
    const item = this._dishHistoryItem()
    const op = this.data.opExpiry[e.currentTarget.dataset.time]
    if (item && op) this.selectComponent('#expiry').openEdit(item, op.key)
  },

  async _loadOpExpiry() {
    const item = this._dishHistoryItem()
    if (!item || !this.data.expiryOn) return
    try {
      const d = await api.getDishExpiry(item.dish_code, item.dish_tag || '')
      if (item.key === this.data.dishHistoryKey) this.setData({ opExpiry: expiry.byOpTime(d.inbounds, expiry.dayOf(new Date())) })
    } catch (_) {
    }
  },

  onOpenDishExpiry() {
    const item = this._dishHistoryItem()
    if (item) this.selectComponent('#expiry').openDish(item)
  },

  // 登记过入库：只换登记的标记、到期日和每件数量（当场填的会加进商品设置），不重新加载，免得冲掉还没保存的实盘数
  async onExpiryChanged() {
    if (this.data.dishHistoryVisible) this._loadOpExpiry()
    const seq = this._loadSeq
    try {
      const d = await api.getSnapshot({
        startDate: this.data.startDate,
        date: this.data.endDate,
        categories: this.data.categories,
        stocktakeId: this.data.selectedStocktakeId || undefined,
        draft: this._draftOn() ? 'true' : undefined
      })
      if (!d || seq !== this._loadSeq) return
      const rows = {}
      ;(d.items || []).forEach(it => { rows[this._keyOf(it)] = it })
      const allItems = this.data.allItems.map(row => {
        const it = rows[row.key]
        return it ? Object.assign({}, row, { expiry: it.expiry, pack_sizes: it.pack_sizes, inbounds: it.inbounds, inMark: expiry.inboundMark(it) }, expiry.rowFields(it, this._expiryDay)) : row
      })
      this.setData({ allItems, expiryOn: !!d.expiry_on, expirySummary: d.expiry_on ? expiry.soonSummary(allItems, this._expiryDay) : {} })
      this.applyFilter()
      if (this.data.dishHistoryVisible) this._refreshDishHistoryHead()
    } catch (_) {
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
      const confirmed = {}
      this.data.allItems.forEach(it => { if (it.confirmed) confirmed[it.key] = it.actualNum })
      this.data.allItems.forEach(it => it.cells.forEach(c => { if (c.str) typed[it.key + '|' + c.id] = c.str }))
      this.setData({ placeVisible: false })
      await this.loadSnapshot(false)
      this.setData({
        allItems: this.data.allItems.map(it => {
          const row = Object.assign({}, it, { cells: it.cells.map(c => Object.assign({}, c, { str: typed[it.key + '|' + c.id] || c.str })) })
          Object.assign(row, helper.countRow(row))
          row.confirmed = row.key in confirmed && row.actualNum === confirmed[row.key] // 删掉有数的位置后总数变了，要重新确认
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

  // 商品设置：明细弹窗里给当前这一个商品设简称、商品名、规格、每件数量，都可以留空
  onOpenSettings() {
    const item = this._dishHistoryItem()
    if (item) this.setData({ setVisible: true, setName: item.dish_name, setForm: helper.settingsForm(item) })
  },

  onCloseSettings() {
    if (!this.data.setSaving) this.setData({ setVisible: false })
  },

  onSetInput(e) {
    const { field } = e.currentTarget.dataset
    const value = e.detail.value || ''
    this.setData({ [`setForm.${field}`]: field === 'ml' || field === 'packInput' ? value.replace(/\D/g, '') : value })
  },

  onPickProductName(e) {
    this.setData({ 'setForm.productName': e.currentTarget.dataset.name })
  },

  // 填了还没点「添加」就保存的，也算上。返回 false 是填得不对
  onAddPack() {
    const { problem, form } = helper.addPack(this.data.setForm)
    if (problem) wx.showToast({ title: problem, icon: 'none' })
    else this.setData({ setForm: form })
    return !problem
  },

  onRemovePack(e) {
    this.setData({ 'setForm.packs': this.data.setForm.packs.filter((_, i) => i !== Number(e.currentTarget.dataset.index)) })
  },

  async onSaveSettings() {
    if (this.data.setSaving) return
    const item = this._dishHistoryItem()
    if (!item || !this.onAddPack()) return
    const { setForm } = this.data
    if (setForm.ml && !Number(setForm.ml)) {
      wx.showToast({ title: '规格不能填 0', icon: 'none' })
      return
    }
    const set = helper.settingsOf(setForm)
    if (JSON.stringify(set) === JSON.stringify(helper.settingsOf(helper.settingsForm(item)))) {
      this.setData({ setVisible: false })
      return
    }
    this.setData({ setSaving: true })
    try {
      await api.saveSettings(Object.assign({ dish_code: item.dish_code, dish_tag: item.dish_tag || '' }, set))
      // 只换这几项，不重新加载，免得冲掉还没保存的实盘数
      const allItems = this.data.allItems.map(it => {
        if (it.key !== item.key) return it
        const next = Object.assign({}, it, set)
        return Object.assign(next, { showName: helper.showNameOf(next), specShort: helper.specShort(next) })
      })
      const productNames = !set.product_name || this.data.productNames.includes(set.product_name) ? this.data.productNames : this.data.productNames.concat(set.product_name)
      this.setData({ setVisible: false, allItems, productNames })
      this.applyFilter()
      this._refreshDishHistoryHead()
      wx.showToast({ title: '已保存', icon: 'success' })
    } catch (_) {
      // 失败原因 performWebRequest 已经提示，填的内容留着
    } finally {
      this.setData({ setSaving: false })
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
    this._sortSets = {} // 各套改过的顺序，换位置时先记在这里，保存时一起存
    this._sortFrom = {}
    this.setData({
      sortPlaces: [],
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
        product_name: it.product_name || '',
        showName: helper.showNameOf(it),
        specShort: helper.specShort(it),
        category_name: it.category_name || '',
        sort_order: it.sort_order,
        place_sorts: it.place_sorts
      }))
      this._sortBase = sortItems
      const sortPlaces = sortItems.some(it => it.place_sorts) ? (d.places || []).map(p => ({ id: p.id, name: p.name })) : []
      this.setData({ sortPlaces, sortLoading: false })
      this._showSortSet(this._placeOr(sortPlaces, this.data.sortPlace))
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
        product_name: it.product_name || '',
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

  // 成功返回 true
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

  // 换到某一套顺序：改过还没保存的接着用，没排过的位置从后端返回的默认顺序开始
  _showSortSet(id) {
    const own = !id || this._sortBase.some(it => it.place_sorts[id])
    if (!this._sortSets[id]) {
      this._sortSets[id] = helper.orderByPlace(this._sortBase, id)
        .map(it => (id && own ? Object.assign({}, it, { sort_order: it.place_sorts[id] || null }) : it))
      this._sortFrom[id] = this._sortKey(this._sortSets[id])
    }
    this.setData({ sortTarget: id, sortOwn: own, sortItems: this._sortSets[id], sortNums: {}, sortNumCount: 0, pickedKeys: [], dragIndex: -1, dragOffset: 0 })
    this._refreshSortRows()
    this._refreshPickVisible()
  },

  _sortKey: items => items.map(it => it.key).join('|'),

  // 把正在调的这一套记下来，填了序号、点选了还没应用的也算上
  _keepSortSet() {
    this._applyNumbers()
    const picking = this.data.sortMode === 'pick' && this.data.pickedKeys.length > 0
    this._sortSets[this.data.sortTarget] = picking ? this._pickedOrder() : this.data.sortItems
  },

  onSelectSortPlace(e) {
    const id = Number(e.currentTarget.dataset.id) || 0
    if (id === this.data.sortTarget || this.data.sortLoading || this.data.sortSaving) return
    this._keepSortSet()
    this._showSortSet(id)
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
    this._keepSortSet()
    const target = this.data.sortTarget
    if (!this._sortSets[target].length) {
      this.setData({ sortVisible: false })
      return
    }
    // 改过的几套一起存；都没改时存正在看的这一套
    const changed = Object.keys(this._sortSets).map(Number).filter(id => this._sortKey(this._sortSets[id]) !== this._sortFrom[id])
    this.setData({ sortSaving: true })
    try {
      for (const id of changed.length ? changed : [target]) await this._saveSortSet(id)
      this.setData({ sortVisible: false, dragIndex: -1, dragOffset: 0 })
      // 列表换成刚调的这一套，马上能看到结果
      this._setSortPlace(target)
      wx.showToast({ title: '排序已保存', icon: 'success' })
    } catch (_) {
      wx.showToast({ title: '保存排序失败，请重试', icon: 'none' })
    } finally {
      this.setData({ sortSaving: false })
    }
  },

  async _saveSortSet(id) {
    const items = this._sortSets[id].map((it, idx) => ({ dish_code: it.dish_code, dish_tag: it.dish_tag || '', sort_order: idx + 1 }))
    await api.saveSort(id ? { place_id: id, items } : { items })
    this._sortFrom[id] = this._sortKey(this._sortSets[id]) // 后面的没存上时，重试不再存这一套
    const orders = {}
    items.forEach(p => { orders[`${p.dish_code}__${p.dish_tag}`] = p.sort_order })
    const allItems = this.data.allItems.map(it => {
      const order = orders[it.key]
      if (!order) return it
      return Object.assign({}, it, id ? { place_sorts: Object.assign({}, it.place_sorts, { [id]: order }) } : { sort_order: order })
    })
    if (!id) allItems.sort((a, b) => (a.sort_order || 999999) - (b.sort_order || 999999))
    this.setData({ allItems })
  },

  noop() {}
})
