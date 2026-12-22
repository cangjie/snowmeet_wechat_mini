// pages/order/payment_entry.js
const app = getApp()
const data = require('../../utils/data.js')
const util = require('../../utils/util.js')
const payAmountRules = require('../../utils/restaurant_pay_amount.js')
const foodVoucherSubscribe = require('../../utils/food_voucher_subscribe.js')
Page({

  /**
   * Page initial data
   */
  data: {
    paying: false,
    amountEditable: false, // 餐饮付款码：顾客可以改付款金额
    payAmount: '',
    paymentId: 0,
    scannerId: '',
    identity: null,        // CheckPayerIdentityResult；status 决定渲染哪段 UI
    orderLoadFailed: false, // GetOrderFromPaymentByCustomer 失败时为 true，wxml 走 fallback 视图(最小订单卡 + 继续支付)
    subscribeModal: { show: false, blocked: false, accepted: false }
  },

  /**
   * Lifecycle function--Called when page load
   */
  onLoad(options) {
    var paymentId = options.paymentId
    var that = this
    that.setData({paymentId})
    if (options.q != undefined){
      var url = decodeURIComponent(options.q)
      console.log('scan url', url)
      var urlArr = url.split('?')
      var queryStr = urlArr[urlArr.length - 1]
      paymentId = parseInt(queryStr.replace('paymentId=', ''))
      that.setData({paymentId})
    }
  },
  onReady() {

  },

  /**
   * Lifecycle function--Called when page show
   */
  onShow() {
    var that = this
    app.loginPromiseNew.then(function (resolve){
      // 从 globalData 取扫码方 openid（登录后由 MemberLogin 写入 app.globalData.member）
      var member = app.globalData.member || {}
      console.log('[payment_entry] globalData.member', { id: member.id, cell: member.cell, wechatMiniOpenId: member.wechatMiniOpenId })
      that.setData({ scannerId: member.wechatMiniOpenId || '' })
      data.getOrderFromPaymentByCustomer(that.data.paymentId, app.globalData.sessionKey).then(function (order){
        that.setData({ orderLoadFailed: false })
        that.renderData(order)
        if (!order || order.payStatus !== '支付成功') that._refreshIdentity()
      }).catch(function (err){
        // 散客 / sessionKey 失效 / 后端 code!=0 → 不卡死页面,走 fallback 视图让用户仍能继续支付
        // _refreshIdentity 不依赖 order,仍要拉以驱动支付按钮 + 软授权
        console.warn('getOrderFromPaymentByCustomer failed', err)
        that.setData({ orderLoadFailed: true, order: null, payment: null })
        that._refreshIdentity()
      })
    }).catch(function (err){
      // loginPromiseNew 失败极少见,兜底防整页 stall
      console.warn('loginPromiseNew failed', err)
      that.setData({ orderLoadFailed: true })
    })
  },

  // 拉 PaymentIdentity/CheckPayerIdentity，结果写到 data.identity 驱动 UI
  // scannerId 拿不到时不报错 — 后端会用 sessionKey 反查 mini_session 兜底
  _refreshIdentity() {
    var that = this
    if (!that.data.paymentId) {
      that.setData({ identity: { status: 'error', errorCode: 'no_payment_id', errorMessage: '支付参数缺失' } })
      return
    }
    data.checkPayerIdentityPromise(that.data.paymentId, 'wechat', that.data.scannerId || '', app.globalData.sessionKey)
      .then(function (result) {
        console.log('[CheckPayerIdentity]', {
          status: result.status,
          scannerMemberId: result.scannerMemberId,
          scannerHasCell: result.scannerHasCell,
          scannerMaskedCell: result.scannerMaskedCell,
          orderMemberId: result.orderMemberId,
          orderMemberMaskedCell: result.orderMemberMaskedCell,
          orderMemberName: result.orderMemberName
        })
        that.setData({ identity: result })
        // 付款环节不弹头像昵称（2026-11-15 用户：不论什么情况，付款的环节都不要询问，让顾客授权昵称和头像）
        // 所有业务打开支付页均不自动调起微信支付，由顾客自己点「敬请支付」（2026-12-11 用户要求）。
      })
      .catch(function (err) {
        // performWebRequest 已 toast。后端拒绝时 err 是它的原话：
        //   「支付记录不存在」= 这笔付款已被作废（店员重新出过码，旧码不能再付），不是身份问题，要明说二维码失效；
        //   其他后端原话（如「订单已支付或已取消」）照实显示；
        //   没有后端原话（网络不通、接口出错）才提示身份验证查询失败。
        var backendMessage = (typeof err === 'string' && err.trim()) ? err.trim() : ''
        var errorCode = 'check_failed'
        var errorMessage = '身份验证查询失败，请重试'
        if (backendMessage === '支付记录不存在') {
          errorCode = 'payment_not_found'
          errorMessage = '二维码已失效，请让店员重新出码'
        } else if (backendMessage) {
          errorCode = 'check_rejected'
          errorMessage = backendMessage
        }
        that.setData({ identity: { status: 'error', errorCode: errorCode, errorMessage: errorMessage } })
      })
  },

  // 子组件 ConfirmPayIdentity 落库后回调，刷新本地 identity
  // status 转 direct 时重拉订单，由顾客手动点击「敬请支付」
  onIdentityRefreshed(e) {
    var that = this
    var result = e && e.detail && e.detail.result
    console.log('[payment_entry] onIdentityRefreshed', { status: result && result.status, scannerMemberId: result && result.scannerMemberId })
    if (!result) return
    if (result.status === 'direct') {
      that.setData({ identity: result })
      data.getOrderFromPaymentByCustomer(that.data.paymentId, app.globalData.sessionKey).then(function (order){
        that.renderData(order)
      }).catch(function (err) {
        console.warn('[payment_entry] refresh order failed after direct', err)
        // 拉单失败不卡死用户：identity 已是 direct，wxml 会显示「敬请支付」让用户手动点重试
      })
      return
    }
    console.log('[payment_entry] identity status !== direct')
    that.setData({ identity: result })
  },

  /**
   * Lifecycle function--Called when page hide
   */
  onHide() {

  },

  /**
   * Lifecycle function--Called when page unload
   */
  onUnload() {

  },

  /**
   * Page event handler function--Called when user drop down
   */
  onPullDownRefresh() {

  },

  /**
   * Called when page reach bottom
   */
  onReachBottom() {

  },

  /**
   * Called when user click on the top right corner to share
   */
  onShareAppMessage() {

  },
  renderData(order){
    var that = this
    // 选「当前扫码这笔 paymentId」对应的 payment；一张订单可有多笔 OrderPayment
    //（如原租赁已付 + 追加待付），支付 UI / 金额都以这一笔为准，不用订单聚合 orderStatus/paying_amount。
    var payment = null
    for (var i = 0; order.payments && i < order.payments.length; i++){
      if (order.payments[i].id == that.data.paymentId){
        payment = order.payments[i]
        break
      }
    }
    if (!payment){
      // 兜底：未匹配到当前 paymentId 时退回「待支付的微信 payment」(兼容旧入口)
      for (var j = 0; order.payments && j < order.payments.length; j++){
        if (order.payments[j].valid == 1 && order.payments[j].pay_method == '微信支付' && order.payments[j].status == '待支付'){
          payment = order.payments[j]
        }
      }
    }
    // 支付 UI 判定用「当前这笔」的状态（不是订单聚合 orderStatus）
    order.payStatus = payment ? payment.status : ((order.orderStatus == '支付成功') ? '支付成功' : '待支付')
    // 需付 / 总计金额以当前这笔 payment.amount 为准（追加场景订单聚合 paying_amount 可能为 0）
    var payAmount = (payment && payment.amount != null) ? payment.amount : (order.paying_amount || 0)
    order.paying_amountStr = util.showAmount(payAmount)
    order.total_amountStr = util.showAmount(payAmount)
    order.dueStr = util.showAmount(order.paying_amount || 0)
    if (order.type === '餐饮') {
      order.restaurantGrossStr = util.showAmount(order.total_amount || 0)
      order.restaurantDiscountStr = util.showAmount(order.restaurantManualDiscountAmount == null ? (order.discountAmount || 0) : order.restaurantManualDiscountAmount)
      order.restaurantEntertainStr = util.showAmount(order.restaurantEntertainAmount || 0)
      order.restaurantLines = (order.restaurantLines || []).map(line => Object.assign({}, line, { amountStr: util.showAmount(line.amount || 0), discountStr: util.showAmount(line.discount_amount || 0) }))
    }
    order.paidAmountStr = util.showAmount(order.paidAmount)
    order.dataStr = util.formatDate(new Date(order.biz_date))
    order.timeStr = util.formatTimeStr(new Date(order.biz_date))
    if (order.type == '租赁' && order.rentals && order.rentals.length){
      for (var r = 0; r < order.rentals.length; r++){
        var rental = order.rentals[r]
        if (!rental.rentItems){
          rental.rentItems = []
        }
        var firstItemName = rental.rentItems[0] ? rental.rentItems[0].name : ''
        rental.displayName = rental.name || firstItemName || '租赁'
        rental.guarantyStr = util.showAmount(rental.guaranty || 0)
        // 日租金优先使用开单时配置的 pricePresets（付款前 rental_detail 尚未生成，totalRentalAmount=0）
        var presetTotal = 0
        for (var p = 0; rental.pricePresets && p < rental.pricePresets.length; p++){
          presetTotal += (rental.pricePresets[p].price || 0) - (rental.pricePresets[p].discount || 0)
        }
        rental.totalRentalAmountStr = util.showAmount(presetTotal > 0 ? presetTotal : (rental.totalRentalAmount || 0))
        // 租赁物默认展开：顾客付款前要能直接看到每件租赁物（点标题行可收起）
        rental.expanded = true
        for (var k = 0; k < rental.rentItems.length; k++){
          var item = rental.rentItems[k]
          item.categoryName = (item.category && item.category.name) || item.class_name || '-'
        }
      }
    }
    // 养护订单：每件装备一段（装备 / 项目 / 所用券卡 / 金额），文案口径对齐开单页 _svcChips
    if (order.type == '养护' && order.cares && order.cares.length){
      for (var ci = 0; ci < order.cares.length; ci++){
        var care = order.cares[ci]
        var parts = []
        if (care.equipment) parts.push(care.equipment)
        if (care.brand) parts.push(String(care.brand).split('/')[0])
        if (care.scale) parts.push(care.scale + 'cm')
        care.displayName = parts.join(' · ') || '养护装备'
        var svcs = []
        if (care.summer == 'now') svcs.push('非雪季·寄存')
        else if (care.summer == 'later') svcs.push('非雪季·先双项')
        else {
          if (care.maintain_board == 1) svcs.push(care.need_edge == 1 ? '修刃+养板' : '养板')
          else if (care.need_edge == 1 && care.need_wax == 1) svcs.push('双项(修刃+热蜡)')
          else if (care.need_edge == 1) svcs.push('修刃')
          else if (care.need_wax == 1) svcs.push('热蜡')
          if (care.free_wax == 1) svcs.push('机打蜡')
          if (care.need_unwax == 1 && care.need_wax != 1 && care.maintain_board != 1) svcs.push('刮蜡')
          if (care.seal_board == 1) svcs.push('封板')
          if (care.urgent == 1) svcs.push('立等')
        }
        if (care.repair_memo) svcs.push('维修(' + care.repair_memo + ')')
        if (care.warranty) svcs.push('质保')
        if (care.entertain) svcs.push('招待')
        care.svcStr = svcs.join('、') || '-'
        // 所用优惠：券显示 code、卡显示卡名（card_name 随 care 持久化）
        if (care.ticket_code) care.couponStr = '优惠券 (' + care.ticket_code + ')'
        else if (care.use_card) care.couponStr = care.card_name || '会员卡'
        else care.couponStr = ''
        var amt = (care.common_charge || 0) + (care.repair_charge || 0)
          - (care.discount || 0) - (care.ticket_discount || 0)
        care.amountStr = util.showAmount(amt)
      }
    }
    var amountEditable = payAmountRules.editable(order, payment, '微信支付')
    var patch = {order, payment, amountEditable}
    // 顾客改过的金额保留；没改过就跟着最新的待收金额走
    if (amountEditable && !that._amountEdited) patch.payAmount = String(order.paying_amount)
    that.setData(patch)
  },
  amountInput(e){
    this._amountEdited = true
    this.setData({ payAmount: e.detail.value })
  },
  // 下单没成功（例如待收金额变了）：重新拉订单，金额框跟着更新
  _reloadOrder(){
    var that = this
    data.getOrderFromPaymentByCustomer(that.data.paymentId, app.globalData.sessionKey)
      .then(function (order){ that.renderData(order) }).catch(function (){})
  },
  toggleRental(e){
    var idx = e.currentTarget.dataset.index
    var key = 'order.rentals[' + idx + '].expanded'
    this.setData({ [key]: !this.data.order.rentals[idx].expanded })
  },
  // 「敬请支付」入口:status=direct 时显示,直接调起微信支付。
  // 手机号授权环节在 pay-identity-confirm 的「确认并继续」按钮(getPhoneNumber)里已处理过,
  // 走到这里时身份决策已落定,scanner 已与 order 归属一致,无需再弹任何授权 UI。
  pay(){
    var that = this
    var identity = that.data.identity
    console.log('[payment_entry] pay() entry', { identityStatus: identity && identity.status, hasPayment: !!that.data.payment })
    if (!identity || identity.status !== 'direct') {
      console.warn('[payment_entry] pay() bailed: identity not direct', identity)
      wx.showToast({ title: '请先完成支付身份确认', icon: 'none' })
      return
    }
    var payment = that.data.payment
    // payment 拿到了 → 校验 method/status;没拿到(fallback 路径,order 加载失败) → 跳过校验,直接交给后端 paymentId
    if (payment) {
      if (payment.pay_method != '微信支付' || payment.status != '待支付'){
        console.warn('[payment_entry] pay() bailed: payment not eligible', payment.pay_method, payment.status)
        wx.showToast({ title: '不可支付', icon: 'error' })
        return
      }
    }
    if (that.data.amountEditable && !payAmountRules.valid(that.data.payAmount)) {
      wx.showToast({ title: '请填写正确的付款金额', icon: 'none' })
      return
    }
    console.log('[payment_entry] pay() → _doWepay()')
    that._doWepay()
  },

  // 实际调起微信支付的逻辑(单一入口:pay() 唯一调用方)。
  _doWepay(){
    var that = this
    var payment = that.data.payment
    // fallback 路径(order 加载失败) payment 为 null,直接用 data.paymentId 兜底
    var pid = (payment && payment.id) || that.data.paymentId
    if (!pid) {
      wx.showToast({ title: '支付参数缺失', icon: 'none' })
      return
    }
    that.setData({paying: true})
    var payUrl = app.globalData.requestPrefix + 'Order/WechatPayByOrderPayment/' + pid + '?sessionKey=' + app.globalData.sessionKey
    var amount = that.data.amountEditable ? payAmountRules.toSend(that.data.payAmount, that.data.order, payment) : null
    if (amount != null) payUrl += '&amount=' + amount
    console.log('[payment_entry] _doWepay → WechatPayByOrderPayment', payUrl)
    util.performWebRequest(payUrl, null).then(function (payParams){
      console.log('[payment_entry] WechatPayByOrderPayment OK', { hasPrepay: !!(payParams && payParams.prepay_id), payParams })
      if (!payParams || !payParams.prepay_id) {
        console.warn('[payment_entry] no prepay_id, abort wx.requestPayment')
        wx.showToast({ title: '支付参数为空,请重试', icon: 'none' })
        that.setData({paying: false})
        return
      }
      // 后端没按填的金额下单时不能付，免得扣错钱
      if (amount != null && Number(payParams.amount) !== amount) {
        wx.showToast({ title: '付款金额未更新，请重试', icon: 'none' })
        that.setData({paying: false})
        return
      }
      wx.requestPayment({
        nonceStr: payParams.nonce,
        package: 'prepay_id=' + payParams.prepay_id,
        paySign: payParams.sign,
        timeStamp: payParams.timestamp,
        signType: 'MD5',
        success: (res) => {
          wx.showToast({ title: '支付成功', icon: 'success' })
          data.getOrderFromPaymentByCustomer(that.data.paymentId, app.globalData.sessionKey).then(function (order){
            that.renderData(order)
            that.setData({paying: false})
            that._maybePromptSubscribe(order || that.data.order)
          }).catch(function () {
            that.setData({paying: false})
            that._maybePromptSubscribe(that.data.order)
          })
        },
        fail: (res) => {
          console.log('payment fail', res)
          that.setData({paying: false})
        }
      })
    }).catch(function () {
      that.setData({paying: false})
      if (that.data.amountEditable) that._reloadOrder()
    })
  },

  _maybePromptSubscribe(order){
    if (this._subscribePrompted) return
    if (!foodVoucherSubscribe.shouldPromptSubscribeAfterPayment(order)) return
    this._subscribePrompted = true
    this.setData({ subscribeModal: { show: true, blocked: false, accepted: false } })
  },

  onAcceptSubscribe(){
    var that = this
    foodVoucherSubscribe.requestFoodVoucherSubscribe(function (res){
      if (res && res.accepted){
        that.setData({ 'subscribeModal.show': false, 'subscribeModal.blocked': false, 'subscribeModal.accepted': true })
        wx.showToast({ title: '已开启提醒', icon: 'success' })
        return
      }
      if (res && res.blocked){
        that.setData({ 'subscribeModal.blocked': true })
        return
      }
      that.setData({ 'subscribeModal.show': false })
    })
  },

  onOpenSubscribeSetting(){
    var that = this
    foodVoucherSubscribe.openFoodVoucherSubscribeSetting(function (stillBlocked){
      if (!stillBlocked){
        that.setData({ 'subscribeModal.show': false, 'subscribeModal.blocked': false })
        wx.showToast({ title: '已开启提醒', icon: 'success' })
      } else {
        that.setData({ 'subscribeModal.blocked': true })
      }
    })
  },

  onCloseSubscribeModal(){
    this.setData({ 'subscribeModal.show': false })
  },

  onNoop(){},

})
