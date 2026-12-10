// utils/food_voucher_subscribe.js
// 多呆一会儿吧餐券（模板 24）小程序订阅消息与店员提醒公共纯规则
// 订阅模板 38451「优惠券领取成功提醒」（thing1 / time2 / thing3），与后端 FoodVoucherReminderRules.SubscribeTemplateId 一致
const FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID = 'TsWgivHWG5TT8OVI5hN7n56yCWJ5K8THFBtmmACfek4'

function shouldPromptSubscribeAfterPayment(order) {
  return !!(order && (order.type === '养护' || order.type === '租赁'))
}

function isSubscribePermanentlyBlocked(subscriptionsSetting, tmplId) {
  const id = tmplId || FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID
  if (!subscriptionsSetting) {
    return false
  }
  if (subscriptionsSetting.mainSwitch === false) {
    return true
  }
  const items = subscriptionsSetting.itemSettings
  return !!items && items[id] === 'reject'
}

function _checkSubscribeBlocked(done) {
  if (!wx.getSetting) {
    done(false)
    return
  }
  wx.getSetting({
    withSubscriptions: true,
    success: function (res) {
      done(isSubscribePermanentlyBlocked(res && res.subscriptionsSetting, FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID))
    },
    fail: function () {
      done(false)
    }
  })
}

// 必须在用户点击手势的回调里同步调用 wx.requestSubscribeMessage（微信硬约束）
function requestFoodVoucherSubscribe(done) {
  const finish = typeof done === 'function' ? done : function () {}
  if (!wx.requestSubscribeMessage) {
    finish({ accepted: false, blocked: false })
    return
  }
  wx.requestSubscribeMessage({
    tmplIds: [FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID],
    success: function (res) {
      if (res && res[FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID] === 'accept') {
        finish({ accepted: true, blocked: false })
        return
      }
      _checkSubscribeBlocked(function (blocked) {
        finish({ accepted: false, blocked: blocked })
      })
    },
    fail: function () {
      _checkSubscribeBlocked(function (blocked) {
        finish({ accepted: false, blocked: blocked })
      })
    }
  })
}

function openFoodVoucherSubscribeSetting(done) {
  const finish = typeof done === 'function' ? done : function () {}
  if (!wx.openSetting) {
    finish(true)
    return
  }
  wx.openSetting({
    withSubscriptions: true,
    success: function (res) {
      finish(isSubscribePermanentlyBlocked(res && res.subscriptionsSetting, FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID))
    },
    fail: function () {
      finish(true)
    }
  })
}

function formatFoodVoucherStaffModal(voucher) {
  const name = (voucher && voucher.name ? String(voucher.name).trim() : '') || '多呆一会儿吧餐券'
  const code = (voucher && voucher.code ? String(voucher.code).trim() : '') || ''
  return {
    title: '已发放餐券，请告知顾客',
    content: '本单已向顾客发放「' + name + '」（券码 ' + code + '），请口头告知顾客可在小程序「我的 → 优惠券」中查看使用。'
  }
}

function formatFoodVoucherExpiry(expireDate) {
  if (!expireDate) return ''
  const s = String(expireDate).trim()
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/)
  return m ? m[1] : ''
}

module.exports = {
  FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID,
  shouldPromptSubscribeAfterPayment,
  isSubscribePermanentlyBlocked,
  requestFoodVoucherSubscribe,
  openFoodVoucherSubscribeSetting,
  formatFoodVoucherStaffModal,
  formatFoodVoucherExpiry
}
