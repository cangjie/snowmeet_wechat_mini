// 勾选「他人代付」前先问一下，防止误触；取消勾选不问（用户 2027-01-02）。proxyPay 是点了以后要变成的状态
module.exports = proxyPay => !proxyPay ? Promise.resolve(true) : new Promise(resolve => wx.showModal({
  title: '标记为他人代付？',
  content: '这笔付款会记为他人代付，付款成功后不能再改。',
  confirmText: '标记', cancelText: '返回',
  success: r => resolve(!!r.confirm), fail: () => resolve(false)
}))
