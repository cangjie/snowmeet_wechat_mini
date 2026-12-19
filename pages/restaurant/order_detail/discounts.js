// 订单详情页的赠菜、打折、减免、抹零、招待、挂账（和自助收款页同一套操作）。每次改完直接存到订单，再重新加载。
const tools = require('../discount_tools.js')
const toolReset = { activeOrderTool: '', rateInput: '', toolAmountInput: '', toolReasonInput: '', oddmentHints: [], onAccountNameInput: '', onAccountMemoInput: '' }
const initialData = () => ({ discountLineId: 0, discounts: [], giftedDishKeys: {}, originalBill: '', discountTotalStr: '', bill: '', discountBusy: false, onAccountBusy: false, ...toolReset })
const toast = title => wx.showToast({ title, icon: 'none' })
const confirm = (title, content) => new Promise(resolve => wx.showModal({ title, content, success: r => resolve(!!r.confirm), fail: () => resolve(false) }))

// 没收过款，或者预付过但美团还没结账的订单才能改，挂账的不能；优惠记在原单那条明细上
function editableLine(order, lines, meituanOrders) {
  if (!order || order.isOnAccount || String(order.pay_option || '').trim() === '挂账' || Number(order.closed) === 1
    || ((Number(order.paidAmount) > 0 || Number(order.refundAmount) > 0) && !(meituanOrders || []).some(mt => mt.isUnpaid))) return null
  const line = (lines || []).find(x => x.is_original) || (lines || [])[0]
  return line && !line.entertain && line.amount != null ? line : null
}

// data、app 由页面传入
const methods = (data, app) => ({
  initDiscounts(lines, meituanOrders) {
    const line = editableLine(this.data.order, lines, meituanOrders)
    if (!line) return this.setData({ ...toolReset, discountLineId: 0, discounts: [], giftedDishKeys: {} })
    const discounts = tools.restore(this.data.order.discounts, meituanOrders)
    const bill = tools.round2(Number(line.amount) - (Number(line.discount_amount) || 0)), total = tools.sum(discounts)
    this._discountExpected = line.amount
    this._discountMeituan = meituanOrders
    this.setData({ ...toolReset, discountLineId: line.id, discounts, giftedDishKeys: tools.giftedKeys(discounts),
      originalBill: String(tools.round2(bill + total)), discountTotalStr: total > 0 ? String(total) : '', bill: String(bill) })
  },
  // change(当前优惠, 原应收) 返回改完后的列表；输入不对时抛出提示文字
  async changeDiscounts(change) {
    if (this.data.discountBusy || !this.data.discountLineId) return
    const base = Number(this.data.originalBill)
    let next
    try {
      next = change(this.data.discounts, base)
      if (tools.sum(next) > base) throw '优惠合计不能超过账单金额'
    } catch (err) {
      if (typeof err !== 'string') throw err
      return toast(err)
    }
    this.setData({ discountBusy: true })
    try {
      await data.setRestaurantDiscountsPromise(this._orderId, this.data.discountLineId, this._discountExpected, tools.serialize(next), app.globalData.sessionKey)
    } catch (err) { toast(typeof err === 'string' && err ? err : '优惠没有保存成功，请重试') }
    finally {
      // 不管成没成都以服务器上的为准
      try { await this.loadOrder() } finally { this.setData({ discountBusy: false }) }
    }
  },
  toggleDishGift(e) {
    const { orderNo, idx, name, price } = e.currentTarget.dataset
    return this.changeDiscounts(list => tools.toggleDish(list, orderNo, idx, name, Number(price)))
  },
  removeDiscount(e) {
    const index = Number(e.currentTarget.dataset.index)
    return this.changeDiscounts(list => list.filter((_, i) => i !== index))
  },
  orderToolTap(e) {
    const tool = e.currentTarget.dataset.tool
    const active = this.data.activeOrderTool === tool ? '' : tool
    const before = Number(this.data.originalBill) - tools.sum(tools.without(this.data.discounts, 'oddment'))
    this.setData({ ...toolReset, activeOrderTool: active, oddmentHints: active === 'oddment' ? tools.oddmentHints(Math.max(0, tools.round2(before))) : [] })
  },
  rateInput(e) { this.setData({ rateInput: e.detail.value.trim() }) },
  toolAmountInput(e) { this.setData({ toolAmountInput: e.detail.value.trim() }) },
  toolReasonInput(e) { this.setData({ toolReasonInput: e.detail.value }) },
  applyQuickRate(e) { return this.changeDiscounts((list, base) => tools.rate(list, base, Number(e.currentTarget.dataset.rate), this._discountMeituan)) },
  confirmCustomRate() { return this.changeDiscounts((list, base) => tools.rate(list, base, Number(this.data.rateInput), this._discountMeituan)) },
  confirmManualDiscount() { return this.changeDiscounts(list => tools.manual(list, Number(this.data.toolAmountInput), this.data.toolReasonInput.trim())) },
  applyQuickOddment(e) { return this.changeDiscounts(list => tools.oddment(list, Number(e.currentTarget.dataset.amount), e.currentTarget.dataset.label || '手动抹零')) },
  confirmCustomOddment() { return this.changeDiscounts(list => tools.oddment(list, Number(this.data.toolAmountInput), '手动抹零')) },
  confirmPartialEntertain() { return this.changeDiscounts(list => tools.entertain(list, Number(this.data.toolAmountInput), this.data.toolReasonInput.trim())) },
  async confirmFullEntertain() {
    if (this.data.discountBusy || !await confirm('整单招待', '应付会变成 ¥0，已经收的钱要退给顾客。确认招待？')) return
    return this.changeDiscounts((list, base) => tools.entertainAll(list, base))
  },
  onAccountNameInput(e) { this.setData({ onAccountNameInput: e.detail.value }) },
  onAccountMemoInput(e) { this.setData({ onAccountMemoInput: e.detail.value }) },
  async confirmMarkOnAccount() {
    if (this.data.onAccountBusy || this.data.discountBusy || !this.data.discountLineId) return
    this.setData({ onAccountBusy: true })
    try {
      if (!await confirm('转为挂账', '转挂账后不能再改优惠。确认转为挂账？')) return
      await data.markRestaurantOrderOnAccountPromise(this._orderId, this.data.onAccountNameInput.trim(), this.data.onAccountMemoInput.trim(), app.globalData.sessionKey)
      wx.showToast({ title: '已转为挂账', icon: 'success' })
      await this.loadOrder()
    } catch (err) { toast(typeof err === 'string' && err ? err : '转挂账失败，请重试') }
    finally { this.setData({ onAccountBusy: false }) }
  }
})
// 多收的钱：美团没结账时是预付余额，结了账就是该退的
function excessText(excess, meituanOrders, show) {
  if (!(excess > 0)) return ''
  if ((meituanOrders || []).some(mt => mt.isUnpaid)) return '预付余额 ' + show(excess) + '，加菜会从这里扣'
  return (meituanOrders || []).length ? '应退 ' + show(excess) + '，请点击退款' : '多收 ' + show(excess) + '，可点击退款'
}
// 应付和美团应收对不上的（店员手动改过金额等）标出差额；小程序里设的优惠、已在美团照着打过的都不算差额
function withDifference(mt, line, order, count) {
  if (!line || line.amount == null || line.entertain || count !== 1 || mt.matchTier === 'ON_ACCOUNT') return mt
  const target = Number(mt.receivableNum), due = tools.round2(line.amount)
  if (!Number.isFinite(target) || (mt.status !== 200 && mt.status !== 300)) return Object.assign({}, mt, { hasDiff: false })
  const mini = tools.sum((order.discounts || []).filter(d => d && Number(d.valid) === 1 && d.sub_biz_type === 'mini_selfpay'))
  const diff = tools.round2(due + mini - target)
  const same = Math.abs(diff) < 0.005 || Math.abs(due - target) < 0.005
  return Object.assign({}, mt, { hasDiff: !same, diffStr: same ? '' : (diff > 0 ? '+¥' : '-¥') + Math.abs(diff).toFixed(2), matchReason: '订单金额与美团应收不一致，请核对' })
}
module.exports = { initialData, methods, excessText, withDifference }
