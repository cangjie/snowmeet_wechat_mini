// 美团账单卡片：自助收款页、订单详情页、订单列表共用。bill 是 utils/restaurant_order.js formatMeituanOrder 整理好的美团单。
// 点赠菜触发 gift { orderNo, idx, name, price }，点填入应收触发 fill { orderNo, amount }，怎么处理由页面定。
const util = require('../../../utils/util.js')

// 按分类分组（菜已按分类排好，每组第一道带 categoryHead），小计是这一类要收的钱：退掉的、赠送的不算，不含打折
function groupDishes(bill, giftedKeys) {
  const groups = []
  for (const dish of ((bill && bill.dishes) || [])) {
    if (!groups.length || dish.categoryHead) groups.push({ key: groups.length, name: dish.categoryHead || '', noRate: !!dish.noRateDiscount, cents: 0, dishes: [] })
    const group = groups[groups.length - 1]
    const gifted = !!(giftedKeys || {})[bill.orderNo + ':' + dish.idx]
    const free = dish.isReturned || dish.isGift
    if (!free && !gifted) group.cents += Math.round((Number(dish.totalPrice) || 0) * 100)
    group.dishes.push({ ...dish, gifted, canGift: !free && dish.totalPrice > 0 })
  }
  return groups.map(({ cents, ...group }) => ({ ...group, amountStr: util.showAmount(cents / 100) }))
}

Component({
  properties: {
    bill: { type: Object, value: null },
    giftedKeys: { type: Object, value: {} }, // { '美团单号:菜品序号': true }，在小程序里赠掉的菜
    giftable: { type: Boolean, value: false }, // 显示赠菜按钮
    fillable: { type: Boolean, value: false }, // 自助收款页：显示“填入应收”
    matched: { type: Boolean, value: false }, // 自助收款页：当前匹配的就是这张
    foldable: { type: Boolean, value: true }, // 列表页外面已经有展开按钮，这里就不再给
    detail: { type: Boolean, value: false } // 订单详情页、列表：显示匹配方式、金额差、支付方式
  },
  data: { groups: [], collapsed: false },
  observers: {
    'bill, giftedKeys'() { this.render() }
  },
  methods: {
    render() { this.setData({ groups: groupDishes(this.data.bill, this.data.giftedKeys) }) },
    toggle() { if (this.data.foldable) this.setData({ collapsed: !this.data.collapsed }) },
    giftTap(e) {
      const { idx, name, price } = e.currentTarget.dataset
      this.triggerEvent('gift', { orderNo: this.data.bill.orderNo, idx, name, price })
    },
    fillTap() { this.triggerEvent('fill', { orderNo: this.data.bill.orderNo, amount: this.data.bill.receivableInputStr }) }
  }
})
