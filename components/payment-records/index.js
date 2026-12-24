Component({
  properties: {
    // 付款、退款要按时间混排时都放这里，退款行带 _isRefund
    payRows: { type: Array, value: [] },
    refundRows: { type: Array, value: [] },
    showRefundReason: { type: Boolean, value: false }
  }
})
