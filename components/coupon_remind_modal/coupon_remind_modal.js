// components/coupon_remind_modal/coupon_remind_modal.js
Component({
  properties: {
    show: { type: Boolean, value: false },
    sceneTitle: { type: String, value: '已为顾客赠送优惠券' },
    coupons: { type: Array, value: [] }
  },
  methods: {
    onNoop() {},
    onConfirm() {
      this.triggerEvent('confirm')
    }
  }
})
