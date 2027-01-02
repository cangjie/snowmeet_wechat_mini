// components/order-payment/index.js
// 按 _5 模板样式呈现的支付组件。仅根据 orderId 工作。
// 支持：微信支付（二维码 + WebSocket）、支付宝（暂时复用微信二维码 mock）、其他（现金/POS/京东 → 弹 modal 确认）。
const app = getApp()
const util = require('../../utils/util.js')
const confirmProxyPay = require('../../utils/proxy_pay_confirm.js')
const data = require('../../utils/data.js')
const localQrImage = require('../../utils/local_qr_image.js')
const depositPart = require('../../utils/care_deposit_part.js')
const careProxy = require('../../utils/care_proxy_deposit.js')

Component({
  properties: {
    orderId: Number
  },
  data: {
    payMethod: '',                 // 'wechat' | 'alipay' | 'other'，餐饮还有 'jd' | 'cash' | 'staff' | 'account'
    order: null,
    payingAmountStr: '',
    qrCodeUrl: '',
    paymentId: null,
    paymentStatus: 'pending',      // 'pending' | 'paid'
    payStage: 'waiting',           // 'waiting' | 'scanned' | 'paying' | 'paid' | 'cancelled'
    payStageLabel: '等待扫码…',
    othersPayMethods: ['京东收银', 'POS机刷卡', '现金'],
    subPayMethodIndex: null,
    subPayMethod: '',
    inputedPayMethod: '',
    loadingQr: false,
    payCardReady: false,      // 微信收款已出码，可以发支付卡片
    isZeroAmount: false,
    isCare: false,            // 养护订单
    isRestaurant: false,      // 餐饮接待单
    collectContact: { name: '', phone: '' }, // 餐饮挂账：先填上订单已有的顾客姓名电话
    proxyPay: false,          // 餐饮「他人代付」：只在这笔付款上记一下
    canOnAccount: false,      // 餐饮还没收过款、不是挂账的单才能挂账
    careWriteoff: false,      // 养护核销单（储值/卡券，无需外部支付）→ 微信核验会员本人 + 核销
    careDepositPart: false,   // 养护单勾了储值但余额不够整单：先「储值抵扣」一部分，其余另付
    depositPartAmount: 0,     // 这次要抵扣的储值金额（= 会员可用余额）
    depositPartAmountStr: '',
    depositBalanceStr: '',
    depositRestStr: '',       // 抵扣后还要另付的金额
    depositBusy: false,
    careDepositDeducted: false, // 养护单已经抵扣了储值、还差一部分没收
    depositDeductedStr: '',
    canUndoDepositPart: false,
    canProxyDeposit: false,   // 养护单可以选「他人储值支付」
    proxyPending: false,      // 已选他人储值支付、还没付清
    _verifyShow: false,       // 微信身份核验二维码弹层
    _verifyQrUrl: '',
    _verifyTip: ''
  },
  lifetimes: {
    attached() {
      var that = this
      that._statusTimer = null    // 状态轮询定时器
      that._paidHandled = false   // 支付成功是否已收尾（WS / 轮询去重）
      app.loginPromiseNew.then(function () {
        that.loadOrder()
        data.GetUnCommonPayMethodPromise && data.GetUnCommonPayMethodPromise().then(function (methods) {
          if (methods && methods.length) {
            that.setData({ othersPayMethods: that._otherMethods(methods) })
          }
        }).catch(function () {})
      })
    },
    detached() {
      var that = this
      that._detached = true
      that._paymentQrVersion = (that._paymentQrVersion || 0) + 1
      that._verifyQrVersion = (that._verifyQrVersion || 0) + 1
      that.stopStatusPolling()
      that._stopSelfPayPolling()
      that._stopVerifyPolling()
      that.closeSocket()
      // 支付卡片已经发给顾客的不能作废，店员离开后顾客还要付
      if (that.data.order && that.data.paymentId && that.data.paymentStatus !== 'paid' && !that._cardSent) {
        data.cancelPayingPromise(that.data.order.id, app.globalData.sessionKey, that.data.paymentId).catch(function () {})
      }
    }
  },
  methods: {
    loadOrder() {
      var that = this
      var orderId = that.properties.orderId
      if (!orderId) return
      data.getOrderByStaffPromise(orderId, app.globalData.sessionKey).then(function (order) {
        // 养护单勾了「使用储值」且还有应付：先查会员储值余额，判断是整单储值扣款还是「储值抵扣一部分」。
        // 查不到余额就按原来的整单储值扣款处理（扣款时后端仍会校验余额）。
        var needBalance = order.type === '养护' && order.dealed != 1 && order.pay_with_deposit
          && order.paying_amount > 0 && order.member_id
        if (!needBalance) return that._renderOrder(order, null)
        return Promise.resolve(data.getMemberAssetsByStaffPromise(order.member_id, app.globalData.sessionKey))
          .then(function (assets) { return that._renderOrder(order, assets && assets.depositTotal) })
          .catch(function () { return that._renderOrder(order, null) })
      })
    },

    // depositBalance：会员储值余额（只有「勾了使用储值且还有应付」的养护单才会查，其余为 null）
    _renderOrder(order, depositBalance) {
      var that = this
      var isCare = order.type === '养护'
      // 勾了储值但余额不够整单：先「储值抵扣」一部分，剩下的另付（不能直接储值扣款，扣款会因余额不足失败）
      var split = depositBalance == null ? null : depositPart.splitDeposit(depositBalance, order.paying_amount)
      var careDepositPart = !!(isCare && order.dealed != 1 && order.pay_with_deposit && split && split.mode === 'part')
      // 已抵扣过储值、订单还差一部分没收：沿用原来的收款方式收剩下的
      var deducted = depositPart.depositPartState(order)
      // 养护核销单：用了储值/卡券的未生效单（dealed!=1）无需外部支付，走「微信核验会员本人 + 核销」。
      // 质保/招待 0 元单在 PlaceCareOrder 里 dealed==1 已立即生效，不进此分支，走 isZeroAmount 免费确认。
      var careWriteoff = isCare && order.dealed != 1 && (order.paying_amount == 0 || order.pay_with_deposit) && !careDepositPart
      var patch = {
        order: order,
        isCare: isCare,
        isRestaurant: that._isRestaurantOrder(order),
        careWriteoff: careWriteoff,
        careDepositPart: careDepositPart,
        careDepositDeducted: deducted.deducted && deducted.rest > 0,
        canUndoDepositPart: deducted.deducted && deducted.rest > 0 && deducted.canUndo,
        depositDeductedStr: deducted.deducted ? util.showAmount(deducted.deposit) : '',
        payingAmountStr: util.showAmount(order.paying_amount),
        canProxyDeposit: careProxy.canStart(order),
        proxyPending: careProxy.isPending(order)
      }
      if (careDepositPart) {
        patch.depositPartAmount = split.deposit
        patch.depositPartAmountStr = util.showAmount(split.deposit)
        patch.depositBalanceStr = util.showAmount(depositBalance)
        patch.depositRestStr = util.showAmount(split.rest)
      } else if (deducted.deducted) {
        patch.depositRestStr = util.showAmount(deducted.rest)
      }
      if (order.paying_amount == 0) {
        if (order.dealed == 1) {
          // 无权益消耗的 0 元单（如养护纯质保/招待）下单时已立即生效（PlaceCareOrder/PlaceOrder 里
          // dealed=1 + EffectCareOrder，租赁 entertain 走 EffectRental 不设 dealed 不受影响）。
          // 「确认生效」按钮是给尚未处理的订单用的，此时点它会被 EffectUnpaidOrder 的 dealed
          // 守卫拦下返回「无效订单」（前端再叠一层「处理失败」）。这里直接当作已完成收尾。
          that._paidHandled = true
          patch.paymentStatus = 'paid'
          patch.payStage = 'paid'
          patch.payStageLabel = '已生效'
          that.setData(patch)
          that.triggerEvent('paid', { orderId: order.id, payMethod: '', order: order })
          return
        }
        if (!careWriteoff) { patch.isZeroAmount = true }
      }
      if (patch.isRestaurant) {
        var member = order.member || {}
        patch.collectContact = { name: order.contact_name || member.real_name || '', phone: order.contact_num || member.cell || '' }
        patch.canOnAccount = String(order.pay_option || '').trim() !== '挂账' && !(Number(order.paidAmount) > 0)
        patch.othersPayMethods = that._otherMethods(that.data.othersPayMethods, true)
      }
      that.setData(patch)
      if (patch.proxyPending) that.triggerEvent('proxy', { pending: true, token: order.careProxyDeposit.token, remaining: order.paying_amount, order: order })
      if (order.careCardSale && order.paidAmount >= order.total_amount) that.markPaid(order)
    },

    onConfirmFreeOrder() {
      this.effectUnpaidOrder('免费')
    },

    noop() {},

    // ── 养护核销：微信核验会员本人 → WriteoffCareOrder（储值实扣 / 券卡核销 → 生效）──
    onCareWriteoffVerify() {
      var that = this
      var order = that.data.order
      if (!order) return
      if (order.wechat_unverified) { that._doWriteoff(); return }
      that._openWechatVerify('writeoff')
    },
    _doWriteoff() {
      var that = this
      var order = that.data.order
      wx.showLoading({ title: '核销中…', mask: true })
      data.writeoffCareOrderPromise(order.id, app.globalData.sessionKey).then(function (updated) {
        wx.hideLoading()
        if (!updated) { wx.showToast({ title: '核销失败', icon: 'none' }); return }
        that._paidHandled = true
        that.stopStatusPolling()
        that.setData({ paymentStatus: 'paid', payStage: 'paid', payStageLabel: '已核销' })
        that.triggerEvent('paid', {
          orderId: order.id,
          payMethod: order.pay_with_deposit ? '储值支付' : '核销',
          order: updated
        })
      }).catch(function (err) {
        wx.hideLoading()
        var msg = (err && err._toastMsg) || '核销失败'
        wx.showToast({ title: msg, icon: 'none' })
      })
    },

    // ── 养护混合支付：储值先抵扣一部分，其余走原来的收款方式 ──
    // 点「储值抵扣」：订单会员本人微信核验后才扣（和整单储值扣款一样）
    onDepositPartTap() {
      var that = this
      var order = that.data.order
      if (!order || that.data.depositBusy) return
      if (order.wechat_unverified) { that._doDepositPart(); return }
      that._openWechatVerify('depositPart')
    },
    _doDepositPart() {
      var that = this
      var order = that.data.order
      var amount = that.data.depositPartAmount
      if (!order || !(amount > 0) || that.data.depositBusy) return
      that.setData({ depositBusy: true })
      wx.showLoading({ title: '储值抵扣中…', mask: true })
      depositPart.payPartPromise(order.id, amount, app.globalData.sessionKey).then(function () {
        wx.hideLoading()
        that.setData({ depositBusy: false })
        wx.showToast({ title: '已抵扣储值，请收取剩余款项', icon: 'none' })
        // 重新拉单：订单应付变成剩下的金额，界面切到正常收款方式
        that.loadOrder()
      }).catch(function () {
        // 失败原因 performWebRequest 已提示；重新拉单以服务端真实状态为准（请求超时但服务端已扣时也能看到）
        wx.hideLoading()
        that.setData({ depositBusy: false })
        that.loadOrder()
      })
    },
    // 顾客不付剩下的钱：撤销储值抵扣，储值退回会员，订单回到全额待付
    onUndoDepositPart() {
      var that = this
      var order = that.data.order
      if (!order || that.data.depositBusy) return
      wx.showModal({
        title: '撤销储值抵扣',
        content: '已抵扣的储值将退回会员账户，订单回到全额待付。确定撤销吗？',
        confirmText: '撤销抵扣',
        success: function (res) {
          if (!res.confirm) return
          that.setData({ depositBusy: true })
          wx.showLoading({ title: '撤销中…', mask: true })
          depositPart.undoPartPromise(order.id, app.globalData.sessionKey).then(function () {
            wx.hideLoading()
            // 作废还没付的二维码，界面回到「储值抵扣」
            that._paymentQrVersion = (that._paymentQrVersion || 0) + 1
            that.stopStatusPolling()
            that.closeSocket()
            that.setData({ depositBusy: false, payMethod: '', qrCodeUrl: '', paymentId: null, loadingQr: false,
              payStage: 'waiting', payStageLabel: '等待扫码…' })
            wx.showToast({ title: '已撤销，储值已退回', icon: 'success' })
            that.loadOrder()
          }).catch(function () {
            wx.hideLoading()
            that.setData({ depositBusy: false })
            that.loadOrder()
          })
        }
      })
    },

    // ── 他人储值支付：养护先开工，再把小程序卡片发给顾客或付款人 ──
    onProxyDepositTap() {
      var that = this
      var order = that.data.order
      if (!order || that.data.depositBusy) return
      if (careProxy.needVerify(order)) { that._openWechatVerify('proxy'); return }
      wx.showModal({
        title: '他人储值支付',
        content: '确定后可以马上开始养护，订单不能再修改。付清之前不能取板。',
        confirmText: '确定',
        success: function (res) { if (res.confirm) that._startProxyDeposit() }
      })
    },
    _startProxyDeposit() {
      var that = this
      if (that.data.depositBusy) return
      // 正在展示的收款码由后端作废，这里一起收起来
      that._paymentQrVersion = (that._paymentQrVersion || 0) + 1
      that.stopStatusPolling()
      that.closeSocket()
      that.setData({ depositBusy: true, payMethod: '', qrCodeUrl: '', paymentId: null, loadingQr: false })
      wx.showLoading({ title: '处理中…', mask: true })
      careProxy.startPromise(that.data.order.id).then(function () {
        wx.hideLoading()
      }).catch(function () {
        wx.hideLoading()   // 失败原因 performWebRequest 已提示
      }).then(function () {
        that.setData({ depositBusy: false })
        that.loadOrder()
      })
    },
    onProxyOrderDetail() {
      wx.redirectTo({ url: '/pages/admin/care/care_order_detail/care_order_detail?id=' + this.data.order.id })
    },

    // ── 微信身份核验二维码 + 轮询（照搬 rent_order_detail 机制，共用 order.wechat_unverified）──
    // purpose: 'writeoff'（0元/储值核销）| 'alipay'（支付宝支付前核验）
    _openWechatVerify(purpose) {
      var that = this
      var order = that.data.order
      if (!order) return
      that._verifyPurpose = purpose || 'writeoff'
      // 专用扫码落地路径 order_verify（公众平台已登记 → pages/order/identity_verify）
      var verifyUrl = 'https://mini.snowmeet.top/mapp/order_verify?verifyOrderId=' + order.id
      var qrCodeUrl = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(verifyUrl)
      var local = localQrImage.isLocalUrl(qrCodeUrl)
      var verifyVersion = that._verifyQrVersion = (that._verifyQrVersion || 0) + 1
      that.setData({ _verifyShow: true, _verifyQrUrl: local ? '' : qrCodeUrl, _verifyTip: '请订单会员本人的微信扫码核验身份' })
      if (local) localQrImage.load(qrCodeUrl).then(function (image) {
        if (that._verifyQrVersion === verifyVersion && that.data._verifyShow) that.setData({ _verifyQrUrl: image })
      }).catch(function () {
        if (that._verifyQrVersion === verifyVersion && that.data._verifyShow)
          that.setData({ _verifyTip: '二维码加载失败，请关闭后重试' })
      })
      that._startVerifyPolling()
    },
    _startVerifyPolling() {
      var that = this
      that._stopVerifyPolling()
      that._verifyTimer = setInterval(function () {
        var order = that.data.order
        if (!order) return
        data.getWechatVerifyStatusPromise(order.id, app.globalData.sessionKey).then(function (res) {
          if (res && res.verified) {
            that._stopVerifyPolling()
            order.wechat_unverified = true
            that.setData({ _verifyShow: false, order: order })
            wx.showToast({ title: '核验成功', icon: 'success' })
            if (that._verifyPurpose === 'alipay') {
              that.showAlipayMiniQrCode()
            } else if (that._verifyPurpose === 'other') {
              that.onConfirmOtherPaid()
            } else if (that._verifyPurpose === 'depositPart') {
              that._doDepositPart()
            } else if (that._verifyPurpose === 'proxy') {
              that.onProxyDepositTap()
            } else {
              that._doWriteoff()
            }
          }
        }).catch(function () { /* 轮询失败忽略，下个周期再试 */ })
      }, 2000)
    },
    _stopVerifyPolling() {
      if (this._verifyTimer) { clearInterval(this._verifyTimer); this._verifyTimer = null }
    },
    onWechatVerifyCancel() {
      this._stopVerifyPolling()
      this._verifyQrVersion = (this._verifyQrVersion || 0) + 1
      this.setData({ _verifyShow: false })
    },

    onMethodTap(e) {
      var method = e.currentTarget.dataset.method
      if (method !== this.data.payMethod) this._startMethod(method)
    },
    // 餐饮的京东收银、现金单独有一行，「其他支付」里不重复列
    _otherMethods(methods, restaurant) {
      return restaurant || this.data.isRestaurant ? methods.filter(function (m) { return m !== '京东收银' && m !== '现金' }) : methods
    },
    // 餐饮店员当场收到了（京东收银、现金、店员代付），或挂好了账
    onCollectDone(e) {
      var that = this
      var detail = e.detail, orderId = that.data.order.id
      var toDetail = function () { wx.redirectTo({ url: '/pages/restaurant/order_detail/index?id=' + orderId }) }
      if (detail.payMethod === '挂账') {
        wx.showToast({ title: '已挂账', icon: 'success' })
        toDetail()
        return
      }
      return data.getOrderByStaffPromise(orderId, app.globalData.sessionKey).then(function (order) {
        // 没收齐的留在本页，接着收剩下的
        if (Number(order.paying_amount) > 0) {
          that.setData({ payMethod: '' })
          that._renderOrder(order, null)
          wx.showToast({ title: '已收，还差 ' + util.showAmount(order.paying_amount), icon: 'none' })
          return
        }
        that._paidHandled = true
        that.setData({ paymentStatus: 'paid', payStage: 'paid', payStageLabel: '已收款' })
        that.triggerEvent('paid', { orderId: orderId, payMethod: detail.payMethod, order: order })
      }).catch(toDetail)
    },
    _startMethod(method) {
      var that = this
      that._paymentQrVersion = (that._paymentQrVersion || 0) + 1
      // 切换方式时清掉旧二维码 + 复位状态
      that.setData({
        payMethod: method,
        qrCodeUrl: '',
        loadingQr: false,
        payCardReady: false,
        paymentId: null,
        subPayMethodIndex: null,
        subPayMethod: '',
        inputedPayMethod: '',
        payStage: 'waiting',
        payStageLabel: '等待扫码…'
      })
      that._paidHandled = false
      that._cardSent = false
      that.stopStatusPolling()
      that._stopSelfPayPolling()
      that.triggerEvent('selfpay', { view: null })
      that.closeSocket()
      if ((method === 'wechat' || method === 'alipay') && that._isRestaurantOrder()) {
        that.showSelfPayQrCode()
        return
      }
      if (method === 'wechat') {
        that.showWepayQrCode()
      } else if (method === 'alipay') {
        // 养护支付宝支付：先微信核验会员本人（wechat_unverified=1），核验通过后再出支付宝支付码
        if ((that.data.isCare || (that.data.order && that.data.order.careCardSale)) && !(that.data.order && that.data.order.wechat_unverified)) {
          that._openWechatVerify('alipay')
          return
        }
        // 2026-05-30 落地：调 Order/GetAlipayMiniPayment 建一笔 alipay OrderPayment 拿 paymentId，
        // 编进支付宝小程序唤起 URL 做成二维码。顾客用支付宝扫该 QR → 自动跳进 alipay_snowmeet/pages/payment_entry?paymentId=...
        that.showAlipayMiniQrCode()
      }
    },

    // ── 餐饮接待单（含挂账）：和自助收款用同一种码，顾客扫码后在「餐饮支付」页自己填金额 ──
    _isRestaurantOrder(order) {
      order = order || this.data.order
      return !!order && String(order.type || '').trim() === '餐饮' && order.order_source === 'restaurant_reception'
    },
    _selfPayRequest(action, body, query) {
      return util.performWebRequest(app.globalData.requestPrefix + 'RestaurantSelfPay/' + action
        + '?sessionKey=' + encodeURIComponent(app.globalData.sessionKey) + (query || ''), body)
    },
    showSelfPayQrCode() {
      var that = this
      var order = that.data.order
      if (!order) return
      var version = that._paymentQrVersion || 0
      that.setData({ loadingQr: true })
      var body = { orderId: order.id, payChannel: that.data.payMethod }
      that._selfPayRequest('CreateForOrder', body).then(function (view) {
        if ((that._paymentQrVersion || 0) !== version) return
        that._selfPayId = view.id
        that.setData({ proxyPay: !!view.proxyPay })
        var qrCodeUrl = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(view.qrText)
        // 付款单要等顾客填了金额才有，所以这里不设 paymentId，离开本页也不会取消顾客正在付的款
        that._displayPaymentQr(null, qrCodeUrl, version)
        that._readyPayCard({ code: view.code })
        var poll = function () { that._pollSelfPay(view.id, version) }
        that._stopSelfPayPolling()
        that._selfPayTimer = setInterval(poll, 2000)
        util.performWebRequest(app.globalData.requestPrefix + 'Order/LogShowWechatQrCode/' + order.id + '?sessionKey=' + app.globalData.sessionKey, null)
      }).catch(function () {
        if ((that._paymentQrVersion || 0) === version) that.setData({ loadingQr: false })
      })
    },
    // 不换码，不影响订单归谁；换微信、支付宝时后端会沿用
    onProxyPayTap() {
      var that = this, version = that._paymentQrVersion || 0, proxyPay = !that.data.proxyPay
      if (that._proxyBusy || !that._selfPayId) return
      that._proxyBusy = true
      return confirmProxyPay(proxyPay).then(function (ok) {
        if (!ok || (that._paymentQrVersion || 0) !== version) return
        return that._selfPayRequest('SetProxyPay', { id: that._selfPayId, proxyPay: proxyPay }).then(function () {
          if ((that._paymentQrVersion || 0) === version) that.setData({ proxyPay: proxyPay })
        })
      }).catch(function () {}).then(function () { that._proxyBusy = false })
    },
    _stopSelfPayPolling() {
      if (this._selfPayTimer) { clearInterval(this._selfPayTimer); this._selfPayTimer = null }
    },
    _pollSelfPay(id, version) {
      var that = this
      var stale = function () { return that._detached || that._paidHandled || (that._paymentQrVersion || 0) !== version }
      return that._selfPayRequest('StaffStatus', undefined, '&id=' + id).then(function (view) {
        if (!view || stale()) return
        // 收款页据此提醒店员顾客填少了
        that.triggerEvent('selfpay', { view: view.stage === 'expired' ? null : view })
        if (view.stage === 'expired') {
          that._stopSelfPayPolling()
          that.setData({ payMethod: '', qrCodeUrl: '', payStage: 'waiting', payStageLabel: '等待扫码…' })
          wx.showToast({ title: '订单金额有变化，请重新选择支付方式', icon: 'none' })
          that.loadOrder()
          return
        }
        if (view.paymentSucceeded && view.orderReady) {
          return data.getOrderByStaffPromise(that.data.order.id, app.globalData.sessionKey).then(function (order) {
            if (stale()) return
            that._stopSelfPayPolling()
            that.markPaid(order)
          })
        }
        var stage = view.stage === 'waiting_scan' ? 'waiting' : view.paymentId ? 'paying' : 'scanned'
        that.setData({ payStage: stage, payStageLabel: { waiting: '等待扫码…', scanned: '已扫码', paying: '支付中…' }[stage] })
      }).catch(function () { /* 轮询失败忽略，下个周期再试 */ })
    },

    // 支付宝小程序方案：QR 内容是 alipays://platformapi/startapp 唤起 URL，
    // appId=2021006157624571 是 alipay_snowmeet 工程的小程序 appId（独立于商户 appId 2021004143665722）
    showAlipayMiniQrCode() {
      var that = this
      var order = that.data.order
      if (!order) return
      var version = that._paymentQrVersion || 0
      that.setData({ loadingQr: true })
      var payUrl = app.globalData.requestPrefix + 'Order/GetAlipayMiniPayment/' + order.id.toString()
        + '?sessionKey=' + app.globalData.sessionKey
      util.performWebRequest(payUrl, null).then(function (payment) {
        if ((that._paymentQrVersion || 0) !== version || that.data.payMethod !== 'alipay') return
        // 支付宝小程序唤起 URL（标准 scheme）：appId + page + query
        // 注意 page 和 query 都要 encodeURIComponent 一次（再被 GetQRCode 整体 encode 一次）
        var schemePage = encodeURIComponent('pages/payment_entry/index?paymentId=' + payment.id.toString())
        var schemeUrl = 'alipays://platformapi/startapp?appId=2021006157624571&page=' + schemePage
        var qrCodeUrl = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(schemeUrl)
        console.log('[order-payment] alipay scheme URL:', schemeUrl)
        that._displayPaymentQr(payment.id, qrCodeUrl, version)
        // 复用现有 LogShowWechatQrCode 记录展示事件（场景文案在后端，跨支付通道复用）
        var logUrl = app.globalData.requestPrefix + 'Order/LogShowWechatQrCode/' + payment.order_id.toString() + '?sessionKey=' + app.globalData.sessionKey
        util.performWebRequest(logUrl, null)
        // 同样开 WebSocket 监听 paymentpaid 事件，让 wechat 侧收到支付成功通知
        that.initWebSocket()
        that.startStatusPolling()
      }).catch(function (err) {
        console.warn('[order-payment] GetAlipayMiniPayment 失败', err)
        if ((that._paymentQrVersion || 0) === version) that.setData({ loadingQr: false })
      })
    },

    showWepayQrCode() {
      var that = this
      var order = that.data.order
      if (!order) return
      var version = that._paymentQrVersion || 0
      that.setData({ loadingQr: true })
      var payUrl = app.globalData.requestPrefix + 'Order/GetWepayPayment/' + order.id.toString() + '?sessionKey=' + app.globalData.sessionKey
      util.performWebRequest(payUrl, null).then(function (payment) {
        if ((that._paymentQrVersion || 0) !== version || that.data.payMethod !== 'wechat') return
        var qrText = 'https://mini.snowmeet.top/mapp/order_payment?paymentId=' + payment.id.toString()
        var qrCodeUrl = app.globalData.requestPrefix + 'MediaHelper/GetQRCode?qrCodeText=' + encodeURIComponent(qrText)
        that._displayPaymentQr(payment.id, qrCodeUrl, version)
        that._readyPayCard({ paymentId: payment.id })
        var logUrl = app.globalData.requestPrefix + 'Order/LogShowWechatQrCode/' + payment.order_id.toString() + '?sessionKey=' + app.globalData.sessionKey
        util.performWebRequest(logUrl, null)
        that.initWebSocket()
        that.startStatusPolling()
      }).catch(function () {
        if ((that._paymentQrVersion || 0) === version) that.setData({ loadingQr: false })
      })
    },

    _displayPaymentQr(paymentId, url, version) {
      var that = this
      if (!localQrImage.isLocalUrl(url)) {
        that.setData({ paymentId: paymentId, qrCodeUrl: url, loadingQr: false })
        return
      }
      // 开发者工具的图片加载不接受自签名证书；wx.request 可在本地调试设置下读取 PNG。
      that.setData({ paymentId: paymentId, qrCodeUrl: '', loadingQr: true })
      localQrImage.load(url).then(function (image) {
        if ((that._paymentQrVersion || 0) !== version || that.data.paymentId !== paymentId) return
        that.setData({ qrCodeUrl: image, loadingQr: false })
      }).catch(function () {
        if ((that._paymentQrVersion || 0) !== version || that.data.paymentId !== paymentId) return
        that.setData({ qrCodeUrl: '', loadingQr: false })
        wx.showToast({ title: '二维码加载失败，请重试', icon: 'none' })
      })
    },

    onSubMethodChange(e) {
      var that = this
      var idx = parseInt(e.detail.value, 10)
      var list = that.data.othersPayMethods
      that.setData({
        subPayMethodIndex: idx,
        subPayMethod: list[idx]
      })
    },
    onInputMethod(e) {
      this.setData({ inputedPayMethod: e.detail.value })
    },

    onConfirmOtherPaid() {
      var that = this
      if (that.data.order && that.data.order.careCardSale && !that.data.order.wechat_unverified) {
        that._openWechatVerify('other')
        return
      }
      var payMethod = that.data.subPayMethod
      if (that.data.subPayMethodIndex === that.data.othersPayMethods.length - 1) {
        payMethod = that.data.inputedPayMethod
      }
      if (!payMethod) {
        wx.showToast({ title: '请选择支付方式', icon: 'none' })
        return
      }
      wx.showModal({
        title: '确认收款',
        content: '请确认已收到款项（' + payMethod + '）。确认后将标记订单为已支付。',
        success: function (res) {
          if (res.confirm) {
            that.effectUnpaidOrder(payMethod)
          }
        }
      })
    },

    effectUnpaidOrder(payMethod) {
      var that = this
      var order = that.data.order
      var url = app.globalData.requestPrefix + 'Order/EffectUnpaidOrder/' + order.id.toString()
        + '?sessionKey=' + app.globalData.sessionKey
        + '&payMethod=' + encodeURIComponent(payMethod)
        + '&payLater=false'
      wx.showLoading({ title: '处理中…' })
      util.performWebRequest(url, null).then(function (paidOrder) {
        wx.hideLoading()
        that._paidHandled = true
        that.stopStatusPolling()
        that.setData({ paymentStatus: 'paid', payStage: 'paid', payStageLabel: '已收款' })
        that.triggerEvent('paid', { orderId: order.id, payMethod: payMethod, order: paidOrder })
      }).catch(function () {
        wx.hideLoading()
        wx.showToast({ title: '处理失败', icon: 'none' })
      })
    },

    // 微信收款：把付款页做成小程序卡片发给顾客，卡片内容由所在页面的 onShareAppMessage 给出
    _readyPayCard(target) {
      var order = this.data.order
      if (this.data.payMethod !== 'wechat' || !(target.code || target.paymentId)) return
      this.setData({ payCardReady: true })
      this.triggerEvent('paycard', Object.assign({ type: order.type, amount: order.paying_amount, order: order }, target))
    },
    onSendPayCard() { this._cardSent = true },

    // 支付宝打不开微信小程序，仍转发二维码图片
    onShareQrCode() {
      if (!this.data.qrCodeUrl) {
        wx.showToast({ title: '二维码尚未生成', icon: 'none' })
        return
      }
      localQrImage.share(this.data.qrCodeUrl)
    },

    // WebSocket：等待扫码支付完成
    initWebSocket() {
      var that = this
      var watchedPaymentId = that.data.paymentId
      var socket = wx.connectSocket({
        url: 'wss://' + app.globalData.domainName + '/ws',
        header: { 'content-type': 'application/json' }
      })
      socket.onOpen(function () {
        var cmd = JSON.stringify({ command: 'paymentpaid', id: watchedPaymentId })
        socket.send({ data: cmd })
      })
      socket.onMessage(function (res) {
        try {
          if (that._detached || socket !== that.data.socket || watchedPaymentId !== that.data.paymentId) return
          var ret = JSON.parse(res.data)
          if (ret.code === 0) {
            var payments = (ret.data && Array.isArray(ret.data.payments)) ? ret.data.payments : []
            var matched = payments.find(function (p) { return Number(p.id) === Number(watchedPaymentId) })
            if (matched && matched.valid == 1 && String(matched.status || '').trim() === '支付成功') {
              that.markPaid(ret.data)
            } else {
              that.closeSocket()
              that.pollLiveStatus()
            }
          } else {
            that.closeSocket()
            that.pollLiveStatus()
          }
        } catch (e) {}
      })
      socket.onError(function () {})
      socket.onClose(function () {})
      that.setData({ socket: socket })
    },
    closeSocket() {
      var socket = this.data.socket
      if (!socket) return
      try { socket.close({}) } catch (e) {}
      this.setData({ socket: null })
    },

    // ---------- 支付状态实时轮询：等待扫码 → 顾客已扫码 → 顾客支付中 → 已支付 ----------
    startStatusPolling() {
      var that = this
      that.stopStatusPolling()
      if (!that.data.paymentId) return
      // 立刻拉一次，之后每 2s 轮询，直到支付成功 / 组件销毁 / 切换支付方式
      that.pollLiveStatus()
      that._statusTimer = setInterval(function () {
        that.pollLiveStatus()
      }, 2000)
    },
    stopStatusPolling() {
      if (this._statusTimer) {
        clearInterval(this._statusTimer)
        this._statusTimer = null
      }
    },
    pollLiveStatus() {
      var that = this
      var paymentId = that.data.paymentId
      if (!paymentId || that._paidHandled) {
        that.stopStatusPolling()
        return
      }
      data.getPaymentLiveStatusPromise(paymentId).then(function (st) {
        // 轮询期间可能已切换支付方式 / 已收尾，丢弃过期结果
        if (!st || that._paidHandled || paymentId !== that.data.paymentId) return
        var labelMap = {
          waiting: '等待扫码…',
          scanned: '顾客已扫码',
          paying: '顾客支付中…',
          paid: '已收款',
          cancelled: '支付已取消'
        }
        var stage = st.stage || 'waiting'
        that.setData({
          payStage: stage,
          payStageLabel: labelMap[stage] || '等待扫码…'
        })
        if (stage === 'paid') {
          // 兜底：万一 WebSocket 漏收，轮询也能收尾。拉一次最新订单再 markPaid。
          data.getOrderByStaffPromise(that.data.order.id, app.globalData.sessionKey).then(function (order) {
            that.markPaid(order)
          }).catch(function () {
            that.markPaid(that.data.order)
          })
        }
      }).catch(function () {})
    },
    // 支付成功统一收尾（WebSocket 与轮询共用，_paidHandled 去重，避免重复 triggerEvent）
    markPaid(order) {
      if (this._paidHandled) return
      this._paidHandled = true
      this.stopStatusPolling()
      this.closeSocket()
      this.setData({ paymentStatus: 'paid', payStage: 'paid', payStageLabel: '已收款' })
      this.triggerEvent('paid', {
        orderId: this.data.order.id,
        payMethod: this.data.payMethod === 'alipay' ? '支付宝' : '微信支付',
        order: order
      })
    }
  }
})
