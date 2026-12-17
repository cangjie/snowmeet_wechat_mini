// pages/order/recept_checkin.js
// 店铺接待扫码落地页（顾客侧）：顾客用微信扫店员手机上的接待码，直接进入本页（不经公众号）。
//   报到 → 没有手机号的先一键授权验证 → 「请耐心等待店员开单」
//   头像昵称（2026-11-15 用户定的顾客侧流程）：扫码后没授权手机号的先提示授权手机号；无论授权还是跳过，
//   等约 3 秒，再提示授权昵称、最后授权头像（同一个弹层：昵称在上、头像在下，都可以跳过）。
//   手机号早就绑过的会员没有第一步，扫码报到成功后同样等 3 秒再问。付款阶段不问；离开页面就不再问。
//   → 店员开单后在结算页选微信支付：轮询到待支付的微信支付单，redirectTo 付款页，由顾客手动点击「敬请支付」；
//     选支付宝：提示顾客用支付宝扫店员手机上的码（支付宝付款流程不变）。
//     招待、质保、0 元、线下收款等不用顾客在手机上付款的单：后端在 view.order 里带回单子内容，本页显示「开单成功」。
// 扫码打开依赖小程序后台「扫普通链接二维码打开小程序」规则：
//   https://mini.snowmeet.top/mapp/recept_checkin → pages/order/recept_checkin
// 后端：QrCode/ScanReceptCheckin、VerifyReceptCheckinPhone、GetReceptCheckinByCustomer
const app = getApp()
const data = require('../../utils/data.js')
const profileAuth = require('../../utils/profile_auth.js')
const util = require('../../utils/util.js')
const careOrderRows = require('../../utils/care_order_rows.js')
const carePickDate = require('../../utils/care_pick_date.js')

const POLL_INTERVAL = 2000
// 手机号这一步（授权或跳过）做完之后，等多久再问昵称头像
const PROFILE_PROMPT_DELAY_MS = 3000

// 装备名称、服务项目的叫法和店员的养护订单列表一致
function describeCare(care) {
  // 列表里双板 / 单板靠图标区分，这里没有图标，要把类型写出来；没填品牌长度时标题本身就是类型，不重复
  var kind = careOrderRows.equipmentKind(care)
  var name = careOrderRows.equipmentTitle(care)
  return {
    id: care.id,
    title: kind && name !== kind ? kind + ' · ' + name : name,
    tag: care.warranty ? '质保' : (care.entertain ? '招待' : ''),
    services: careOrderRows.serviceChips(care).map(function (c) { return c.text }).join('、'),
    extras: careOrderRows.equipmentExtras(care).map(function (e) { return e.label }).join('、'),
    pickDate: carePickDate.formatPickDateLabel(care.member_pick_date),
    taskCode: care.task_flow_code || ''
  }
}

function describeOrder(order) {
  var items = order.type === '养护'
    ? (order.cares || []).map(describeCare)
    : (order.itemNames || []).map(function (name, i) { return { id: i, title: name } })
  var payText = '订单金额 ' + util.showAmount(order.totalAmount)
  if (order.payOption === '招待') payText = '招待订单，无需付款'
  else if (!(order.totalAmount > 0)) payText = '无需付款'
  return {
    code: order.code,
    shop: order.shop,
    time: String(order.bizDate || '').replace('T', ' ').slice(0, 16),
    payText: payText,
    items: items
  }
}

Page({
  // 实例上的间隔，测试里改小
  profilePromptDelay: PROFILE_PROMPT_DELAY_MS,

  data: {
    code: '',
    state: 'loading',   // loading | need_phone | waiting | alipay | done | expired | error
    order: null,        // state == 'done' 时显示的订单内容
    message: '',
    maskedCell: '',
    busy: false,
    login_error: false
  },

  onLoad(options) {
    var code = options.code || ''
    // 普通链接二维码直达：q 里是 https://mini.snowmeet.top/mapp/recept_checkin?code=...，与 payment_entry 同口径
    if (!code && options.q != undefined) {
      var url = decodeURIComponent(options.q)
      var urlArr = url.split('?')
      var queryStr = urlArr[urlArr.length - 1]
      code = queryStr.replace('code=', '')
    }
    this._pollTimer = null
    this._leaving = false
    this._checkinGeneration = 0
    // Reuse the registered ordinary-link QR route; the token selects the independent restaurant flow.
    if (code.indexOf('rs_') === 0) {
      this._leaving = true
      wx.redirectTo({ url: '/pages/restaurant/self_pay_customer/index?code=' + encodeURIComponent(code) })
      return
    }
    if (code.indexOf('oa_') === 0) {
      this._leaving = true
      wx.redirectTo({ url: '/pages/restaurant/on_account_confirm/index?code=' + encodeURIComponent(code) })
      return
    }
    this.setData({ code: code })
  },

  // 每次回到前台都重新报到：对本人是幂等的，顺便拿到最新阶段
  onShow() {
    if (this._leaving) return
    this.checkin()
  },

  onHide() {
    this._checkinGeneration++
    this._checkinBusy = false
    this._stopPolling()
    this._stopProfileTimer()
  },

  onUnload() {
    this._checkinGeneration++
    this._checkinBusy = false
    this._stopPolling()
    this._stopProfileTimer()
  },

  // 等 profilePromptDelay 之后请顾客完善昵称头像（可跳过）。只留一个计时，离开页面就不再问。
  // 页面状态和轮询不受弹层影响；弹层组件记着已保存 / 已跳过 / 已有完整资料，同一次运行里不会反复弹。
  _scheduleProfilePrompt() {
    var that = this
    if (that._profileTimer || that._leaving) return
    that._profileTimer = setTimeout(function () {
      that._profileTimer = null
      if (that._leaving) return
      profileAuth.ensureOn(that)
    }, that.profilePromptDelay)
    if (that._profileTimer && typeof that._profileTimer.unref === 'function') that._profileTimer.unref()
  },

  _stopProfileTimer() {
    if (this._profileTimer) {
      clearTimeout(this._profileTimer)
      this._profileTimer = null
    }
  },

  showLoginError() {
    this._stopPolling()
    this._stopProfileTimer()
    this.setData({
      state: 'error',
      login_error: true,
      message: '微信登录未完成，请检查网络后点击“重新登录”；如仍失败，请退出小程序后重新扫描店员二维码。'
    })
  },

  hasSession() {
    return typeof app.globalData.sessionKey === 'string' && !!app.globalData.sessionKey.trim()
  },

  async checkin(retryLogin) {
    var that = this
    if (that._checkinBusy) return
    if (!that.data.code) {
      that.setData({ state: 'error', login_error: false, message: '二维码参数缺失，请重新扫描店员手机上的二维码' })
      return
    }
    that._stopPolling()
    that._checkinBusy = true
    var generation = that._checkinGeneration = (that._checkinGeneration || 0) + 1
    that.setData({ state: 'loading', message: '', login_error: false })
    try {
      var loginOnce = async function (fresh) {
        try {
          return await (fresh ? app.retryLogin() : app.loginPromiseNew)
        } catch (err) {
          console.warn('[recept_checkin] login failed', err)
          return null
        }
      }
      var result = await loginOnce(retryLogin === true)
      if (generation !== that._checkinGeneration) return
      if ((!result || result.authenticated !== true || !that.hasSession()) && retryLogin !== true) {
        result = await loginOnce(true)
      }
      if (generation !== that._checkinGeneration) return
      if (!result || result.authenticated !== true || !that.hasSession()) {
        that.showLoginError()
        return
      }
      var view = await data.scanReceptCheckinPromise(that.data.code, app.globalData.sessionKey)
      if (generation !== that._checkinGeneration) return
      that.applyView(view)
      // 手机号早就绑过的会员没有「授权手机号」这一步：报到成功、进入「等待店员开单」后，等 3 秒再问昵称头像。
      // 没绑手机号的（need_phone）先授权手机号，那一步做完再计时；付款阶段（wepay / alipay）不问。
      if (view && view.stage === 'waiting' && !view.order) that._scheduleProfilePrompt()
    } catch (msg) {
      if (generation !== that._checkinGeneration) return
      if (msg === '登录信息失效，请重新扫码') {
        that.showLoginError()
        return
      }
      var errMsg = (typeof msg === 'string' && msg) ? msg : '报到失败，请重新扫码'
      that.setData({ state: 'error', message: errMsg })
    } finally {
      if (generation === that._checkinGeneration) that._checkinBusy = false
    }
  },

  applyView(view) {
    if (!view || this._leaving) return
    var patch = { maskedCell: view.maskedCell || '', message: '' }
    if (view.stage === 'wepay') {
      this.gotoPay(view.paymentId)
      return
    }
    if (view.order && (view.stage === 'waiting' || view.stage === 'expired')) {
      // 等待期内继续查：店员之后又发起收款（同一次接待再开一单）时照样跳付款页；过期后停止
      if (view.stage === 'waiting') this._startPolling()
      else this._stopPolling()
      patch.state = 'done'
      patch.order = describeOrder(view.order)
      this.setData(patch)
      return
    }
    if (view.stage === 'waiting' || view.stage === 'alipay') {
      // 选了支付宝也继续查：店员可能又改回微信支付
      this._startPolling()
    } else {
      this._stopPolling()
    }
    if (view.stage === 'need_phone' || view.stage === 'waiting' || view.stage === 'alipay' || view.stage === 'expired') {
      patch.state = view.stage
    } else {
      patch.state = 'error'
      patch.message = '状态异常，请联系店员'
    }
    this.setData(patch)
  },

  gotoPay(paymentId) {
    var that = this
    if (that._leaving || !paymentId) return
    that._leaving = true
    that._stopPolling()
    that._stopProfileTimer()
    wx.redirectTo({
      url: '/pages/order/payment_entry?paymentId=' + paymentId,
      fail: function () {
        that._leaving = false
        that._startPolling()
      }
    })
  },

  _startPolling() {
    if (this._pollTimer) return
    this._pollTimer = setInterval(() => this.poll(), POLL_INTERVAL)
  },

  _stopPolling() {
    if (this._pollTimer) {
      clearInterval(this._pollTimer)
      this._pollTimer = null
    }
  },

  poll() {
    var that = this
    if (that._leaving) return
    if (!that.hasSession()) {
      that.showLoginError()
      return
    }
    data.getReceptCheckinByCustomerPromise(that.data.code, app.globalData.sessionKey).then(function (res) {
      // 网络抖动：等下一轮再查
      if (!res) return
      if (res.code !== 0) {
        that._stopPolling()
        if (res.message === '登录信息失效，请重新扫码') {
          that.showLoginError()
          return
        }
        that.setData({ state: 'error', message: res.message || '查询失败，请重新扫码' })
        return
      }
      that.applyView(res.data)
    })
  },

  onGetPhoneNumber(e) {
    var that = this
    if (that.data.busy) return
    if (!that.hasSession()) {
      that.showLoginError()
      return
    }
    if (!e || !e.detail || e.detail.errMsg !== 'getPhoneNumber:ok') {
      wx.showToast({ title: '验证手机号后，店员才能为您开单', icon: 'none' })
      // 跳过 / 拒绝授权也一样：等 3 秒再问昵称头像（页面还停在授权手机号，之后仍可以授权）
      that._scheduleProfilePrompt()
      return
    }
    that.setData({ busy: true })
    wx.showLoading({ title: '验证中...', mask: true })
    data.verifyReceptCheckinPhonePromise(that.data.code, e.detail.encryptedData, e.detail.iv, app.globalData.sessionKey)
      .then(function (view) {
        wx.hideLoading()
        that.setData({ busy: false })
        // 手机号验证成功：先继续等店员开单，等 3 秒再问昵称头像（不是授权完立刻弹）
        that.applyView(view)
        that._scheduleProfilePrompt()
      }).catch(function (err) {
        // performWebRequest 已 toast 错误信息
        wx.hideLoading()
        that.setData({ busy: false })
        if (err === '登录信息失效，请重新扫码') that.showLoginError()
      })
  },

  onRetryTap() {
    return this.checkin(this.data.login_error)
  }
})
