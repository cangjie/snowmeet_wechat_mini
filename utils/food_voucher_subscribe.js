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

function normalizeGrantedCoupons(list, fallbackFoodVoucher) {
  const raw = Array.isArray(list) ? list.slice() : []
  if (raw.length === 0 && fallbackFoodVoucher && fallbackFoodVoucher.granted && fallbackFoodVoucher.code) {
    raw.push({
      templateId: 24,
      code: fallbackFoodVoucher.code,
      name: fallbackFoodVoucher.name || '多呆一会儿吧餐券',
      bizType: '餐饮',
      hint: '可在多呆一会儿吧消费核销',
      expireDate: fallbackFoodVoucher.expireDate
    })
  }
  const seen = Object.create(null)
  const items = []
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]
    const code = c && c.code ? String(c.code).trim() : ''
    if (!code || seen[code]) continue
    seen[code] = true
    const templateId = Number(c.templateId || c.template_id || 0)
    const bizType = c.bizType ? String(c.bizType).trim() : (c.biz_type ? String(c.biz_type).trim() : '')
    const isFoodVoucher = templateId === 24 || bizType === '餐饮'
    let hint = c.hint ? String(c.hint).trim() : ''
    if (!hint) {
      if (isFoodVoucher) hint = '可在多呆一会儿吧消费核销'
      else if (templateId === 20) hint = '下雪季开板刮蜡使用'
      else if (templateId === 16) hint = '下次养护抵扣或转赠好友'
      else hint = '在「我的 → 优惠券」中查看使用'
    }
    items.push({
      templateId,
      code,
      name: (c.name && String(c.name).trim()) || (isFoodVoucher ? '多呆一会儿吧餐券' : '优惠券'),
      bizType,
      hint,
      expireDateStr: formatFoodVoucherExpiry(c.expireDate || c.expire_date),
      isFoodVoucher
    })
  }
  items.sort(function (a, b) {
    if (a.isFoodVoucher !== b.isFoodVoucher) return a.isFoodVoucher ? -1 : 1
    return 0
  })
  return items
}

function diffNewCoupons(prevCoupons, nextCoupons) {
  const prevCodes = Object.create(null)
  ;(prevCoupons || []).forEach(function (c) {
    const code = c && c.code ? String(c.code).trim() : ''
    if (code) prevCodes[code] = true
  })
  return (nextCoupons || []).filter(function (c) {
    const code = c && c.code ? String(c.code).trim() : ''
    return code && !prevCodes[code]
  })
}

// 会员券接口已按 canUse=true 过滤，仍在此排除转赠中及异常状态，避免误报。
function selectExistingFoodVouchers(tickets, orderId, previousCoupons, now) {
  const current = now || new Date()
  const today = [current.getFullYear(), String(current.getMonth() + 1).padStart(2, '0'), String(current.getDate()).padStart(2, '0')].join('-')
  const previousCodes = new Set((previousCoupons || []).map(c => String(c.code || '').trim()))
  const selected = (Array.isArray(tickets) ? tickets : []).filter(function (t) {
    if (!t || Number(t.template_id) !== 24 || Number(t.valid) !== 1 || Number(t.used) !== 0 || Number(t.is_active) !== 1 || Number(t.shared) === 1) return false
    const code = String(t.code || '').trim()
    if (!code) return false
    const start = t.start_date ? String(t.start_date).slice(0, 10) : ''
    const end = t.expire_date ? String(t.expire_date).slice(0, 10) : ''
    if ((start && (!/^\d{4}-\d{2}-\d{2}$/.test(start) || start > today)) ||
        (end && (!/^\d{4}-\d{2}-\d{2}$/.test(end) || end < today))) return false
    // 本单刚生成、操作前不存在的券交给新赠券流程，避免异步退款重复提示。
    return !(orderId && Number(t.order_id) === Number(orderId) && !previousCodes.has(code))
  })
  return normalizeGrantedCoupons(selected.map(function (t) {
    return { templateId: 24, code: t.code, name: t.name, bizType: '餐饮', expireDate: t.expire_date,
      hint: '顾客已有可用餐券，请提醒到多呆一会儿吧使用' }
  })).map(function (t) { return Object.assign({}, t, { isExistingFoodVoucher: true }) })
}

function getExistingFoodVouchers(data, order, previousCoupons, sessionKey) {
  const memberId = Number(order && order.member_id)
  if (!memberId || !data || typeof data.getMemberTicketsPromise !== 'function') return Promise.resolve([])
  return data.getMemberTicketsPromise(memberId, null, true, sessionKey).then(function (tickets) {
    return selectExistingFoodVouchers(tickets, order.id, previousCoupons)
  })
}

function summarizeGrantedCoupons(coupons) {
  if (!coupons || !coupons.length) return ''
  return coupons.map(function (c) { return c.name }).join('、')
}

module.exports = {
  FOOD_VOUCHER_SUBSCRIBE_TEMPLATE_ID,
  shouldPromptSubscribeAfterPayment,
  isSubscribePermanentlyBlocked,
  requestFoodVoucherSubscribe,
  openFoodVoucherSubscribeSetting,
  formatFoodVoucherStaffModal,
  formatFoodVoucherExpiry,
  normalizeGrantedCoupons,
  diffNewCoupons,
  selectExistingFoodVouchers,
  getExistingFoodVouchers,
  summarizeGrantedCoupons
}
