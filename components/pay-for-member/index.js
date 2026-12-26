// 店员代付：输入顾客手机号，查到会员（没有的付款时由后端新建）后通知页面重新出码。
// 目前只有餐饮收款用；以后零售、租赁、养护要用时，页面处理 change 事件即可
const app = getApp()
const util = require('../../utils/util.js')

Component({
  properties: {
    phone: String,          // 正在代付的手机号，空表示没有代付
    name: String,
    isNew: Boolean,
    orderMemberId: Number   // 订单现在的会员，换人时提醒
  },
  data: { visible: false, input: '', finding: false, found: null, error: '' },
  methods: {
    noop() {},
    open() {
      this.setData({ visible: true, input: this.data.phone || '', found: null, error: '' })
      if (this.data.phone) this._find(this.data.phone)
    },
    close() {
      this._seq = (this._seq || 0) + 1
      this.setData({ visible: false, finding: false })
    },
    onInput(e) {
      const input = String(e.detail.value || '').trim()
      this._seq = (this._seq || 0) + 1
      this.setData({ input, found: null, finding: false, error: '' })
      // 不能 return：输入框会把处理函数的返回值当成新内容显示
      if (input.length === 11) this._find(input)
    },
    async _find(phone) {
      const seq = this._seq = (this._seq || 0) + 1
      if (!/^1[3-9]\d{9}$/.test(phone)) return this.setData({ error: '手机号格式不对' })
      this.setData({ finding: true })
      try {
        const found = await util.performWebRequest(app.globalData.requestPrefix + 'RestaurantSelfPay/FindPayFor?sessionKey='
          + encodeURIComponent(app.globalData.sessionKey), { phone })
        if (seq === this._seq) this.setData({ found, finding: false })
      } catch (_) {
        if (seq === this._seq) this.setData({ finding: false, error: '查找会员失败，请重新输入' })
      }
    },
    confirm() {
      const found = this.data.found
      if (!found) return
      this.close()
      this.triggerEvent('change', { on: true, phone: found.phone, name: found.name || '', isNew: !found.memberId })
    },
    clear() { this.triggerEvent('change', { on: false, phone: '', name: '', isNew: false }) }
  }
})
