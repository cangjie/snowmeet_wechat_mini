// 入库登记和到期日的几个全屏层：临期商品 → 一个商品的到期日明细 → 入库登记。页面用 selectComponent 调 openDish、openEdit、openList。
// 后端开关没开时页面不渲染这个组件
const api = require('../api.js')
const helper = require('./helper.js')
const { formatQty, showNameOf } = require('../../../../utils/dish_stocktake.js')
const digits = e => String(e.detail.value || '').replace(/\D/g, '')
const toast = title => wx.showToast({ title, icon: 'none' })

Component({
  data: {
    view: '', // list 临期商品，detail 明细，edit 登记
    loading: false,
    failed: false,
    saving: false,
    // 临期商品
    soonRows: [],
    unknownText: '',
    // 明细
    name: '',
    today: '',
    atDate: '',
    atTime: '',
    isNow: true,
    stockText: '',
    lots: [],
    unknownQty: 0,
    unknownText2: '',
    inbounds: [],
    packSizes: [], // 以前登记用过的每件多少瓶，可以有几种
    category: '',
    suppliers: [], // 这个分类可选的供应商，最近用过的在前
    lastSupplier: '', // 这个商品上次登记的
    // 登记
    supplier: '',
    supplierNew: false, // 正在填一个名单里没有的
    editKey: '',
    editTitle: '',
    editTotal: 0,
    editTotalText: '',
    editFilled: 0,
    editCanIgnore: false,
    editExact: false, // 是一次入库：能选供应商，到期日可以不填，合计对不上要确认；补登现有库存则必须有到期日、不能超过
    editDiff: 0,
    rows: [] // 每行：units 每件多少瓶、custom 是自己填的（不是点选的）、touched 改过件数或散瓶
  },

  methods: {
    noop() {},

    // ---- 页面调用 ----
    openList() {
      this._stack = []
      this._go('list')
      this.loadList()
    },

    async openDish(dish) {
      this._stack = []
      await this._showDish(dish)
    },

    // 从明细里某次入库点进来，存完、取消都直接回明细
    async openEdit(dish, sourceKey) {
      this._stack = []
      await this._showDish(dish)
      if (this.data.failed) return
      const inbound = this.data.inbounds.find(x => x.source_key === sourceKey)
      if (!inbound) return
      this._edit(inbound)
      this._stack = []
    },

    // ---- 层之间切换 ----
    _go(view) {
      if (this.data.view) this._stack.push(this.data.view)
      this.setData({ view, failed: false })
    },

    onBack() {
      if (this.data.saving) return
      const view = this._stack.pop() || ''
      this.setData({ view, failed: false, loading: false })
      if (view === 'list' && this._changed) this.loadList()
      if (!view && this._changed) {
        this._changed = false
        this.triggerEvent('changed')
      }
    },

    // ---- 临期商品 ----
    async loadList() {
      const seq = this._seq = (this._seq || 0) + 1
      const today = helper.dayOf(new Date())
      this.setData({ loading: true, failed: false, soonRows: [], unknownText: '' })
      try {
        const d = await api.getSnapshot({ categories: 'all' })
        if (seq !== this._seq) return
        const unknown = d.items.filter(it => it.expiry && it.expiry.unknown_qty > 0).length
        this.setData({ soonRows: helper.soonRows(d.items, today), unknownText: unknown ? `另有 ${unknown} 种商品的库存里有到期日未知的，不在这里显示` : '' })
      } catch (_) {
        if (seq === this._seq) this.setData({ failed: true })
      } finally {
        if (seq === this._seq) this.setData({ loading: false })
      }
    },

    onPickSoon(e) {
      const row = this.data.soonRows[e.currentTarget.dataset.index]
      if (row) this._showDish({ dish_code: row.dish_code, dish_tag: row.dish_tag, short_name: row.name })
    },

    // ---- 明细 ----
    async _showDish(dish) {
      this._dish = dish
      this._go('detail')
      this.setData({ name: showNameOf(dish), stockText: '', lots: [], inbounds: [], packSizes: [], unknownQty: 0 })
      this._setNow()
      await this.loadDish()
    },

    _setNow() {
      const now = new Date()
      this.setData({ isNow: true, today: helper.dayOf(now), atDate: helper.dayOf(now), atTime: now.toTimeString().slice(0, 5) })
    },

    async loadDish() {
      const seq = this._seq = (this._seq || 0) + 1
      const { isNow, atDate, atTime, today } = this.data
      this.setData({ loading: true, failed: false })
      try {
        const d = await api.getDishExpiry(this._dish.dish_code, this._dish.dish_tag, isNow ? '' : `${atDate} ${atTime}:59`)
        if (seq !== this._seq) return
        const day = isNow ? today : atDate
        this.setData({
          stockText: formatQty(d.stock),
          lots: d.lots.map(x => ({ date: x.expire_date, qtyText: formatQty(x.qty), level: helper.levelOf(x.expire_date, day), leftText: helper.leftText(x.expire_date, day) })),
          unknownQty: d.stock === null ? 0 : d.unknown_qty,
          unknownText2: formatQty(d.unknown_qty),
          inbounds: d.inbounds.map(x => helper.inboundView(x, day)),
          packSizes: d.pack_sizes || [],
          category: d.category_name || '',
          suppliers: d.suppliers || [],
          lastSupplier: d.last_supplier || ''
        })
      } catch (_) {
        if (seq === this._seq) this.setData({ failed: true })
      } finally {
        if (seq === this._seq) this.setData({ loading: false })
      }
    },

    onRetry() {
      if (this.data.view === 'list') this.loadList()
      else this.loadDish()
    },

    onPickDate(e) {
      this.setData({ atDate: e.detail.value, isNow: false })
      this.loadDish()
    },

    onPickTime(e) {
      this.setData({ atTime: e.detail.value, isNow: false })
      this.loadDish()
    },

    onNow() {
      this._setNow()
      this.loadDish()
    },

    // ---- 登记 ----
    onEditInbound(e) {
      this._edit(this.data.inbounds[e.currentTarget.dataset.index])
    },

    // 给现有库存里到期日未知的补登
    onFix() {
      this._edit({ kind: 'fix', source_key: '', qty: this.data.unknownQty, batches: [] })
    },

    _edit(x) {
      if (!x || this.data.loading) return
      const sizes = this.data.packSizes
      this._rowSeq = 0
      this._oldUnits = x.batches.map(b => String(b.units_per_pack || ''))
      const rows = x.batches.map(b => this._newRow(Object.assign({
        byMade: !!b.production_date, expire: b.expire_date, made: b.production_date || '', months: String(b.shelf_months || ''),
        packs: String(b.pack_count || ''), loose: String(b.loose_qty || ''), touched: true,
        units: String((b.pack_count && b.units_per_pack) || ''), custom: !sizes.length || (b.pack_count > 0 && !sizes.includes(b.units_per_pack))
      })))
      this._go('edit')
      this.setData({
        editKey: x.source_key,
        editTitle: x.kind === 'fix' ? (x.source_key ? `${x.timeText} 补登` : '补登现有库存') : `${x.timeText} ${x.title}`,
        // 改补登过的没有总数可对
        editTotal: x.kind === 'fix' && x.source_key ? 0 : x.qty,
        editTotalText: `${x.kind === 'fix' ? '到期日未知' : '入库'} ${formatQty(x.qty)}`,
        editExact: x.kind !== 'fix',
        // 没登记过的默认选这个商品上次的供应商
        supplier: x.batches.length ? x.supplier || '' : this.data.lastSupplier,
        supplierNew: false,
        editCanIgnore: x.kind === 'op' && !x.batches.length && !x.ignored
      })
      this._setRows(rows.length ? rows : [this._rowFor(x.qty)])
    },

    // ---- 供应商 ----
    // 再点一下取消
    onPickSupplier(e) {
      const { name } = e.currentTarget.dataset
      this.setData({ supplier: !this.data.supplierNew && name === this.data.supplier ? '' : name, supplierNew: false })
    },

    onNewSupplier() {
      if (!this.data.supplierNew) this.setData({ supplier: '', supplierNew: true })
    },

    onSupplierInput(e) {
      this.setData({ supplier: e.detail.value })
    },

    onRemoveSupplier(e) {
      const { name } = e.currentTarget.dataset
      wx.showModal({
        title: '去掉供应商',
        content: `${this.data.category}以后不再列出「${name}」，以前登记的不变`,
        confirmText: '去掉',
        success: async res => {
          if (!res.confirm) return
          try {
            await api.removeSupplier(this.data.category, name)
            this.setData(Object.assign({ suppliers: this.data.suppliers.filter(x => x !== name) }, this.data.supplier === name && { supplier: '' }))
          } catch (_) {
            // 失败原因 performWebRequest 已经提示
          }
        }
      })
    },

    _newRow(from) {
      return Object.assign({ key: ++this._rowSeq, units: '', custom: false, touched: false, packs: '', loose: '', byMade: false, expire: '', made: '', months: '' }, from)
    },

    // 按一个数量新加一行：只设了一种每件数量就自动选中，一种都没设的直接填
    _rowFor(qty, more) {
      const sizes = this.data.packSizes
      const units = sizes.length === 1 ? sizes[0] : 0
      return this._newRow(Object.assign({ units: String(units || ''), custom: !sizes.length }, more, helper.splitQty(Math.max(qty, 0), units)))
    },

    _setRows(rows) {
      const list = rows.map(r => helper.countEditRow(r))
      const editFilled = list.reduce((sum, r) => sum + r.qty, 0)
      this.setData({ rows: list, editFilled, editDiff: this.data.editTotal ? editFilled - this.data.editTotal : 0 })
    },

    _patchRow(e, patch) {
      const i = Number(e.currentTarget.dataset.index)
      this._setRows(this.data.rows.map((r, n) => (n === i ? Object.assign({}, r, patch) : r)))
    },

    onRowInput(e) {
      const { field } = e.currentTarget.dataset
      this._patchRow(e, Object.assign({ [field]: digits(e) }, (field === 'packs' || field === 'loose') && { touched: true }))
    },

    // 选每件多少瓶，再点一下取消
    onPickUnits(e) {
      const units = String(e.currentTarget.dataset.units)
      this._setUnits(e, units === this.data.rows[e.currentTarget.dataset.index].units ? '' : units, false)
    },

    // 长按：以后不再列出。这次入库原来就按它登记的，数字留着不动；新选的取消选中
    onRemoveUnits(e) {
      const size = Number(e.currentTarget.dataset.units)
      wx.showModal({
        title: '去掉每件数量',
        content: `「${this.data.name}」以后不再列出每件 ${size} 瓶，以前登记的不变`,
        confirmText: '去掉',
        success: async res => {
          if (!res.confirm) return
          try {
            await api.removePackSize(this._dish.dish_code, this._dish.dish_tag, size)
            this._changed = true
            const packSizes = this.data.packSizes.filter(x => x !== size)
            this.setData({ packSizes })
            this._setRows(this.data.rows.map(r => {
              if (r.custom || r.units !== String(size)) return packSizes.length ? r : Object.assign({}, r, { custom: true })
              if (this._oldUnits.includes(r.units)) return Object.assign({}, r, { custom: true })
              return Object.assign({}, r, { units: '', custom: !packSizes.length }, !r.touched && helper.splitQty(r.qty, 0))
            }))
          } catch (_) {
            // 失败原因 performWebRequest 已经提示
          }
        }
      })
    },

    onCustomUnits(e) {
      if (!this.data.rows[e.currentTarget.dataset.index].custom) this._setUnits(e, '', true)
    },

    onUnitsInput(e) {
      this._setUnits(e, digits(e), true)
    },

    // 数量还是自动带出来的，就保持瓶数不变重新拆成几件；自己填过件数的不动
    _setUnits(e, units, custom) {
      const row = this.data.rows[e.currentTarget.dataset.index]
      this._patchRow(e, Object.assign({ units, custom }, !row.touched && helper.splitQty(row.qty, Number(units))))
    },

    onRowDate(e) {
      this._patchRow(e, { [e.currentTarget.dataset.field]: e.detail.value })
    },

    onToggleMade(e) {
      this._patchRow(e, { byMade: !this.data.rows[e.currentTarget.dataset.index].byMade })
    },

    // 数量默认是还没填的；同一批货多半是同样的保质期，沿用上一行的
    onAddRow() {
      const last = this.data.rows[this.data.rows.length - 1]
      const left = this.data.editTotal ? this.data.editTotal - this.data.editFilled : 0
      this._setRows(this.data.rows.concat(this._rowFor(left, last && { byMade: last.byMade, months: last.months })))
    },

    onRemoveRow(e) {
      const i = Number(e.currentTarget.dataset.index)
      this._setRows(this.data.rows.filter((_, n) => n !== i))
    },

    async onSaveEdit() {
      const { rows, editKey, editExact, editTotal, editFilled } = this.data
      // 原来登记过的，把行都删掉再保存就是清掉登记
      const clearing = !rows.length && !!editKey
      const problem = clearing ? '' : helper.editProblem(rows, { qty: editTotal, exact: editExact })
      if (problem) return toast(problem)
      const body = Object.assign({ source_key: editKey, items: helper.saveItems(rows) }, editExact && { supplier: this.data.supplier.trim() })
      const mismatch = !clearing && editExact ? helper.mismatchText(editFilled, editTotal) : ''
      if (mismatch) {
        const res = await new Promise(resolve => wx.showModal({ title: '数量对不上', content: mismatch, confirmText: '确认保存', cancelText: '回去改', success: resolve, fail: () => resolve({}) }))
        if (!res.confirm) return
        body.allow_mismatch = true
      }
      await this._saveBatches(body, clearing ? '已清掉登记' : '已保存')
    },

    onIgnore() {
      wx.showModal({
        title: '不是进货',
        content: '这次只是改总数、没有进货的话，不用登记，以后也不再提醒',
        confirmText: '不是进货',
        success: res => { if (res.confirm) this._saveBatches({ source_key: this.data.editKey, ignored: true, items: [] }, '不再提醒') }
      })
    },

    async _saveBatches(body, done) {
      if (this.data.saving) return
      this.setData({ saving: true })
      try {
        await api.saveBatches(Object.assign({ dish_code: this._dish.dish_code, dish_tag: this._dish.dish_tag || '' }, body))
        this._changed = true
        wx.showToast({ title: done, icon: 'success' })
        this.setData({ saving: false })
        this.onBack()
        if (!this.data.view) return
        this._setNow()
        await this.loadDish()
      } catch (_) {
        // 失败原因 performWebRequest 已经提示，填的内容留着
      } finally {
        this.setData({ saving: false })
      }
    }
  }
})
