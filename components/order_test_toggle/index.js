// 订单详情页的「营业 / 测试订单」开关：只有系统管理员（职级 >= 300）看得到、点得动，后端同样校验。
// 测试订单不计入营业数据。改成功后触发 changed（detail.isTest 为 1 / 0），页面据此更新自己的 order.is_test。
const data = require('../../utils/data.js')

const MIN_LEVEL = 300

Component({
  properties: {
    orderId: { type: Number, value: 0 },
    isTest: { type: Number, value: 0 }
  },
  data: { visible: false, busy: false },
  lifetimes: {
    attached() {
      const app = getApp()
      Promise.resolve(app.loginPromiseNew).then(() => {
        const staff = app.globalData.staff
        this.setData({ visible: !!(staff && staff.title_level >= MIN_LEVEL) })
      }).catch(() => {})
    }
  },
  methods: {
    onToggle() {
      if (!this.data.visible || this.data.busy || !this.data.orderId) return
      const next = !this.data.isTest
      wx.showModal({
        title: next ? '设为测试订单' : '设为营业订单',
        content: next ? '测试订单不计入营业数据。确定把这张订单设为测试订单吗？'
          : '确定把这张订单设为营业订单吗？设置后它会计入营业数据。',
        success: res => { if (res.confirm) this._save(next) }
      })
    },
    _save(next) {
      this.setData({ busy: true })
      data.setOrderTestByStaffPromise(this.data.orderId, next, getApp().globalData.sessionKey).then(() => {
        this.setData({ busy: false })
        this.triggerEvent('changed', { isTest: next ? 1 : 0 })
        wx.showToast({ title: next ? '已设为测试' : '已设为营业', icon: 'success' })
      }).catch(() => {
        // 失败原因由请求层弹出
        this.setData({ busy: false })
      })
    }
  }
})
