const util = require('./util.js')
const adminAssistant = require('./adminAssistant.js')
const brandMatch = require('./brand_match.js')
const app = getApp()
//获取租赁套餐列表
const getPackageListPromise = function (shop, fallbackExperience) {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetRentPackageList' + (shop ? ('?shop=' + encodeURIComponent(shop)) : '')
  if (fallbackExperience) getUrl += (shop ? '&' : '?') + 'fallbackExperience=true'
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (packages) {
      resolve(packages)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getPackageListByShopPromise = function (key){
  var getUrl = app.globalData.requestPrefix + 'Rent/GetShopRentPackages' + ((key != null)? '?key=' + key : '')
  return util.performWebRequest(getUrl)
}
//获取租赁套餐
const getPackagePromise = function (packageId) {
  var getPackageUrl = app.globalData.requestPrefix + 'Rent/GetRentPackage/' + packageId.toString()
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getPackageUrl, null).then(function (result) {
      resolve(result)
    }).catch(function (exp) {
      reject(exp)
    })
  })
  //查询租赁物

}
//模糊查询租赁物
const searchBarCodeFuzzyPromise = function (key, categoryId, topCategory) {
  var searchUrl = app.globalData.requestPrefix + 'Rent/GetRentProductFuzzy?key=' + encodeURIComponent(key)
  if (categoryId != null) {
    searchUrl += '&categoryId=' + categoryId.toString()
  }
  if (topCategory) {
    searchUrl += '&topCategory=true'
  }
  return new Promise(function (resolve, reject) {
    util.performWebRequest(searchUrl, null).then(function (products) {
      resolve(products)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getAllRentCategoriesPromise = function () {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetAllCategories'
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (categories) {
      resolve(categories)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getTopCategoriesPromise = function () {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetTopRentCategories'
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (categories) {
      resolve(categories)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getSubCategoriesPromise = function (fatherId) {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetSubRentCategories/' + fatherId.toString()
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (categories) {
      resolve(categories)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentCategoryPromise = function (categoryId) {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetRentCategory/' + categoryId.toString()
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (categories) {
      resolve(categories)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const verifyMemberCellPromise = function (sessionKey, enc, iv) {
  var veriUrl = app.globalData.requestPrefix + 'Member/VerifyCell?sessionKey=' + sessionKey + '&encData=' + encodeURIComponent(enc) + '&iv=' + encodeURIComponent(iv)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(veriUrl, null).then(function (result) {
      resolve(result)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getMemberPromise = function (memberId, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Member/GetMember/' + memberId.toString() + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (member) {
      resolve(member)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getMemberByNumPromise = function (cell, sessionKey, sessionType) {
  sessionKey = sessionKey || app.globalData.sessionKey || ''
  sessionType = sessionType || 'wechat_mini_openid'
  var getUrl = app.globalData.requestPrefix + 'Member/GetMemberByNum/' + encodeURIComponent(cell)
    + '?sessionKey=' + encodeURIComponent(sessionKey)
    + '&sessionType=' + encodeURIComponent(sessionType)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (member) {
      resolve(member)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 静默版按手机号查会员：匹配上 resolve(member)，查不到 / 无权限 / 网络错都 resolve(null) 且不弹 toast。
// 用于开单入口边输入手机号边匹配会员的场景——非会员是常态，不应每个号码都弹「会员不存在」打扰店员。
const getMemberByNumSilentPromise = function (cell, sessionKey, sessionType) {
  sessionKey = sessionKey || app.globalData.sessionKey || ''
  sessionType = sessionType || 'wechat_mini_openid'
  var getUrl = app.globalData.requestPrefix + 'Member/GetMemberByNum/' + encodeURIComponent(cell)
    + '?sessionKey=' + encodeURIComponent(sessionKey)
    + '&sessionType=' + encodeURIComponent(sessionType)
  return new Promise(function (resolve) {
    wx.request({
      url: getUrl,
      method: 'GET',
      success: function (res) {
        if (res && res.statusCode === 200 && res.data && res.data.code === 0) {
          resolve(res.data.data)
        } else {
          resolve(null)
        }
      },
      fail: function () {
        resolve(null)
      }
    })
  })
}
// 支付二维码实时状态：供收银端轮询。命中 resolve({ stage, status, paid })，失败 resolve(null) 且不弹 toast（高频轮询不打扰）。
// stage：waiting(等待扫码) / scanned(顾客已扫码) / paying(顾客支付中) / paid(已支付) / cancelled(已取消)
const getPaymentLiveStatusPromise = function (paymentId, sessionKey, sessionType) {
  sessionKey = sessionKey || app.globalData.sessionKey || ''
  sessionType = sessionType || 'wechat_mini_openid'
  var getUrl = app.globalData.requestPrefix + 'Order/GetPaymentLiveStatus/' + encodeURIComponent(paymentId)
    + '?sessionKey=' + encodeURIComponent(sessionKey)
    + '&sessionType=' + encodeURIComponent(sessionType)
  return new Promise(function (resolve) {
    wx.request({
      url: getUrl,
      method: 'GET',
      success: function (res) {
        if (res && res.statusCode === 200 && res.data && res.data.code === 0) {
          resolve(res.data.data)
        } else {
          resolve(null)
        }
      },
      fail: function () {
        resolve(null)
      }
    })
  })
}
const getEnumListPromise = function (type) {
  var getUrl = app.globalData.requestPrefix
  switch (type) {
    case 'RentType':
      getUrl += 'Rent/GetRentType'
      break
    case 'GetDayType':
      getUrl += 'Rent/GetDayType'
      break
    case 'RentSceneType':
      getUrl += 'Rent/GetSceneType'
      break
    default:
      break
  }
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (list) {
      resolve(list)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentPriceListPromise = function (shopId, type, id, scene, fallbackExperience) {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetRentPriceList/' + shopId + '?type=' + encodeURIComponent(type) + '&id=' + id.toString() + '&scene=' + encodeURIComponent(scene)
  if (fallbackExperience) getUrl += '&fallbackExperience=true'
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (list) {
      resolve(list)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateRentPricePromise = function (priceList, shopId, sessionKey) {
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdateRentPrice/' + shopId.toString() + '?sessionKey=' + app.globalData.sessionKey
  return new Promise(function (resovle, reject) {
    util.performWebRequest(updateUrl, priceList).then(function (list) {
      resovle(list)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getShopByNamePromise = function (shopName) {
  var getUrl = app.globalData.requestPrefix + 'Shop/GetShopByName?shopName=' + encodeURIComponent(shopName)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (shop) {
      resolve(shop)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getMyTickets = function (used, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/GetMyTickets/' + used.toString() + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (tickets) {
      resolve(tickets)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getMyTicketsByStatePromise = function (state, sessionKey) {
  var url = app.globalData.requestPrefix + 'Ticket/GetMyTicketsByState?state=' + encodeURIComponent(state) + '&sessionKey=' + encodeURIComponent(sessionKey)
  return util.performWebRequest(url, null)
}
const getMySharedTicketsPromise = function (sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/GetMySharedTickets?sessionKey=' + encodeURIComponent(sessionKey)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (tickets) {
      resolve(tickets)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 「我的优惠券 - 已接受」：我通过别人分享（真转赠）收到的券，不论已使用、已过期（2026-11-19）。新接口，后端要先部署
const getMyAcceptedTicketsPromise = function (sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/GetMyAcceptedTickets?sessionKey=' + encodeURIComponent(sessionKey)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (tickets) {
      resolve(tickets)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getTicket = function (code) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/GetTicket/' + code
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (ticket) {
      resolve(ticket)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const setTicketToSharePromise = function (code, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/SetTicketToShare/' + code + '?sessionKey=' + encodeURIComponent(sessionKey)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (ticket) {
      resolve(ticket)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const acceptTicketPromise = function (code, memo, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/AcceptTicket/' + code + '?memo=' + encodeURIComponent(memo) + '&sessionKey=' + encodeURIComponent(sessionKey)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (ticket) {
      resolve(ticket)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const checkTransferFollowPromise = function (code, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/CheckTransferFollow?code=' + code + '&sessionKey=' + encodeURIComponent(sessionKey)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (followed) {
      resolve(followed)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const cancelShareTicketPromise = function (code, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/CancelShare/' + code + '?sessionKey=' + encodeURIComponent(sessionKey)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (ticket) {
      resolve(ticket)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateRentCategoryPromise = function (code, name, guaranty, scene, sessionKey) {
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdateCategory/' + code + '?name=' + encodeURIComponent(name) + '&guaranty=' + guaranty + '&scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, null).then(function (category) {
      resolve(category)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateRentPackagePromise = function (id, name, description, guaranty, sessionKey, shop) {
  var saveUrl = app.globalData.requestPrefix + 'Rent/UpdateRentPackageBaseInfo/'
    + id.toString() + '?name=' + encodeURIComponent(name)
    + '&description=' + encodeURIComponent(description)
    + '&deposit=' + encodeURIComponent(guaranty.toString())
    + '&sessionKey=' + encodeURIComponent(sessionKey)
    + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
    + '&shop=' + encodeURIComponent(shop)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(saveUrl, null).then(function (rentPackage) {
      resolve(rentPackage)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const modRentPackageCategory = function (packageId, categoryId, action, sessionKey) {
  var setUrl = app.globalData.requestPrefix + 'Rent/RentPackageCategory'
    + action + '/' + packageId.toString() + '?categoryId=' + categoryId.toString()
    + '&sessionKey=' + sessionKey + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return new Promise(function (resolve, reject) {
    util.performWebRequest(setUrl, null).then(function (category) {
      resolve(category)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentCategoryProductsPromise = function (categoryId) {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetRentProductByCategory/' + categoryId.toString()
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (products) {
      resolve(products)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const deleteRentPackagePromise = function (packageId, sessionKey) {
  var delUrl = app.globalData.requestPrefix + 'Rent/DeleteRentPackage/' + packageId.toString() + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(delUrl, null).then(function (rentPackage) {
      resolve(rentPackage)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentReceptingOrdersPromise = function (shop, sessionKey) {
  //var getUrl = app.globalData.requestPrefix + 'Rent/GetReceptingOrders?shop=' + encodeURIComponent(shop) + '&sessionKey=' + sessionKey
  var getUrl = app.globalData.requestPrefix + 'Rent/GetReceptingOrders?sessionKey=' + sessionKey + (shop == null ? '' : '&shop=' + encodeURIComponent(shop) )
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (orders) {
      resolve(orders)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentReceptingOrderPromise = function (id, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetReceptingOrder/' + id.toString() + '?sessionKey=' + sessionKey + '&benefitOptions=true'
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (order) {
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRetailOrderByMi7CodePromise = function (code, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Retail/GetOrdersByMi7Code/' + code + '?sessionKey=' + encodeURIComponent(sessionKey)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (orders) {
      resolve(orders)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getOrdersByStaffPromise = function (orderId, shop, memberId, staffId, type, startDate, endDate, payOption, isTest, isEntertain, isPackage, isOnCredit, haveDiscount, status, sessionKey, cell, haveWarranty, retailType, keyword, isSummerCare, rentCategoryId, rentItemName, useCard, rentStatus) {
  var qUrl = app.globalData.requestPrefix + 'Order/GetOrdersByStaff?sessionKey=' + sessionKey
  if (orderId != null) {
    qUrl += '&orderId=' + orderId
  }
  if (shop != null) {
    qUrl += '&shop=' + encodeURIComponent(shop)
  }
  if (memberId != null) {
    qUrl += '&memberId=' + memberId.toString()
  }
  if (staffId != null) {
    qUrl += '&staffId=' + staffId.toString()
  }
  if (type != null) {
    qUrl += '&type=' + encodeURIComponent(type)
  }
  if (startDate != null) {
    qUrl += '&startDate=' + encodeURIComponent(util.formatDate(new Date(startDate)))
  }
  if (endDate != null) {
    qUrl += '&endDate=' + encodeURIComponent(util.formatDate(new Date(endDate)))
  }
  if (payOption != null) {
    qUrl += '&payOption=' + payOption
  }
  if (isTest != null) {
    qUrl += '&isTest=' + isTest
  }
  if (isEntertain != null) {
    qUrl += '&isEntertain=' + isEntertain
  }
  if (isPackage != null) {
    qUrl += '&isPackage=' + isPackage
  }
  if (isOnCredit != null) {
    qUrl += '&isOnCredit=' + isOnCredit
  }
  if (haveDiscount != null) {
    qUrl += '&haveDiscount=' + haveDiscount
  }
  if (rentStatus != null) {
    qUrl += '&rentStatus=' + rentStatus
  }
  if (cell != null && cell != '') {
    qUrl += '&cell=' + cell
  }
  if (haveWarranty != null) {
    qUrl += '&haveWarranty=' + haveWarranty
  }
  if (retailType != null && retailType != undefined){
    qUrl += '&retailType=' + retailType
  }
  if (keyword != null && keyword != undefined){
    qUrl += '&keyword=' + keyword
  }
  if (isSummerCare != null && isSummerCare != undefined){
    qUrl += '&isSummerCare=' + isSummerCare
  }
  if (rentCategoryId != null){
    qUrl += '&rentCategoryId=' + rentCategoryId
  }
  if (rentItemName != null){
    qUrl += '&rentItemName=' + rentItemName
  }
  if (useCard != null){
    qUrl += '&useCard=' + useCard
  }
  return new Promise(function (resolve, reject) {
    util.performWebRequest(qUrl, null).then(function (orders) {
      resolve(orders)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentOrdersByStaffPagedPromise = function (orderId, shop, memberId, staffId, type, startDate, endDate, payOption, isTest, isEntertain, isPackage, isOnCredit, haveDiscount, status, sessionKey, cell, haveWarranty, retailType, keyword, isSummerCare, rentCategoryId, rentItemName, useCard, rentStatus, hasRetail, pageIndex, pageSize, crossShopOnly, brandId, hasDeposit, hasMeituanGift, hasVoucher, hasGrantedCoupon, onAccountStatus) {
  var qUrl = app.globalData.requestPrefix + 'Order/GetOrdersByStaffPaged?sessionKey=' + sessionKey
  if (orderId != null) { qUrl += '&orderId=' + orderId }
  if (shop != null) { qUrl += '&shop=' + encodeURIComponent(shop) }
  if (memberId != null) { qUrl += '&memberId=' + memberId.toString() }
  if (staffId != null) { qUrl += '&staffId=' + staffId.toString() }
  if (type != null) { qUrl += '&type=' + encodeURIComponent(type) }
  if (startDate != null) { qUrl += '&startDate=' + encodeURIComponent(util.formatDate(new Date(startDate))) }
  if (endDate != null) { qUrl += '&endDate=' + encodeURIComponent(util.formatDate(new Date(endDate))) }
  if (payOption != null) { qUrl += '&payOption=' + payOption }
  if (isTest != null) { qUrl += '&isTest=' + isTest }
  if (isEntertain != null) { qUrl += '&isEntertain=' + isEntertain }
  if (isPackage != null) { qUrl += '&isPackage=' + isPackage }
  if (isOnCredit != null) { qUrl += '&isOnCredit=' + isOnCredit }
  if (haveDiscount != null) { qUrl += '&haveDiscount=' + haveDiscount }
  if (rentStatus != null) { qUrl += '&rentStatus=' + rentStatus }
  if (cell != null && cell != '') { qUrl += '&cell=' + cell }
  if (haveWarranty != null) { qUrl += '&haveWarranty=' + haveWarranty }
  if (retailType != null && retailType != undefined) { qUrl += '&retailType=' + retailType }
  if (keyword != null && keyword != undefined) { qUrl += '&keyword=' + keyword }
  if (isSummerCare != null && isSummerCare != undefined) { qUrl += '&isSummerCare=' + isSummerCare }
  if (rentCategoryId != null) { qUrl += '&rentCategoryId=' + rentCategoryId }
  if (rentItemName != null) { qUrl += '&rentItemName=' + rentItemName }
  if (useCard != null) { qUrl += '&useCard=' + useCard }
  if (hasRetail != null) { qUrl += '&hasRetail=' + hasRetail }
  if (crossShopOnly) { qUrl += '&crossShopOnly=true' }
  if (brandId != null) { qUrl += '&brandId=' + brandId }
  if (hasDeposit != null) { qUrl += '&hasDeposit=' + hasDeposit }
  if (hasMeituanGift != null) { qUrl += '&hasMeituanGift=' + hasMeituanGift }
  if (hasVoucher != null) { qUrl += '&hasVoucher=' + hasVoucher }
  if (hasGrantedCoupon != null) { qUrl += '&hasGrantedCoupon=' + hasGrantedCoupon }
  if (onAccountStatus != null && onAccountStatus !== '') { qUrl += '&onAccountStatus=' + encodeURIComponent(onAccountStatus) }
  qUrl += '&pageIndex=' + (pageIndex || 1)
  qUrl += '&pageSize=' + (pageSize || 10)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(qUrl, null).then(function (result) {
      if (hasDeposit != null && (!result || result.depositFilterApplied !== true)) {
        var error = new Error('后端尚未支持储值筛选')
        error.code = 'DEPOSIT_FILTER_UNAVAILABLE'
        reject(error)
        return
      }
      resolve(result)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getOrderByStaffPromise = function (orderId, sessionKey) {
  var qUrl = app.globalData.requestPrefix + 'Order/GetOrderByStaff/' + orderId.toString() + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(qUrl, null).then(function (order) {
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 租赁订单手动关单（详情页「订单关闭」按钮）：POST。后端校验能不能关，记录关闭时间和操作的员工；不可逆
const closeRentOrderByStaffPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/CloseOrderByStaff/' + orderId.toString() + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, {})
}
// 订单详情页「营业 / 测试订单」开关（系统管理员）：POST
const setOrderTestByStaffPromise = function (orderId, isTest, sessionKey) {
  var url = app.globalData.requestPrefix + 'Order/SetOrderTestByStaff/' + orderId.toString()
    + '?isTest=' + (isTest ? 'true' : 'false') + '&sessionKey=' + encodeURIComponent(sessionKey)
  return util.performWebRequest(url, {})
}
// 订单重开（详情页「订单重开」按钮）：沿用老接口 Order/SetOrderCloseStatus（GET，closed=false）。
// 后端校验职级、订单已关闭且有关闭时间；记录重开时间和操作的员工
const reopenOrderByStaffPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Order/SetOrderCloseStatus/' + orderId.toString()
    + '?closed=false&sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 订单的关闭 / 重开记录：每次的时间和操作的员工（夜间自动关单显示「系统自动」）
const getOrderCloseHistoryPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Order/GetOrderCloseHistory/' + orderId.toString() + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
const getAdminPageHelpPromise = function (pageKey, sessionKey, businessContext) {
  var qUrl = app.globalData.requestPrefix + 'AdminAi/GetPageHelpByStaff?sessionKey=' + sessionKey
    + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(qUrl, { page_key: pageKey, business_context: businessContext || null })
}
const askAdminPageHelpPromise = function (pageKey, question, sessionKey, businessContext) {
  var qUrl = app.globalData.requestPrefix + 'AdminAi/AskPageHelpByStaff?sessionKey=' + sessionKey
    + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(qUrl, {
    page_key: pageKey,
    question: question,
    business_context: businessContext || null
  })
}
const queryRentOrdersByNaturalLanguagePromise = function (question, sessionKey) {
  var qUrl = app.globalData.requestPrefix + 'AdminAi/QueryRentOrdersByNaturalLanguage?sessionKey=' + sessionKey
    + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(qUrl, { question: question })
}
const adminAssistantFailureKey = '__snowmeetAdminAssistantFailure'
const adminAssistantFailureForStatus = function (statusCode) {
  if (statusCode === 400) return { type: 'invalid_request', retryable: false }
  if (statusCode === 401 || statusCode === 403) return { type: 'permission_denied', retryable: false }
  if (statusCode >= 500) return { type: 'service_unavailable', retryable: true }
  return { type: 'transport_failure', retryable: true }
}
const markAdminAssistantFailure = function (response, statusCode) {
  Object.defineProperty(response, adminAssistantFailureKey, {
    value: adminAssistantFailureForStatus(statusCode), enumerable: false
  })
  return response
}
const getAdminAssistantFailure = function (response) {
  return response && response[adminAssistantFailureKey] ? response[adminAssistantFailureKey] : null
}
const isAdminAssistantStaleSessionError = function (error) {
  return !!error && error.code === 'stale_session'
}
const adminAssistantAbortError = function () {
  var error = new Error('已停止本次提问。')
  error.code = 'aborted'
  return error
}
const isAdminAssistantAbortError = function (error) {
  return !!error && error.code === 'aborted'
}
const isAdminAssistantAbortFailure = function (res) {
  return !!res && typeof res.errMsg === 'string' && res.errMsg.indexOf('abort') >= 0
}
const performAdminAssistantRequest = function (url, request, onTask) {
  return new Promise(function (resolve, reject) {
    var task = wx.request({
      url: url,
      data: request,
      method: 'POST',
      success: function (res) {
        var envelope = res && res.data
        var response = envelope && envelope.data
        if (!adminAssistant.isValidResponse(response)) {
          reject(new Error('管理员助手服务暂不可用，请稍后重试。'))
          return
        }
        if (res.statusCode !== 200 || envelope.code !== 0) {
          resolve(markAdminAssistantFailure(response, res.statusCode))
          return
        }
        resolve(response)
      },
      fail: function (res) {
        // task.abort() 也走 fail，errMsg 形如 'request:fail abort'，不能当作服务故障报错
        if (isAdminAssistantAbortFailure(res)) {
          reject(adminAssistantAbortError())
          return
        }
        reject(new Error('管理员助手服务暂不可用，请稍后重试。'))
      }
    })
    if (typeof onTask === 'function') onTask(task)
  })
}
const askAdminAssistantPromise = function (request, sessionKey, onTask) {
  var url = app.globalData.requestPrefix + 'AdminAi/AskAdminAssistantByStaff?sessionKey=' + encodeURIComponent(sessionKey)
    + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  var requestOwner = adminAssistant.captureRequestOwner(sessionKey)
  return performAdminAssistantRequest(url, request, onTask).then(function (response) {
    if (!adminAssistant.isValidResponse(response)) {
      throw new Error('管理员助手响应格式无效')
    }
    if (getAdminAssistantFailure(response)) {
      adminAssistant.clearContextForOwner(requestOwner)
      return response
    }
    if (!adminAssistant.isCurrentRequestOwner(requestOwner)) throw adminAssistant.staleSessionError()
    return response
  }).catch(function (error) {
    // 主动停止时服务端上下文没有推进，保留本地上下文供重试和追问
    if (!isAdminAssistantAbortError(error)) adminAssistant.clearContextForOwner(requestOwner)
    throw error
  })
}
const GetUnCommonPayMethodPromise = function () {
  var getPayMethodUrl = app.globalData.requestPrefix + 'Order/GetUnCommonPayMethod'
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getPayMethodUrl, null).then(function (subPayMethods) {
      var inputedPayMethodList = subPayMethods
      var othersPayMethods = ['京东收银', 'POS机刷卡', '现金']
      for (var i = 0; i < inputedPayMethodList.length; i++) {
        othersPayMethods.push(inputedPayMethodList[i])
      }
      othersPayMethods.push('手工填写')
      resolve(othersPayMethods)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateOrderPromise = function (updatedOrder, scene, sessionKey) {
  return new Promise(function (resolve, reject) {
    var updateUrl = app.globalData.requestPrefix + 'Order/UpdateOrderByStaff?scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
    util.performWebRequest(updateUrl, updatedOrder).then(function (order) {
      console.log('pay method changed', order)
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const cancelPayingPromise = function (orderId, sessionKey, paymentId) {
  var cancelUrl = app.globalData.requestPrefix + 'Order/CancelPaying/' + orderId.toString() + '?sessionKey=' + sessionKey
  if (paymentId != null) cancelUrl += '&paymentId=' + encodeURIComponent(paymentId)
  return util.performWebRequest(cancelUrl, null)
}
const getOrderFromPaymentByCustomer = function (paymentId, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Order/GetOrderFromPaymentByCustomer/' + paymentId.toString() + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (order) {
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 支付前身份验证 — 只读，返回 CheckPayerIdentityResult
const checkPayerIdentityPromise = function (paymentId, payerType, scannerId, sessionKey) {
  var url = app.globalData.requestPrefix + 'PaymentIdentity/CheckPayerIdentity'
    + '?paymentId=' + paymentId
    + '&payerType=' + encodeURIComponent(payerType || 'wechat')
    + '&scannerId=' + encodeURIComponent(scannerId || '')
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, undefined).then(function (result) {
      resolve(result)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 微信身份核验（纯核验，不涉及支付）：顾客扫码进小程序登录后调用，扫码人==订单会员则后端置 wechat_unverified=1
const verifyWechatIdentityPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'PaymentIdentity/VerifyWechatIdentity'
    + '?orderId=' + orderId
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, undefined)
}
// 店员端轮询：该订单是否已通过微信身份核验（返回 { verified: bool }）
const getWechatVerifyStatusPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'PaymentIdentity/GetWechatVerifyStatus'
    + '?orderId=' + orderId
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, undefined)
}
// 支付前身份验证 — 写入 OrderPayment / Order，返回更新后 CheckPayerIdentityResult
// body: { paymentId, payerType, scannerId, action, choice?, encData?, iv?, phoneMock? }
const confirmPayIdentityPromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'PaymentIdentity/ConfirmPayIdentity'
    + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, body).then(function (result) {
      resolve(result)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateOrderWithDetailPromise = function (order, scene, sessionKey) {
  var updateUrl = app.globalData.requestPrefix + 'Order/UpdateOrderWithDetailByStaff?scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, order).then(function (order) {
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getEquipBrandsPromise = function (type) {
  var getUrl = app.globalData.requestPrefix + 'Care/GetBrands?type=' + encodeURIComponent(type)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (brandList) {
      resolve(brandList)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 品牌列表页（管理员菜单「【养护】品牌列表」）
const brandUrl = function (action, query, sessionKey) {
  return app.globalData.requestPrefix + 'Brand/' + action + '?' + (query ? query + '&' : '')
    + 'sessionKey=' + encodeURIComponent(sessionKey || '')
}
const getBrandAdminListPromise = function (type, sessionKey) {
  return util.performWebRequest(brandUrl('GetBrandAdminList', 'type=' + encodeURIComponent(type), sessionKey), undefined)
}
const renameBrandPromise = function (id, brandName, chineseName, sessionKey) {
  return util.performWebRequest(brandUrl('RenameBrand', '', sessionKey), { id: id, brandName: brandName, chineseName: chineseName })
}
const setBrandHiddenPromise = function (id, hidden, sessionKey) {
  return util.performWebRequest(brandUrl('SetBrandHidden', '', sessionKey), { id: id, hidden: hidden })
}
const previewBrandMergePromise = function (fromId, toId, sessionKey) {
  return util.performWebRequest(brandUrl('PreviewMerge', 'fromId=' + fromId + '&toId=' + toId, sessionKey), undefined)
}
const mergeBrandPromise = function (fromId, toId, sessionKey) {
  return util.performWebRequest(brandUrl('MergeBrand', '', sessionKey), { fromId: fromId, toId: toId })
}
// 图片显示域名：2026-10-03 起上传文件统一存 AWS S3，经 CloudFront 用 img.snowmeet.top 对外。
// 库里存的是 /upload/... 相对路径，显示时拼这个前缀。上传仍然走 API（requestPrefix），由服务端写进 S3。
const IMAGE_HOST = 'https://img.snowmeet.top'

const uploadFilePromise = function (mainId, filePath, purpose, type, sessionKey, uploadHost) {
  var uploadUrl = (uploadHost ? uploadHost + '/api/' : app.globalData.requestPrefix)
    + 'UploadFile/UploadFileWithThumb?sessionKey=' + sessionKey
  //+ '&purpose=' + encodeURIComponent(purpose) + '&fileType=' + encodeURIComponent(type)
  if (mainId) {
    uploadUrl += ('&mainId=' + mainId.toString())
  }
  else {
    if (purpose) {
      uploadUrl += '&purpose=' + encodeURIComponent(purpose)
    }
    if (type) {
      uploadUrl += '&fileType=' + encodeURIComponent(type)
    }
  }
  return new Promise(function (resolve, reject) {
    wx.uploadFile({
      filePath: filePath,
      name: 'file',
      url: uploadUrl,
      success: (res) => {
        // wx.uploadFile 对任何 HTTP 状态码都走 success：非 2xx（如鉴权失败 400）必须 reject，
        // 否则 ProblemDetails 错误体被当成 UploadFile resolve，下游拿 undefined 的 id 继续"假成功"
        if (res.statusCode < 200 || res.statusCode >= 300) {
          console.warn('upload failed http ' + res.statusCode, res.data)
          reject(res)
          return
        }
        console.log('upload success', res)
        try {
          resolve(JSON.parse(res.data))
        } catch (e) {
          reject(e)
        }
      },
      fail: (res) => {
        console.warn('upload failed', res)
        reject(res)
      }
    })
  })
}
// 会员名下装备列表与管理（店员侧）
const getMemberEquipmentsByStaffPromise = function (memberId, equipment, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'MemberEquipment/ListByStaff?memberId=' + memberId
    + (equipment ? '&equipment=' + encodeURIComponent(equipment) : '')
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(getUrl, undefined)
}
const createMemberEquipmentByStaffPromise = function (payload, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberEquipment/CreateByStaff?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, payload || {})
}
const updateMemberEquipmentByStaffPromise = function (payload, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberEquipment/UpdateByStaff?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, payload || {})
}
const deleteMemberEquipmentByStaffPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberEquipment/DeleteByStaff?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, { id: id })
}
const mergeMemberEquipmentByStaffPromise = function (sourceId, targetId, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberEquipment/MergeByStaff?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, { sourceId: sourceId, targetId: targetId })
}
const getMemberEquipmentHistoryByStaffPromise = function (id, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'MemberEquipment/GetHistoryByStaff?id=' + id
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(getUrl, undefined)
}

// 会员养护过的装备列表（按装备类型，brand+scale 去重、按最近养护时间倒序）
const getMemberCaredEquipmentsPromise = function (memberId, equipment, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Care/GetMemberCaredEquipments?memberId=' + memberId
    + '&equipment=' + encodeURIComponent(equipment) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, undefined).then(function (list) {
      resolve(list)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 会员 + 该装备类型的最近一次安全检查数值（身高/体重/脱落值/角度），供新单默认预填；无历史返回 null
const getMemberLatestSafeCheckPromise = function (memberId, equipment, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Care/GetMemberLatestSafeCheck?memberId=' + memberId
    + '&equipment=' + encodeURIComponent(equipment) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, undefined).then(function (hist) {
      resolve(hist)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getCareOthersServicePromise = function (type) {
  var getUrl = app.globalData.requestPrefix + 'Care/GetOthersService?type=' + encodeURIComponent(type)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (list) {
      resolve(list)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getCareProductPromise = function (shop, service, urgent) {
  var getUrl = app.globalData.requestPrefix + 'Care/GetProducts?shop=' + encodeURIComponent(shop)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (productList) {
      if (shop == '万龙服务中心') {
        for (var i = 0; i < productList.length; i++) {
          if (productList[i].name.indexOf('修刃打蜡') >= 0 && service == '双项') {
            if (productList[i].name.indexOf('次日') >= 0 && urgent != 1) {
              resolve(productList[i])
            }
            else if (urgent == 1 && productList[i].name.indexOf('立等') >= 0) {
              resolve(productList[i])
            }
          }
          if (service != '双项' && productList[i].name.indexOf(service) >= 0 && productList[i].name.indexOf('修刃打蜡') < 0) {
            if (productList[i].name.indexOf('次日') >= 0 && urgent != 1) {
              resolve(productList[i])
            }
            else if (urgent == 1 && productList[i].name.indexOf('立等') >= 0) {
              resolve(productList[i])
            }
          }
        }
        if (service != '双项' && productList[i].name.indexOf(service) >= 0 
          && productList[i].name.indexOf('修刃打蜡') < 0) {
          if (productList[i].name.indexOf('次日') >= 0 && urgent != 1) {
            resolve(productList[i])
          }
          else if (productList[i].name.indexOf(service) >= 0 && productList[i].name.indexOf('修刃打蜡') < 0) {
            resolve(productList[i])
          }
        }
      }
      else{
        for (var i = 0; i < productList.length; i++) {
          if (productList[i].name.indexOf('修刃打蜡') >= 0 && service == '双项') {
            resolve(productList[i])
          }
          if (service != '双项' && productList[i].name.indexOf(service) >= 0 && productList[i].name.indexOf('修刃打蜡') < 0) {
            resolve(productList[i])
          }
        }
        if (service != '双项' && productList[i].name.indexOf(service) >= 0 
          && productList[i].name.indexOf('修刃打蜡') < 0) {
          resolve(productList[i])
        }
      }
      resolve(null)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentalPromise = function (rentalId, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Rent/GetRentalByStaff/' + rentalId + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (rental) {
      resolve(rental)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const setRentItemStatsPromise = function (rentItemId, status, sessionKey) {
  var setUrl = app.globalData.requestPrefix + 'Rent/SetRentItemStatus/' + rentItemId.toString() + '?status=' + encodeURIComponent(status) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(setUrl, null).then(function (rental) {
      resolve(rental)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateRentalDetailsPromise = function (details, scene, sessionKey) {
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdateRentalDetails?scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, details).then(function (rental) {
      resolve(rental)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 按天一次性修改：当天租金 + 减免 + 超时费（按天 upsert）；waived=true 免除当天全部费用
const updateRentalDayChargesPromise = function (rentalId, rentDetailId, rent, overtime, discount, scene, sessionKey, waived) {
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdateRentalDayChargesByStaff/' + rentalId
    + '?rentDetailId=' + rentDetailId + '&rent=' + rent + '&overtime=' + overtime + '&discount=' + discount
    + '&waived=' + (waived ? 'true' : 'false')
    + '&scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, {}).then(function (rental) {
      resolve(rental)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 设/撤某 rental 的「招待」（招待免该项租金，按现有招待计费规则计费）
const setRentalEntertainPromise = function (rentalId, entertain, scene, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/SetRentalEntertainByStaff/' + rentalId
    + '?entertain=' + (entertain ? 'true' : 'false')
    + '&scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, {}).then(function (rental) {
      resolve(rental)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const refundPromise = function (orderId, refunds, sessionKey) {
  var refundUrl = app.globalData.requestPrefix + 'Order/Refund/' + orderId.toString() + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(refundUrl, refunds).then(function (order) {
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const careRefundApprovalRequiredPromise = function (orderId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'CareRefundApproval/Required/' + orderId
    + '?sessionKey=' + encodeURIComponent(sessionKey), undefined)
}
const requestCareRefundApprovalPromise = function (orderId, refunds, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'CareRefundApproval/Request/' + orderId
    + '?sessionKey=' + encodeURIComponent(sessionKey), refunds)
}
const listCareRefundApprovalsPromise = function (sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'CareRefundApproval/List?sessionKey=' + encodeURIComponent(sessionKey), undefined)
}
const approveCareRefundPromise = function (id, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'CareRefundApproval/Approve/' + id
    + '?sessionKey=' + encodeURIComponent(sessionKey), {})
}
const rejectCareRefundPromise = function (id, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'CareRefundApproval/Reject/' + id
    + '?sessionKey=' + encodeURIComponent(sessionKey), {})
}
const updateRestaurantMemoPromise = function (orderId, memo, expectedMemo, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/UpdateMemo/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, { memo, expectedMemo })
}
const getRestaurantMemoHistoryPromise = function (orderId, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/GetMemoHistory/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url)
}
const restaurantVoucherUrl = function (action, orderId, sessionKey) {
  return app.globalData.requestPrefix + 'RestaurantOrder/' + action + '/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
}
const getRestaurantVouchersPromise = function (orderId, sessionKey) {
  return util.performWebRequest(restaurantVoucherUrl('GetVouchers', orderId, sessionKey))
}
const checkRestaurantVoucherPromise = function (orderId, lineId, code, sessionKey) {
  return util.performWebRequest(restaurantVoucherUrl('CheckVoucher', orderId, sessionKey) + '&lineId=' + lineId + '&code=' + encodeURIComponent(code))
}
const redeemRestaurantVoucherPromise = function (orderId, lineId, code, memo, sessionKey) {
  return util.performWebRequest(restaurantVoucherUrl('RedeemVoucher', orderId, sessionKey), { lineId, code, memo })
}
const revokeRestaurantVoucherPromise = function (orderId, redemptionId, sessionKey) {
  return util.performWebRequest(restaurantVoucherUrl('RevokeVoucher', orderId, sessionKey), { redemptionId })
}
const getRestaurantLinesPromise = function (orderId, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/GetLines/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url)
}
const getRestaurantMeituanOrdersPromise = function (orderId, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/GetMeituanOrders/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url)
}
const createRestaurantOnAccountConfirmPromise = function (orderId, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/CreateOnAccountConfirm/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, {})
}
const getRestaurantOnAccountConfirmStatusPromise = function (orderId, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/GetOnAccountConfirmStatus/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url)
}
const getRestaurantOnAccountConfirmByCustomerPromise = function (code, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/GetOnAccountConfirmByCustomer?code=' + encodeURIComponent(code || '') + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url)
}
const confirmRestaurantOnAccountByCustomerPromise = function (code, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/ConfirmOnAccountByCustomer?code=' + encodeURIComponent(code || '') + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, {})
}
const deleteRestaurantLinePromise = function (orderId, lineId, sessionKey, expected) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/DeleteLine/' + orderId + '/' + lineId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, expected)
}
// 订单详情页改优惠：discounts 是改完后的完整列表，expectedAmount 是页面上这条明细当前的金额
const setRestaurantDiscountsPromise = function (orderId, lineId, expectedAmount, discounts, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantOrder/SetDiscounts/' + orderId + '/' + lineId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, { expectedAmount, discounts })
}
const markRestaurantOrderOnAccountPromise = function (orderId, onAccountName, memo, sessionKey) {
  const url = app.globalData.requestPrefix + 'RestaurantSelfPay/MarkOrderOnAccount?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, { orderId, onAccountName, memo })
}
const updateRentItemPromise = function(rentItem, scene, sessionKey){
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdateRentItemByStaff?scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return util.performWebRequest(updateUrl, rentItem)
}
const updateRentalPromise = function (rental, scene, sessionKey) {
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdateRentalByStaff?scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, rental).then(function (newRental) {
      resolve(newRental)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateRentalGuarantyPromise = function (rentalId, amount, scene, sessionKey) {
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdateRentalGuarantyByStaff/' + rentalId
    + '?amount=' + amount + '&scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, {}).then(function (newRental) {
      resolve(newRental)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateCarePromise = function (care, scene, sessionKey) {
  var updateUrl = app.globalData.requestPrefix + 'Care/UpdateCareByStaff?scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, care).then(function (newCare) {
      resolve(newCare)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const updateCareTaskStatusPromise = function (taskId, status, scene, sessionKey, dealMethod, storeMemo, taskMemo, isCancel, cancelReason) {
  var updateUrl = app.globalData.requestPrefix + 'Care/SetTaskStatus/' + taskId.toString() + '?status=' + encodeURIComponent(status) + '&scene=' + encodeURIComponent(scene) + '&sessionKey=' + sessionKey
  if (dealMethod){
    updateUrl += '&dealMethod=' + encodeURIComponent(dealMethod)
  }
  if (storeMemo!=null && storeMemo!=undefined){
    updateUrl += '&storeMemo=' + encodeURIComponent(storeMemo)
  }
  // taskMemo 显式传入（哪怕空串）时才带上，让后端把它写进 CareTask.memo（覆盖默认的场景字符串行为）；
  // 未传（undefined）的调用方保持旧行为不变
  if (taskMemo!=null && taskMemo!=undefined){
    updateUrl += '&taskMemo=' + encodeURIComponent(taskMemo)
  }
  // 取消发板：isCancel=true 时后端跳过完成赠券、改置 Care.is_cancel/cancel_reason
  if (isCancel){
    updateUrl += '&isCancel=true'
    if (cancelReason!=null && cancelReason!=undefined){
      updateUrl += '&cancelReason=' + encodeURIComponent(cancelReason)
    }
  }
  return new Promise(function (resolve, reject) {
    util.performWebRequest(updateUrl, null).then(function (newCare) {
      resolve(newCare)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 修改修刃角度（修刃开始之前才能改）：服务器记下「标签上印的是改之前的角度」，重新打印标签前不让开始修刃
const setCareEdgeDegreePromise = function (careId, degree, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/SetEdgeDegree?careId=' + careId
    + '&degree=' + encodeURIComponent(degree) + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}
// 标签存根重新打印成功后调用：清掉「角度改过、标签没重打」的状态；degree 是这次印在标签上的角度（和当前对不上服务器不认）
const markCareEdgeLabelPrintedPromise = function (careId, degree, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/MarkEdgeLabelPrinted?careId=' + careId + '&sessionKey=' + sessionKey
  if (degree != null && degree !== '') {
    url += '&degree=' + encodeURIComponent(degree)
  }
  return util.performWebRequest(url, undefined)
}
// 修刃角度的修改历史：改过几次、谁什么时候从几度改成几度、重新打印过几次标签存根（新的在前；职级 >= 100 的员工可看）
const getCareEdgeHistoryPromise = function (careId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/GetEdgeHistory?careId=' + careId + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}
// 养护装备单项备注（care.memo）的修改历史
const getCareMemoHistoryPromise = function (careId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/GetCareMemoHistory?careId=' + careId + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}
// 养护订单备注（order.memo）的修改历史
const getOrderMemoHistoryPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/GetOrderMemoHistory?orderId=' + orderId + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}
/* ---------- 养护详情页：发板核销 / 品牌 / 扫码取板（2026-07-12 从旧页内联接口收口） ---------- */
// 发送取板码（公众号模板消息发给会员）
const createCareVerifyCodePromise = function (careId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/CreateVerifyCode/' + careId.toString()
    + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}
// 验证取板码并完成发板（60 分钟内有效）；isCancel=true 时按取消处理（跳过完成赠券、记 Care.cancel_reason）
const veriCareFinishCodePromise = function (careId, code, sessionKey, isCancel, cancelReason) {
  var url = app.globalData.requestPrefix + 'Care/VeriCareFinishCode/' + careId.toString()
    + '?code=' + encodeURIComponent(code) + '&sessionKey=' + sessionKey
  if (isCancel){
    url += '&isCancel=true'
    if (cancelReason!=null && cancelReason!=undefined){
      url += '&cancelReason=' + encodeURIComponent(cancelReason)
    }
  }
  return util.performWebRequest(url, undefined)
}
// 绑定取板凭证照片
const setCarePickImagePromise = function (careId, imageId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/SetPickImageId/' + careId.toString()
    + '?imageId=' + imageId.toString() + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}
// 新增装备品牌（返回该类型品牌全列表）
const updateCareBrandPromise = function (type, brandName, chineseName, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/UpdateBrandByStaff?type=' + encodeURIComponent(type)
    + '&brandName=' + encodeURIComponent(brandName)
    + '&chineseName=' + encodeURIComponent(chineseName || '')
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, undefined)
}
// 开单、订单详情、顾客装备、季卡、内部养护的「＋ 新增品牌」，返回 { used, aliasName, brands }
const addCareBrandPromise = function (type, brandName, chineseName, sessionKey) {
  var url = app.globalData.requestPrefix + 'Care/AddBrandByStaff?type=' + encodeURIComponent(type)
    + '&brandName=' + encodeURIComponent(brandName)
    + '&chineseName=' + encodeURIComponent(chineseName || '')
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, undefined).catch(function (err) {
    if (err !== 404) return Promise.reject(err)
    // 后端退回旧版时没有这个接口：收起刚弹的 404，改用旧接口，手动新增还能用
    wx.hideToast()
    return updateCareBrandPromise(type, brandName, chineseName, sessionKey).then(function (brands) {
      return { used: brandMatch.findBrand(brands, brandName), aliasName: null, brands: brands }
    })
  })
}
// 店员生成扫码二维码（顾客扫码核销身份用）
const createScanQrCodeByStaffPromise = function (code, scene, purpose, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/CreateNewScanQrCodeByStaff?code=' + encodeURIComponent(code)
    + '&scene=' + encodeURIComponent(scene) + '&purpose=' + encodeURIComponent(purpose)
    + '&sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// 停止扫码轮询（离开/切换核销方式时释放二维码）
const stopScanQrCodePromise = function (qrCodeId, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/StopQeryScan/' + qrCodeId.toString()
    + '?sessionKey=' + sessionKey + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// ---- 店铺接待扫码：顾客扫店员手机上的码直接进小程序报到 ----
// 轮询专用：不弹 toast，resolve 原始 ApiResult（{code, message, data}），网络错 resolve(null)，由页面决定怎么提示
const _silentApiGet = function (url) {
  return new Promise(function (resolve) {
    wx.request({
      url: url,
      method: 'GET',
      success: function (res) {
        resolve(res && res.statusCode === 200 && res.data ? res.data : null)
      },
      fail: function () {
        resolve(null)
      }
    })
  })
}
// 店员出一张接待码（120 秒过期），返回 { id, code, qrText, stage, expireTime }
const createReceptCheckinByStaffPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/CreateReceptCheckinByStaff'
    + '?sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// ---- 顾客验证手机号之后授权头像和昵称（2026-11-14）：后端 api/MemberProfile/*，头像存 S3 ----
// 要不要弹「完善资料」：静默请求，resolve 原始 ApiResult；失败 / 后端还没部署（404）都 resolve(null)，页面当作不用弹
const getMyProfilePromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberProfile/GetMyProfile?sessionKey=' + encodeURIComponent(sessionKey)
    + '&sessionType=wechat_mini_openid'
  return _silentApiGet(url)
}
// 行为记录是尽力而为，不弹错误、不等待；会话放请求体，不写在 URL 访问日志中。
const logNicknameClick = function (sessionKey, sourcePage) {
  if (!sessionKey) return
  try {
    wx.request({
      url: app.globalData.requestPrefix + 'MemberProfile/LogNicknameClick',
      method: 'POST',
      header: { 'content-type': 'application/json' },
      data: { sessionKey: sessionKey, sessionType: 'wechat_mini_openid', sourcePage: sourcePage || '' },
      fail: function () {}
    })
  } catch (e) { /* 记录失败不影响顾客操作 */ }
}
// 保存昵称和头像，resolve 原始 ApiResult（code 0 才算成功，code 1 的 message 给用户看）；HTTP 错误和网络错误 reject。
// 选了头像：wx.uploadFile（文件字段 avatar，昵称是表单字段）；只改昵称：wx.request 发表单编码。
const saveMyProfilePromise = function (options) {
  var opts = options || {}
  var url = app.globalData.requestPrefix + 'MemberProfile/SaveMyProfile?sessionKey=' + encodeURIComponent(opts.sessionKey)
    + '&sessionType=wechat_mini_openid'
  var nickName = opts.nickName || ''
  return new Promise(function (resolve, reject) {
    if (opts.avatarPath) {
      wx.uploadFile({
        url: url,
        filePath: opts.avatarPath,
        name: 'avatar',
        formData: { nickName: nickName },
        success: function (res) {
          // wx.uploadFile 对任何 HTTP 状态码都走 success：非 2xx 必须 reject
          if (res.statusCode < 200 || res.statusCode >= 300) { reject(res); return }
          try { resolve(JSON.parse(res.data)) } catch (e) { reject(e) }
        },
        fail: function (err) { reject(err) }
      })
      return
    }
    wx.request({
      url: url,
      method: 'POST',
      header: { 'content-type': 'application/x-www-form-urlencoded' },
      data: { nickName: nickName },
      success: function (res) {
        if (res.statusCode < 200 || res.statusCode >= 300 || !res.data || typeof res.data !== 'object') { reject(res); return }
        resolve(res.data)
      },
      fail: function (err) { reject(err) }
    })
  })
}
// 店员轮询接待码：stage = waiting_scan / need_phone / verified / expired / stopped
const getReceptCheckinByStaffPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/GetReceptCheckinByStaff/' + id.toString()
    + '?sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return _silentApiGet(url)
}
// 顾客扫码报到，返回 { code, stage, maskedCell, paymentId }
const scanReceptCheckinPromise = function (code, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/ScanReceptCheckin?code=' + encodeURIComponent(code)
    + '&sessionKey=' + encodeURIComponent(sessionKey)
  return util.performWebRequest(url, undefined)
}
// 顾客微信手机号一键授权
const verifyReceptCheckinPhonePromise = function (code, encData, iv, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/VerifyReceptCheckinPhone'
    + '?sessionKey=' + encodeURIComponent(sessionKey)
  return util.performWebRequest(url, { code: code, encData: encData, iv: iv })
}
// 顾客等待页轮询：stage = need_phone / waiting / wepay / alipay / expired
const getReceptCheckinByCustomerPromise = function (code, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/GetReceptCheckinByCustomer?code=' + encodeURIComponent(code)
    + '&sessionKey=' + encodeURIComponent(sessionKey)
  return _silentApiGet(url)
}
// ---- 养护扫码取板：顾客扫店员手机上的码直接进小程序验证本人（取代公众号 care_veri 码） ----
// 店员出取板码（120 秒过期），返回 { id, careId, code, qrText, stage, expireTime }
const createCarePickByStaffPromise = function (careId, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/CreateCarePickByStaff?careId=' + careId.toString()
    + '&sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// 店员轮询取板码：stage = waiting_scan / expired / stopped / need_member / matched / mismatch
const getCarePickByStaffPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/GetCarePickByStaff/' + id.toString()
    + '?sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return _silentApiGet(url)
}
// 顾客扫码后验证本人：stage = matched / mismatch / need_member，mismatch 时带 orderMemberMaskedCell
const verifyCarePickPromise = function (code, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/VerifyCarePick?code=' + encodeURIComponent(code)
    + '&sessionKey=' + encodeURIComponent(sessionKey)
  return util.performWebRequest(url, undefined)
}
const getCarePickFoodVoucherPromise = function (code, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/GetCarePickFoodVoucher?code=' + encodeURIComponent(code)
    + '&sessionKey=' + encodeURIComponent(sessionKey)
  return util.performWebRequest(url, undefined)
}
const getOrderFoodVoucherStatusPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Order/GetFoodVoucherStatus/' + orderId.toString()
    + '?sessionKey=' + encodeURIComponent(sessionKey)
  return util.performWebRequest(url, undefined)
}
// 店员在出码页输手机号进入：只认已登记手机号的会员；店长及以上直接通过（authed=1），普通店员等店长授权
const queryReceptCellPromise = function (checkinId, cell, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/QueryCell/' + checkinId.toString() + '?cell=' + encodeURIComponent(cell)
    + '&sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// 店员在出码页输手机号进入（取代 queryReceptCellPromise）：服务器一次建好接待记录、写手机号、判授权，
// 不依赖页面上的二维码。返回 { id, stage: 'phone_authed' | 'need_auth', memberId, name, maskedCell }；
// 不是会员时 performWebRequest 会提示「用户不存在」。后端要先部署 QrCode/EnterReceptByPhone
const enterReceptByPhonePromise = function (cell, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/EnterReceptByPhone?cell=' + encodeURIComponent(cell)
    + '&sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// 接待页「VIP开单」：点 VIP 列表里的一位 VIP 直接进入开单。不用顾客扫码、不用店长授权，视同身份已验证。
// 返回 ReceptCheckinView（stage 固定是 phone_authed）；不是 VIP / 没有手机号 / 会员不存在时 performWebRequest 会提示原因。
// 要先部署后端 QrCode/EnterReceptByVip
const enterReceptByVipPromise = function (memberId, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/EnterReceptByVip?memberId=' + encodeURIComponent(memberId)
    + '&sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// 店长：今天店员提交的手机号进入申请（含已授权的）
const getTodayAuthCellListPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/GetTodayAuthCellList'
    + '?sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// 店长：授权一条手机号进入申请
const giveReceptAuthPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'QrCode/GiveAuth/' + id.toString()
    + '?sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, undefined)
}
// 店员更新会员资料（姓名/性别；新的联系电话追加为 contact，不动绑定手机号），返回更新后的会员
const updateMemberInfoByStaffPromise = function (member, scene, sessionKey) {
  var url = app.globalData.requestPrefix + 'Member/UpdateMemberInfo?scene=' + encodeURIComponent(scene)
    + '&sessionKey=' + encodeURIComponent(sessionKey) + '&sessionType=' + encodeURIComponent('wechat_mini_openid')
  return util.performWebRequest(url, member)
}
// wxoa 公众号二维码图（返回纯字符串 URL，不走 ApiResult 解包，故不用 performWebRequest）
const getOAQrCodeUrlPromise = function (content) {
  return new Promise(function (resolve, reject) {
    wx.request({
      url: 'https://wxoa.snowmeet.top/api/OfficialAccountApi/GetOAQRCodeUrl?content=' + content,
      method: 'GET',
      success: (res) => { resolve(res.data) },
      fail: (res) => { reject(res) }
    })
  })
}
// 食材过期提醒·标签打印：全表打印机（不按店过滤，BLE 扫描的物理距离已经是唯一有效的筛选边界）
const getAllPrintersPromise = function () {
  var getUrl = 'https://' + app.globalData.domainName + '/api/Printer/GetAllPrinters'
  return util.performWebRequest(getUrl, null)
}
const getPrinterListPromise = function (shop) {
  var getDeviceNameUrl = 'https://' + app.globalData.domainName + '/api/Printer/GetPrinterByScene?shop=' + encodeURIComponent(shop)
  return util.performWebRequest(getDeviceNameUrl, null)
  /*
  return new Promise(function (resolve, reject) {
    wx.request({
      url: getDeviceNameUrl,
      method: 'GET',
      success: (res) => {
        if (res.statusCode == 200) {
          var deviceName = []
          for (var i = 0; i < res.data.length; i++) {
            deviceName.push(res.data[i].name)
          }
          resolve(deviceName)
        }
        else {
          reject()
        }
      }
    })
  })
  */
}
const getMyInfo = function (sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Member/GetMyInfo?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (info) {
      resolve(info)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// amount：租赁「储值付租金」这次从储值扣多少（混合支付，其余租金从押金扣）；不传 = 旧行为（整笔租金，余额不足则拒绝）
const payWithDepositPromise = function (orderId, sessionKey, amount) {
  var payUrl = app.globalData.requestPrefix + 'Order/PayWithDeposit/' + orderId + '?sessionKey=' + sessionKey
  if (typeof amount === 'number' && isFinite(amount) && amount > 0) payUrl += '&amount=' + amount
  return new Promise(function (resolve, reject) {
    util.performWebRequest(payUrl, null).then(function (order) {
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
  //util.performWebRequest(payUrl, null).then(function(order){

  //})
}
// 养护核销：微信核验会员本人（wechat_unverified==1）后，核销储值/卡券并使订单生效（EffectCareOrder）
const writeoffCareOrderPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Order/WriteoffCareOrder/' + orderId + '?sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, null)
}
// 次卡消费：查询会员租赁次卡 + 本订单含雪板雪鞋租赁商品本次需扣次数
const getRentalPunchCardInfoPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/GetRentalPunchCardInfo/' + orderId + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (info) {
      resolve(info)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getRentalBenefitQuotePromise = function (orderId, sessionKey, draftAuto) {
  return util.performWebRequest(app.globalData.requestPrefix + 'RentalBenefit/Preview/' + orderId
    + '?sessionKey=' + encodeURIComponent(sessionKey || '') + (draftAuto ? '&draftAuto=true' : ''), null)
}
const setRentalBenefitModePromise = function (orderId, mode, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'RentalBenefit/SetMode/' + orderId
    + '?sessionKey=' + encodeURIComponent(sessionKey || ''), { mode: mode })
}
const commitRentalBenefitPromise = function (orderId, fingerprint, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'RentalBenefit/Commit/' + orderId
    + '?sessionKey=' + encodeURIComponent(sessionKey || ''), { fingerprint: fingerprint })
}
// 次卡核销：用指定卡抵 punch_count 次（body = { card_id, punch_count }）
const useRentalPunchCardPromise = function (orderId, body, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/UseRentalPunchCard/' + orderId + '?sessionKey=' + sessionKey + '&requireVerified=true'
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, body).then(function (order) {
      resolve(order)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 购买次卡：商品目录（会话级，退押金卖卡弹窗 + 顾客自助购买页共用）。bizType 不传时后端默认"租赁"、
// cardType 不传时默认"次卡"，现有调用方（退押金卖卡弹窗）行为不变；顾客自助首页显式传"租赁"/"养护"
// 且 cardType 传空串，拿该业务下 次卡+季卡 的合并列表。
// 返回字段含 name/sale_price/punch_total/shop/bizType/cardType/isSeason/content(富文本)/intro(纯文本摘要)/imageUrl，
// 商品文案和图片一律以这里下发的为准，前端不得再自行拼简介。
const getPunchCardProductsPromise = function (shop, sessionKey, bizType, cardType) {
  var url = app.globalData.requestPrefix + 'Rent/GetPunchCardProducts?sessionKey=' + sessionKey
  if (shop != null) { url += '&shop=' + encodeURIComponent(shop) }
  if (bizType != null) { url += '&bizType=' + encodeURIComponent(bizType) }
  if (cardType != null) { url += '&cardType=' + encodeURIComponent(cardType) }
  return util.performWebRequest(url, null)
}
// 购买次卡：单个商品详情（顾客端详情页用）。只按 id 查，后端自己反查 biz_type/card_type，
// 不需要调用方知道这是租赁卡还是养护卡——分享/扫码直接进详情页也能拿到。
const getPunchCardProductPromise = function (productId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/GetPunchCardProduct/' + productId + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 次卡/季卡商品管理（店长/管理员）：不过滤 valid/on_shelves 的全量列表。
// bizType/cardType 都不传时返回 养护/租赁 × 次卡/季卡 4 种组合的合并列表（每行带 bizType/cardType）。
const getAllPunchCardProductsPromise = function (sessionKey, bizType, cardType) {
  var url = app.globalData.requestPrefix + 'Rent/GetAllPunchCardProducts?sessionKey=' + sessionKey
  if (bizType != null) { url += '&bizType=' + encodeURIComponent(bizType) }
  if (cardType != null) { url += '&cardType=' + encodeURIComponent(cardType) }
  return util.performWebRequest(url, null)
}
// 次卡/季卡商品管理页新建时用来回填 category_code（该分类当前稳定的 code 值，找不到会自动创建）
const getPunchCardCategoryCodePromise = function (sessionKey, bizType, cardType) {
  var url = app.globalData.requestPrefix + 'Rent/GetPunchCardCategoryCode?sessionKey=' + sessionKey
  if (bizType != null) { url += '&bizType=' + encodeURIComponent(bizType) }
  if (cardType != null) { url += '&cardType=' + encodeURIComponent(cardType) }
  return util.performWebRequest(url, null)
}
// 次卡/季卡商品管理：新增/编辑，复用通用商品目录的 Category/AddProduct、Category/ModProduct
const addPunchCardProductPromise = function (product, sessionKey) {
  var url = app.globalData.requestPrefix + 'Category/AddProduct?sessionKey=' + sessionKey
  return util.performWebRequest(url, product)
}
const modPunchCardProductPromise = function (product, sessionKey) {
  var url = app.globalData.requestPrefix + 'Category/ModProduct?sessionKey=' + sessionKey
  return util.performWebRequest(url, product)
}
// 门店列表（shop_list 全量）。次卡商品维护页的「限定门店」选择器用；
// 商品的 shop 字段必须与 shop_list.name 一字不差，顾客端门店过滤是精确匹配，所以只能选不能手输
const getShopListPromise = function () {
  var url = app.globalData.requestPrefix + 'Order/GetShops'
  return util.performWebRequest(url, null)
}
// 次卡/季卡商品管理：删除（软删除 valid=0）。已发出的卡不受影响，商品从目录/发卡预设/管理列表消失
const deletePunchCardProductPromise = function (productId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/DeletePunchCardProduct/' + productId + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 商品详情（通用商品目录，含 images/properties/category），次卡/季卡商品维护详情页编辑态用来回填
const getProductPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'Category/GetProduct/' + id + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 购买次卡：我的次卡列表（顾客自助会话，member_id 由服务端从 sessionKey 解析）
const getMyPunchCardsPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/GetMyPunchCards?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 顾客自助购买次卡·前置校验：本人有没有验证过手机号。
// 必须在点购买之前问，因为 getPhoneNumber 只能由 button 直接触发，不能等下单报错再补
const checkMyPunchCardPurchasePromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/CheckMyPunchCardPurchase?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 微信授权手机号后落库（沿用雪票预定页那条现成链路，走 /core 旧路由）
const bindWechatCellPromise = function (encData, iv, sessionKey) {
  var url = 'https://' + app.globalData.domainName + '/core/MiniAppUser/UpdateWechatMemberCell?sessionKey='
    + encodeURIComponent(sessionKey) + '&encData=' + encodeURIComponent(encData) + '&iv=' + encodeURIComponent(iv)
  // 该接口直接返回 Member 对象（不是 ApiResult 信封），所以不能用 performWebRequest
  return new Promise(function (resolve, reject) {
    wx.request({
      url: url, method: 'GET',
      success: function (res) {
        if (res.statusCode != 200 || !res.data) { reject(res.statusCode); return }
        resolve(res.data)
      },
      fail: function (err) { reject(err) }
    })
  })
}
// 顾客自助购买次卡·下单。不能用 Order/PlaceOrder——它是 if/else 分流的，
// 下单人本身是店员时只写 staff_id、member_id 留空，订单就没有归属会员，
// 后续"这单是不是我的"全判不了（表现为确认页「订单不存在」）。
const placeMyPunchCardOrderPromise = function (productId, quantity, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/PlaceMyPunchCardOrder/' + productId
    + '?quantity=' + quantity + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 顾客自助购买次卡·确认页数据（商品/数量/金额/使用规则，服务端现算金额并校验订单归属本人）
const getMyPunchCardOrderPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/GetMyPunchCardOrder/' + orderId + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 顾客自助购买次卡·发起微信支付：建待支付单返回 paymentId，
// 接着调 Order/WechatPayByOrderPayment 换预支付参数再 wx.requestPayment。
// 不能用店员的 Order/GetWepayPayment（内部取 staff.id，顾客会话会 NRE）
const startMyPunchCardPaymentPromise = function (orderId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/StartMyPunchCardPayment/' + orderId + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 卡类产品销售列表（管理后台 staff≥200）：倒序列出卖出/发出的次卡与季卡。
// 日期按开卡/购买时间筛；传了 keyword 时服务端会忽略日期区间（放宽到全时段）。
// saleType 传 赠送/随订单购买/顾客自助购买 之一即按该方式筛，留空为全部。
// 返回除 items 外还带筛选后全集的 total / totalAmount / refundCount / refundAmount
const getPunchCardSalesByStaffPromise = function (keyword, startDate, endDate, saleType, pageIndex, pageSize, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/GetPunchCardSalesByStaff?sessionKey=' + sessionKey
    + '&pageIndex=' + (pageIndex || 1) + '&pageSize=' + (pageSize || 20)
  if (keyword) { url += '&keyword=' + encodeURIComponent(keyword) }
  if (startDate != null) { url += '&startDate=' + encodeURIComponent(util.formatDate(new Date(startDate))) }
  if (endDate != null) { url += '&endDate=' + encodeURIComponent(util.formatDate(new Date(endDate))) }
  if (saleType) { url += '&saleType=' + encodeURIComponent(saleType) }
  return util.performWebRequest(url, null)
}
// ── 优惠券管理后台（staff≥100）─────────────────────────────────
// 明细视图和汇总视图入参完全一样，所以共用一个拼 URL 的函数。
// 三态参数（used / transferred）只在明确指定时才拼进去：不拼 = 全部。
function _buildCouponAdminUrl(action, f, pageIndex, pageSize, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketAdmin/' + action + '?sessionKey=' + sessionKey
    + '&pageIndex=' + (pageIndex || 1) + '&pageSize=' + (pageSize || 20)
  f = f || {}
  if (f.startDate) { url += '&startDate=' + encodeURIComponent(f.startDate) }
  if (f.endDate) { url += '&endDate=' + encodeURIComponent(f.endDate) }
  if (f.templateId) { url += '&templateId=' + f.templateId }
  if (f.used === true || f.used === false) { url += '&used=' + f.used }
  if (f.transferred === true || f.transferred === false) { url += '&transferred=' + f.transferred }
  if (f.includeWasted) { url += '&includeWasted=true' }
  // issuer：逗号分隔的 staff id，可多选；不传 = 不筛发券人
  if (f.issuer) { url += '&issuer=' + encodeURIComponent(f.issuer) }
  return url
}
const searchTicketsByStaffPromise = function (filter, pageIndex, pageSize, sessionKey) {
  return util.performWebRequest(
    _buildCouponAdminUrl('SearchTicketsByStaff', filter, pageIndex, pageSize, sessionKey), null)
}
const searchTicketMembersByStaffPromise = function (filter, pageIndex, pageSize, sessionKey) {
  return util.performWebRequest(
    _buildCouponAdminUrl('SearchTicketMembersByStaff', filter, pageIndex, pageSize, sessionKey), null)
}
// 某会员名下全部优惠券（会员详情页折叠区用）。不分页——会员名下券数平均 2.1 张、
// 最多 129 张，一次拉全再由前端按 未使用/已核销/已过期 切换
const getMemberCouponsByStaffPromise = function (memberId, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketAdmin/GetMemberCouponsByStaff?sessionKey=' + sessionKey
    + '&memberId=' + memberId
  return util.performWebRequest(url, null)
}
// 单张券详情 + 全量操作流水（转赠/核销/撤回/发放都列）
const getTicketDetailByStaffPromise = function (code, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketAdmin/GetTicketDetailByStaff?sessionKey=' + sessionKey
    + '&code=' + encodeURIComponent(code)
  return util.performWebRequest(url, null)
}
const getTicketTemplateOptionsPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketAdmin/GetTemplateOptions?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 发券人选项（全部店员，在职在前、同组按姓名排）。离职的也要列，否则查历史券找不到经手人
const getTicketIssuerOptionsPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketAdmin/GetIssuerOptions?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}

// ── 优惠券模板维护（staff≥200）─────────────────────────────────
// 门槛比上面的优惠券管理（100）高一档：改模板等于改发放规则和定价规则——
// bizType 决定这类券在开单时选不选得到，可用天数决定券多久过期，
// 商品优惠规则直接进养护服务费的算式。
const getTicketTemplateListPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/GetTemplateListByStaff?sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
const getTicketTemplateDetailPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/GetTemplateDetailByStaff?sessionKey=' + sessionKey
    + '&id=' + id
  return util.performWebRequest(url, null)
}
// body = { id(0=新建), name, type, memo, bizType, validityMode('days'|'date'|'forever'),
//          availableDays, expireDate, miniappReceptPath, hide, valid,
//          coverUploadId, posterWidth, posterHeight, qrX, qrY, qrWidth, qrHeight }
// validityMode 说了算：服务端会按它清空另一个有效期字段，前端不用自己置空
const saveTicketTemplatePromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/SaveTemplateByStaff?sessionKey=' + sessionKey
  return util.performWebRequest(url, body)
}
// body = { id(0=新建), templateId, productId(0=全部商品), mode('fixed'|'rate'|'amount'), value }
const saveTicketProductRulePromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/SaveProductRuleByStaff?sessionKey=' + sessionKey
  return util.performWebRequest(url, body)
}
const deleteTicketProductRulePromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/DeleteProductRuleByStaff?sessionKey=' + sessionKey
    + '&id=' + id
  return util.performWebRequest(url, null)
}
// ── 养护价格维护（staff≥300）─────────────────────────────────
// 维护 product.category_id = 14 这批商品——它们就是养护定价的价目表，
// CalcCharge 按门店 + 服务组合从里面取 sale_price。已停用的不下发。
const getCareProductsPromise = function (shopId, sessionKey) {
  var url = app.globalData.requestPrefix + 'CareProductAdmin/GetCareProductsByStaff?sessionKey=' + sessionKey
  if (shopId) { url += '&shopId=' + shopId }
  return util.performWebRequest(url, null)
}
// body = { id(0=新建), name, shopId, salePrice, hidden, sort }
const saveCareProductPromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'CareProductAdmin/SaveCareProductByStaff?sessionKey=' + sessionKey
  return util.performWebRequest(url, body)
}
const deleteCareProductPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'CareProductAdmin/DeleteCareProductByStaff?sessionKey=' + sessionKey
    + '&id=' + id
  return util.performWebRequest(url, null)
}

// 店员分享发券：建一条分享批次，返回 { batchId, templateName, shareType, sharePath }。
// shareType：'personal' 分享给好友（只有第一个点开的人能领）/ 'group' 分享到群（每人各领一张）。
// 微信分不出卡片最终发给谁，所以模式由店员分享前自己选。券在被领取时才生成。
const shareTicketTemplatePromise = function (templateId, shareType, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/ShareTemplateByStaff?sessionKey=' + sessionKey
    + '&templateId=' + templateId + '&shareType=' + encodeURIComponent(shareType || 'personal')
  return util.performWebRequest(url, null)
}
const generateTicketPosterPromise = function (batchId, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketPoster/Generate?batchId=' + batchId
    + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  return util.performWebRequest(url, null)
}
// 生成/取回固定二维码批次（员工发券途径之三）。幂等：同一个 (店员,模板,场景) 返回同一条批次，
// 二维码不会变，已印出去的物料不会作废。返回 { batchId, templateName, channel, scene, claimCount }
const createQrCodeBatchPromise = function (templateId, channel, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/CreateQrCodeBatchByStaff?sessionKey=' + sessionKey
    + '&templateId=' + templateId + '&channel=' + encodeURIComponent(channel || '')
  return util.performWebRequest(url, null)
}
// 用 scene 换公众号永久二维码图片地址（QR_LIMIT_STR_SCENE）。
// 这个接口在公众号那个服务上，不走 requestPrefix，返回的是一段纯文本 URL 而不是 ApiResult。
const getOaLimitQrCodeUrlPromise = function (scene, sessionKey) {
  return new Promise(function (resolve, reject) {
    wx.request({
      url: 'https://wxoa.snowmeet.top/api/OfficialAccountApi/GetOALimitQrCodeBySessionKey'
        + '?content=' + encodeURIComponent(scene) + '&sessionKey=' + encodeURIComponent(sessionKey),
      method: 'GET',
      success: function (res) {
        if (res.statusCode === 200 && res.data) { resolve(String(res.data)) }
        else { reject(res.statusCode) }
      },
      fail: function () { reject({}) }
    })
  })
}
// 我发起的分享批次（不传 templateId 就是全部模板的）
// 全店所有员工在该模板下的分享批次（撤回仍只限自己发起的，服务端挡）
// ---- 教练引流平台（学员卡）----
// 我是不是教练（「我的」页入口）；不是教练返回 { isCoach: false }
const getMyCoachPromise = function (sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'Coach/GetMyCoach?sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
// 我是不是教练/机构分销商（「我的」页分销商区域）；不是返回 { isDistributor: false }，是则带 entries 条目 key
const getMyDistributorPromise = function (sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'Distributor/GetMyDistributor?sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
// 我已领取的学员卡
const getMyCoachCardsPromise = function (sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'CoachCard/GetMyCards?sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
// 开单选卡弹层：该会员可用的学员卡及本单预计优惠。养护传 shop/tier/commonCharge/basePrice，租赁传 rentalAmount
const listUsableCoachCardsPromise = function (memberId, bizType, params, sessionKey) {
  params = params || {}
  var url = app.globalData.requestPrefix + 'CoachCard/ListUsableCards?memberId=' + memberId
    + '&bizType=' + encodeURIComponent(bizType || '养护') + '&sessionKey=' + encodeURIComponent(sessionKey || '')
  ;['shop', 'tier', 'commonCharge', 'basePrice', 'rentalAmount', 'urgent'].forEach(function (k) {
    if (params[k] !== undefined && params[k] !== null && params[k] !== '') url += '&' + k + '=' + encodeURIComponent(params[k])
  })
  return util.performWebRequest(url, null)
}
const getShareBatchesPromise = function (templateId, sessionKey, startDate, endDate) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/GetShareBatches?sessionKey=' + sessionKey
  if (templateId) { url += '&templateId=' + templateId }
  if (startDate) { url += '&startDate=' + startDate }
  if (endDate) { url += '&endDate=' + endDate }
  return util.performWebRequest(url, null)
}
// 撤回分享：链接当场失效，已领走的券不受影响
const revokeShareBatchPromise = function (batchId, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/RevokeShareBatch?sessionKey=' + sessionKey
    + '&batchId=' + batchId
  return util.performWebRequest(url, null)
}
// ── 店员分享发券的领取端（顾客侧，无需权限）────────────────────
const getShareBatchPromise = function (batchId, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketShare/GetShareBatch?sessionKey=' + sessionKey
    + '&batchId=' + batchId
  return util.performWebRequest(url, null)
}
const claimSharedTicketPromise = function (batchId, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketShare/ClaimSharedTicket?sessionKey=' + sessionKey
    + '&batchId=' + batchId
  return util.performWebRequest(url, null)
}
// 今后新发起的小程序分享使用独立接口；上方旧接口继续服务已有链接。
const setTicketToMiniSharePromise = function (code, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'Ticket/SetTicketToMiniShare/'
    + encodeURIComponent(code) + '?sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const acceptMiniTicketPromise = function (code, memo, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'Ticket/AcceptMiniTicket/'
    + encodeURIComponent(code) + '?memo=' + encodeURIComponent(memo || '')
    + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const shareMiniTicketTemplatePromise = function (templateId, shareType, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'TicketTemplateAdmin/ShareMiniTicketTemplateByStaff'
    + '?templateId=' + templateId + '&shareType=' + encodeURIComponent(shareType || 'personal')
    + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const createMiniQrCodeBatchPromise = function (templateId, channel, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'TicketTemplateAdmin/CreateMiniQrCodeBatchByStaff'
    + '?templateId=' + templateId + '&channel=' + encodeURIComponent(channel || '')
    + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const staffCouponTemplatesPromise = function (sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'StaffCouponBatch/Templates?sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const staffCouponBatchesPromise = function (templateId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'StaffCouponBatch/Batches?templateId=' + templateId + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const createStaffCouponBatchPromise = function (form, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'StaffCouponBatch/Create?sessionKey=' + encodeURIComponent(sessionKey || ''), form)
}
const revokeStaffCouponBatchPromise = function (batchId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'StaffCouponBatch/Revoke?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(sessionKey || ''), {})
}
const deleteStaffCouponBatchPromise = function (batchId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'StaffCouponBatch/Delete?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(sessionKey || ''), {})
}
const claimStaffCouponBatchPromise = function (batchId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'TicketShare/ClaimStaffBatch?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(sessionKey || ''), {})
}
const getMiniShareBatchPromise = function (batchId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'TicketShare/GetMiniShareBatch'
    + '?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const claimMiniSharedTicketPromise = function (batchId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'TicketShare/ClaimMiniSharedTicket'
    + '?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const claimMiniQrCodeTicketPromise = function (batchId, sessionKey) {
  return util.performWebRequest(app.globalData.requestPrefix + 'TicketShare/ClaimMiniQrCodeTicket'
    + '?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(sessionKey || ''), null)
}
const generateMiniTicketPosterPromise = function (batchId, sessionKey, envVersion) {
  return util.performWebRequest(app.globalData.requestPrefix + 'TicketPoster/GenerateMini'
    + '?batchId=' + batchId + '&sessionKey=' + encodeURIComponent(sessionKey || '')
    + '&envVersion=' + encodeURIComponent(envVersion || 'release'), null)
}
// 商品选择器。只列与模板同业务线的商品——业务线取自 category.biz_type（不是 product.type）。
// bizType 必传，服务端没有它会直接拒（否则会把 596 条雪票和别的业务线商品一股脑列出来）。
const getTicketRuleProductOptionsPromise = function (bizType, keyword, sessionKey) {
  var url = app.globalData.requestPrefix + 'TicketTemplateAdmin/GetProductOptionsByStaff?sessionKey=' + sessionKey
    + '&bizType=' + encodeURIComponent(bizType || '')
  if (keyword) { url += '&keyword=' + encodeURIComponent(keyword) }
  return util.performWebRequest(url, null)
}

// 修改季卡绑定的装备类型/品牌/长度（管理后台 staff≥200）。
// 三项要么全填、要么全空（全空 = 退回未开卡，下次养护重新绑），服务端会拒绝残缺绑定
const updatePunchCardEquipByStaffPromise = function (cardId, equipType, brand, scale, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/UpdatePunchCardEquipByStaff/' + cardId
    + '?sessionKey=' + sessionKey
    + '&equipType=' + encodeURIComponent(equipType || '')
    + '&brand=' + encodeURIComponent(brand || '') + '&scale=' + encodeURIComponent(scale || '')
  return util.performWebRequest(url, null)
}
// 次卡使用明细（店员侧，会员详情页用）：按 staff 权限放行，不校验"卡是我的"，且不下发退款判定。
// 展示口径与顾客侧同源（服务端 BuildPunchCardUsageView）
const getPunchCardUsagesByStaffPromise = function (cardId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/GetPunchCardUsagesByStaff?cardId=' + cardId + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 我的次卡·使用明细：某张卡被哪些订单核销过、每单核销几次（服务端按 order_id 汇总并校验卡归属本人）。
// 同时返回 refund 判定（能不能自助退款、退多少、不能退的原因），前端不自己拼这套规则。
const getMyPunchCardUsagesPromise = function (cardId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/GetMyPunchCardUsages?cardId=' + cardId + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 我的次卡·自助退款：一次未核销过的卡原路退回微信/支付宝，成功后服务端置 punch_card.is_refund=1。
// 金额和可退性全部由服务端判定（与 GetMyPunchCardUsages 返回的 refund 同一份口径），前端只管发起。
// 传 {} 是为了走 POST（这个接口不读 body，退款这种有副作用的动作不该用 GET）
const refundMyPunchCardPromise = function (cardId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/RefundMyPunchCard/' + cardId + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, {})
}
// 购买次卡·试算（只读，不写库）
const preparePunchCardSalePromise = function (orderId, productId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/PreparePunchCardSale/' + orderId + '?productId=' + productId + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, null)
}
// 购买次卡·发起扫码补差价：创建 pending(valid=0) 零售行，返回 { retailId, priceDiff }
const startPunchCardSaleQrPromise = function (orderId, productId, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/StartPunchCardSaleQr/' + orderId + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, { productId: productId })
}
// 购买次卡·确认落地：settlement = { method: 'refund'|'cash'|'deposit'|'qr', retailId?, qrPaymentId?, payMethodLabel? }
const finalizePunchCardSalePromise = function (orderId, productId, settlement, sessionKey) {
  var url = app.globalData.requestPrefix + 'Rent/FinalizePunchCardSale/' + orderId + '?sessionKey=' + sessionKey
  return util.performWebRequest(url, { productId: productId, settlement: settlement })
}
// ───── 会员管理（MemberAdmin，店长/管理员 title_level≥200） ─────
// 列表搜索（分页）。filter = {name, cell, gender, bizTypes(逗号拼), tags(逗号拼)}
const searchMembersByStaffPromise = function (filter, pageIndex, pageSize, sessionKey) {
  var f = filter || {}
  var url = app.globalData.requestPrefix + 'MemberAdmin/SearchMembersByStaff?sessionKey=' + sessionKey
    + '&pageIndex=' + (pageIndex || 1) + '&pageSize=' + (pageSize || 20)
  if (f.name) { url += '&name=' + encodeURIComponent(f.name) }
  if (f.cell) { url += '&cell=' + encodeURIComponent(f.cell) }
  if (f.gender) { url += '&gender=' + encodeURIComponent(f.gender) }
  if (f.bizTypes) { url += '&bizTypes=' + encodeURIComponent(f.bizTypes) }
  if (f.tags) { url += '&tags=' + encodeURIComponent(f.tags) }
  if (f.vip) { url += '&vip=true' }   // 只看 VIP 会员：后端直接按 member.is_vip（有索引）筛
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 标签库（预设标签字典，从 DB 读）
const getTagLibraryPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GetTagLibrary?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 标签库维护：库标签 + 用量
const getTagLibraryStatsPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GetTagLibraryWithStats?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const mergeTagPresetPromise = function (from, to, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/MergeTagPreset?sessionKey=' + sessionKey
    + '&from=' + encodeURIComponent(from) + '&to=' + encodeURIComponent(to)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const deleteTagPresetPromise = function (tag, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/DeleteTagPreset?sessionKey=' + sessionKey
    + '&tag=' + encodeURIComponent(tag)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const addTagPresetPromise = function (tag, groupName, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/AddTagPreset?sessionKey=' + sessionKey
    + '&tag=' + encodeURIComponent(tag)
  if (groupName) { url += '&groupName=' + encodeURIComponent(groupName) }
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 修改会员资料（姓名/性别/手机号）。body = { memberId, realName, gender, cell }
const updateMemberProfilePromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/UpdateMemberProfile?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, body).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const getMemberDetailByStaffPromise = function (memberId, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GetMemberDetailByStaff/' + memberId + '?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const addMemberTagPromise = function (memberId, tag, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/AddMemberTag?sessionKey=' + sessionKey
    + '&memberId=' + memberId + '&tag=' + encodeURIComponent(tag)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const removeMemberTagPromise = function (memberId, tag, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/RemoveMemberTag?sessionKey=' + sessionKey
    + '&memberId=' + memberId + '&tag=' + encodeURIComponent(tag)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 设置 / 取消 VIP（member.is_vip 字段，不是标签）。返回 { isVip }
const setMemberVipPromise = function (memberId, vip, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/SetMemberVip?sessionKey=' + sessionKey
    + '&memberId=' + memberId + '&vip=' + (vip ? 'true' : 'false')
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 手机号注册会员。body = { cell, realName, gender }；返回 { exists, id, name, ... }
const registerMemberByPhonePromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/RegisterMemberByPhone?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, body).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 充值储值。body = { memberId, depositType('C'), amount }
const chargeMemberDepositPromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/ChargeMemberDeposit?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, body).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 发次卡。body = { memberId, bizType, cardName, total }
const grantPunchCardPromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GrantPunchCard?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, body).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const getPunchCardPresetsPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GetPunchCardPresets?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 发券。body = { memberId, templateId, count }
const grantCouponPromise = function (body, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GrantCoupon?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, body).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
const getCouponTemplatesPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GetCouponTemplates?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 储值账户管理列表：按手机号搜会员分组返回名下储值账户 { items, total }
const searchDepositAccountsByStaffPromise = function (cell, pageIndex, pageSize, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/SearchDepositAccountsByStaff?sessionKey=' + sessionKey
    + '&pageIndex=' + pageIndex + '&pageSize=' + pageSize
  if (cell) url += '&cell=' + encodeURIComponent(cell)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 储值账户详情：{ account, balances }（充值行带 bizType/bizId/memo，消费行带 orderCode）
const getDepositAccountDetailByStaffPromise = function (accountId, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GetDepositAccountDetailByStaff?sessionKey=' + sessionKey
    + '&accountId=' + accountId
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 会员资产速览（开单页会员条）：{ depositTotal, points, punchRemaining }，店员级 100 可读
const getMemberAssetsByStaffPromise = function (memberId, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/GetMemberAssetsByStaff?sessionKey=' + sessionKey
    + '&memberId=' + memberId
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}
// 会员合并：source 的订单/储值/龙珠/次卡/优惠券 全部迁到 target，source 失效（is_merge=1）
const mergeMemberByStaffPromise = function (sourceMemberId, targetMemberId, sessionKey) {
  var url = app.globalData.requestPrefix + 'MemberAdmin/MergeMemberByStaff?sessionKey=' + sessionKey
    + '&sourceMemberId=' + sourceMemberId + '&targetMemberId=' + targetMemberId
  return new Promise(function (resolve, reject) {
    util.performWebRequest(url, null).then(function (r) { resolve(r) }).catch(function (e) { reject(e) })
  })
}

const getMemberTicketsPromise = function (memberId, bizType, canUse, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'Ticket/GetMemberTicketsByStaff/' + memberId + '?sessionKey=' + sessionKey
  if (bizType != null) {
    getUrl += '&bizType=' + bizType
  }
  if (canUse != null) {
    getUrl += '&canUse=' + canUse
  }
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (tickets) {
      resolve(tickets)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 养护服务费服务端计算（真理之源，与 PlaceCareOrder 同一套定价）。
// req 为当前界面全量状态：{ shop, memberId, deriveServices, changedField, care }
// （care 含装备信息/服务项/券码/use_card/card_id/card_name/附加费/减免——
//   卡选择跟着单件装备走、只在 care 内；每次界面操作都整包提交；
//   changedField=本次改动字段名，服务联动（如开热蜡带刮蜡）由服务端按它判定）
// 返回 { commonCharge, ticketDiscount, care }：care 是联动/推导后的完整对象，前端以它回填
const calcCareChargePromise = function (req, sessionKey) {
  var postUrl = app.globalData.requestPrefix + 'Care/CalcCareCharge?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    util.performWebRequest(postUrl, req).then(function (res) {
      resolve(res)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 会员名下各类卡（次卡/季卡），staff≥100；bizType（养护/租赁）按业务线过滤，不传返回全部
const getMemberCardsPromise = function (memberId, bizType, sessionKey) {
  var getUrl = app.globalData.requestPrefix + 'MemberAdmin/GetMemberCardsByStaff?memberId=' + memberId + '&sessionKey=' + sessionKey
  if (bizType != null) {
    getUrl += '&bizType=' + bizType
  }
  return new Promise(function (resolve, reject) {
    util.performWebRequest(getUrl, null).then(function (cards) {
      resolve(cards)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getUnreturnedRentItemPromise = function (shop, sessionKey){

  var getUrl = app.globalData.requestPrefix + 'Rent/GetUnReturnedRentItemsByStaff?sessionKey=' + sessionKey
  if (shop!=null){
    getUrl = app.globalData.requestPrefix + 'Rent/GetUnReturnedRentItemsByStaff?shop=' + encodeURIComponent(shop) + '&sessionKey=' + sessionKey
  }
  return new Promise(function (resolve, reject){
    util.performWebRequest(getUrl, null).then(function (rentItems){
      resolve(rentItems)
    }).catch(function (exp){
      reject(exp)
    })
  })
}
// 养护已生效订单中所有"未发板"的装备（顾客送来养护、还没取走），一件装备一条，服务端内存分页
const getUnpickedCareItemsByStaffPromise = function (shop, equipment, brand, cell, isTest, isSummerCare, sortOrder, sessionKey, pageIndex, pageSize) {
  var qUrl = app.globalData.requestPrefix + 'Care/GetUnpickedCareItemsByStaff?sessionKey=' + sessionKey
  if (shop != null) { qUrl += '&shop=' + encodeURIComponent(shop) }
  if (equipment != null) { qUrl += '&equipment=' + encodeURIComponent(equipment) }
  if (brand != null && brand != '') { qUrl += '&brand=' + encodeURIComponent(brand) }
  if (cell != null && cell != '') { qUrl += '&cell=' + cell }
  if (isTest != null) { qUrl += '&isTest=' + isTest }
  if (isSummerCare != null) { qUrl += '&isSummerCare=' + isSummerCare }
  if (sortOrder != null) { qUrl += '&sortOrder=' + encodeURIComponent(sortOrder) }
  qUrl += '&pageIndex=' + (pageIndex || 1) + '&pageSize=' + (pageSize || 10)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(qUrl, null).then(function (result) {
      resolve(result)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
const getIncompleteCareItemsByStaffPromise = function (shop, equipment, brand, cell, isTest, isSummerCare, sortOrder, startDate, endDate, sessionKey, pageIndex, pageSize) {
  var qUrl = app.globalData.requestPrefix + 'Care/GetIncompleteCareItemsByStaff?sessionKey=' + sessionKey
  if (shop != null) { qUrl += '&shop=' + encodeURIComponent(shop) }
  if (equipment != null) { qUrl += '&equipment=' + encodeURIComponent(equipment) }
  if (brand != null && brand != '') { qUrl += '&brand=' + encodeURIComponent(brand) }
  if (cell != null && cell != '') { qUrl += '&cell=' + cell }
  if (isTest != null) { qUrl += '&isTest=' + isTest }
  if (isSummerCare != null) { qUrl += '&isSummerCare=' + isSummerCare }
  if (sortOrder != null) { qUrl += '&sortOrder=' + encodeURIComponent(sortOrder) }
  if (startDate != null) { qUrl += '&startDate=' + encodeURIComponent(util.formatDate(new Date(startDate))) }
  if (endDate != null) { qUrl += '&endDate=' + encodeURIComponent(util.formatDate(new Date(endDate))) }
  qUrl += '&pageIndex=' + (pageIndex || 1) + '&pageSize=' + (pageSize || 10)
  return new Promise(function (resolve, reject) {
    util.performWebRequest(qUrl, null).then(function (result) {
      resolve(result)
    }).catch(function (exp) {
      reject(exp)
    })
  })
}
// 日养护工作列表：某一天雪板的进出统计和各工序完成数（后端 CareWorkload/GetDailyWorkloadByStaff）。
// date：yyyy-MM-dd，不传 = 今天；shop：门店名，不传 = 全部门店
const getCareDailyWorkloadPromise = function (date, shop, sessionKey) {
  var qUrl = app.globalData.requestPrefix + 'CareWorkload/GetDailyWorkloadByStaff?sessionKey=' + sessionKey
  if (date != null && date !== '') { qUrl += '&date=' + encodeURIComponent(date) }
  if (shop != null && shop !== '') { qUrl += '&shop=' + encodeURIComponent(shop) }
  return util.performWebRequest(qUrl, null)
}
// 日养护工作列表里某个数的明细（后端 CareWorkload/GetDailyWorkloadItemsByStaff）。
// metric：initialPending / added / completed / pending / idlePending / worked，或工序 edge / wax / scrape / patchBottom / repair；
// staffId 只对工序有效（只看这个人完成的，0 = 没记录完成人），不传 = 不限
const getCareDailyWorkloadItemsPromise = function (date, shop, metric, staffId, sessionKey) {
  var qUrl = app.globalData.requestPrefix + 'CareWorkload/GetDailyWorkloadItemsByStaff?sessionKey=' + sessionKey + '&metric=' + encodeURIComponent(metric)
  if (date != null && date !== '') { qUrl += '&date=' + encodeURIComponent(date) }
  if (shop != null && shop !== '') { qUrl += '&shop=' + encodeURIComponent(shop) }
  if (staffId != null && staffId !== '') { qUrl += '&staffId=' + encodeURIComponent(staffId) }
  return util.performWebRequest(qUrl, null)
}
const queryRentItemChangeCompatibleCategory = function (categoryId){
  var getUrl = app.globalData.requestPrefix + 'Rent/QueryChangeCompatibleCategory/' + categoryId.toString()
  return util.performWebRequest(getUrl, null)
}
const updateRentPackageCategoryPromise = function(packageId, packageCategories, sessionKey){
  var updateUrl = app.globalData.requestPrefix + 'Rent/UpdatePackageRentItemCategories/' + packageId.toString() + '?sessionKey=' + sessionKey
  return util.performWebRequest(updateUrl, packageCategories)
}
// ====== 食材过期提醒（mat_expire，FnbMaterialController）======
// 鉴权：小程序自身 sessionKey（后端 _requireStaff 已支持 wechat_mini_openid 会话回退）

// GET GetBatches — 全量有效批次 + 服务器今日日期字符串（状态派生必须用这个 today，不能用设备本地日期）
const getMatExpireBatchesPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'FnbMaterial/GetBatches?sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}

// POST SaveBatch — 新增(batch.id===0)/编辑(batch.id>0)。字段名须与后端属性名一致（下划线，非驼峰）：
// name/batch_no/produce_date/shelf_life_value/shelf_life_unit/expire_date/warn_days/image_ids
const saveMatExpireBatchPromise = function (batch, sessionKey) {
  var url = app.globalData.requestPrefix + 'FnbMaterial/SaveBatch?sessionKey=' + sessionKey
  return util.performWebRequest(url, batch)
}

// GET DisposeBatch — action='用完'|'报废'，幂等（已处置直接返回当前行）
const disposeMatExpireBatchPromise = function (id, action, sessionKey) {
  var url = app.globalData.requestPrefix + 'FnbMaterial/DisposeBatch?id=' + id
    + '&action=' + encodeURIComponent(action) + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}

// GET DeleteBatch — 软删（valid=false），无恢复入口，调用前必须先二次确认
const deleteMatExpireBatchPromise = function (id, sessionKey) {
  var url = app.globalData.requestPrefix + 'FnbMaterial/DeleteBatch?id=' + id + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}

// GET GenBatchNo — 生成参考批次号 B{yyMMdd}-{当日已发数+1}，仅参考不保证并发唯一
const genMatExpireBatchNoPromise = function (sessionKey) {
  var url = app.globalData.requestPrefix + 'FnbMaterial/GenBatchNo?sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}

// GET GetImages — 按逗号分隔的 upload_file.id 列表批量取图片路径，编辑页回显 image_ids 用
const getMatExpireImagesPromise = function (ids, sessionKey) {
  var url = app.globalData.requestPrefix + 'FnbMaterial/GetImages?ids=' + encodeURIComponent(ids)
    + '&sessionKey=' + sessionKey
  return util.performWebRequest(url, undefined)
}

// POST OcrScanName — imageBase64 为 JPEG base64（不带 data: 前缀；wx.getFileSystemManager()
// .readFileSync(path,'base64') 的返回值本身不带前缀，直接传即可）。一次响应覆盖四种扫描用途：
// { candidates:[{text,height}], dates:[...], expireDates:[...], shelfLives:[{value,unit}] }
const ocrScanMatExpirePromise = function (imageBase64, sessionKey) {
  var url = app.globalData.requestPrefix + 'FnbMaterial/OcrScanName?sessionKey=' + sessionKey
  return util.performWebRequest(url, { image: imageBase64 })
}

// POST UploadPhoto (multipart) — 现场照片直传 FnbMaterial/UploadPhoto（不是通用 UploadFile/
// UploadFileWithThumb！本功能专属接口，落库 purpose="食材批次"，直接返 {id,file_path_name} 可用于
// image_ids，无需二段缩略图上传）。
// ⚠️ 返回体是标准 ApiResult 信封（有 code/message/data），必须先判 code 再取 .data，不能照抄
// uploadFilePromise 直接把 JSON.parse 结果当裸对象用。wx.uploadFile 对任意 HTTP 状态码都会触发
// success 回调，必须手动判断 res.statusCode 落在 [200,300) 才算成功（本仓库已有过因漏判导致假成功的教训）
const uploadMatExpirePhotoPromise = function (filePath, sessionKey) {
  // 上传走 API；返回的 file_path_name 显示时拼 IMAGE_HOST
  var uploadUrl = app.globalData.requestPrefix + 'FnbMaterial/UploadPhoto?sessionKey=' + sessionKey
  return new Promise(function (resolve, reject) {
    wx.uploadFile({
      filePath: filePath,
      name: 'file',
      url: uploadUrl,
      success: (res) => {
        if (res.statusCode < 200 || res.statusCode >= 300) {
          console.warn('mat_expire upload failed http ' + res.statusCode, res.data)
          reject(res)
          return
        }
        try {
          var body = JSON.parse(res.data)
          if (body.code !== 0) {
            reject(body.message || '上传失败')
            return
          }
          resolve(body.data)
        } catch (e) {
          reject(e)
        }
      },
      fail: (res) => {
        reject(res)
      },
    })
  })
}

module.exports = {
  getMyProfilePromise,
  logNicknameClick,
  saveMyProfilePromise,
  IMAGE_HOST,
  getPackageListPromise: getPackageListPromise,
  getPackagePromise: getPackagePromise,
  searchBarCodeFuzzyPromise: searchBarCodeFuzzyPromise,
  getAllRentCategoriesPromise: getAllRentCategoriesPromise,
  getTopCategoriesPromise: getTopCategoriesPromise,
  getSubCategoriesPromise: getSubCategoriesPromise,
  getRentCategoryPromise: getRentCategoryPromise,
  verifyMemberCellPromise,
  getMemberPromise,
  getMemberByNumPromise,
  getMemberByNumSilentPromise,
  getEnumListPromise,
  getRentPriceListPromise,
  updateRentPricePromise,
  getShopByNamePromise,
  getMyTickets,
  getMyTicketsByStatePromise,
  getTicket,
  getMySharedTicketsPromise,
  getMyAcceptedTicketsPromise,
  setTicketToSharePromise,
  acceptTicketPromise,
  checkTransferFollowPromise,
  cancelShareTicketPromise,
  updateRentCategoryPromise,
  updateRentPackagePromise,
  modRentPackageCategory,
  getRentCategoryProductsPromise,
  deleteRentPackagePromise,
  getRentReceptingOrdersPromise,
  getRentReceptingOrderPromise,
  getRetailOrderByMi7CodePromise,
  getOrdersByStaffPromise,
  getRentOrdersByStaffPagedPromise,
  getOrderByStaffPromise,
  closeRentOrderByStaffPromise,
  reopenOrderByStaffPromise,
  setOrderTestByStaffPromise,
  getOrderCloseHistoryPromise,
  getAdminPageHelpPromise,
  askAdminPageHelpPromise,
  queryRentOrdersByNaturalLanguagePromise,
  askAdminAssistantPromise,
  getAdminAssistantFailure,
  isAdminAssistantStaleSessionError,
  isAdminAssistantAbortError,
  GetUnCommonPayMethodPromise,
  updateOrderPromise,
  cancelPayingPromise,
  getOrderFromPaymentByCustomer,
  getPaymentLiveStatusPromise,
  checkPayerIdentityPromise,
  verifyWechatIdentityPromise,
  getWechatVerifyStatusPromise,
  confirmPayIdentityPromise,
  updateOrderWithDetailPromise,
  getEquipBrandsPromise,
  getBrandAdminListPromise,
  renameBrandPromise,
  setBrandHiddenPromise,
  previewBrandMergePromise,
  mergeBrandPromise,
  uploadFilePromise,
  getCareOthersServicePromise,
  getMemberEquipmentsByStaffPromise,
  createMemberEquipmentByStaffPromise,
  updateMemberEquipmentByStaffPromise,
  deleteMemberEquipmentByStaffPromise,
  mergeMemberEquipmentByStaffPromise,
  getMemberEquipmentHistoryByStaffPromise,
  getMemberCaredEquipmentsPromise,
  getMemberLatestSafeCheckPromise,
  getCareProductPromise,
  getRentalPromise,
  setRentItemStatsPromise,
  updateRentalDetailsPromise,
  updateRentalDayChargesPromise,
  setRentalEntertainPromise,
  refundPromise,
  careRefundApprovalRequiredPromise,
  requestCareRefundApprovalPromise,
  listCareRefundApprovalsPromise,
  approveCareRefundPromise,
  rejectCareRefundPromise,
  updateRestaurantMemoPromise,
  getRestaurantMemoHistoryPromise,
  getRestaurantLinesPromise,
  getRestaurantMeituanOrdersPromise,
  createRestaurantOnAccountConfirmPromise,
  getRestaurantOnAccountConfirmStatusPromise,
  getRestaurantOnAccountConfirmByCustomerPromise,
  confirmRestaurantOnAccountByCustomerPromise,
  getRestaurantVouchersPromise,
  checkRestaurantVoucherPromise,
  redeemRestaurantVoucherPromise,
  revokeRestaurantVoucherPromise,
  deleteRestaurantLinePromise,
  setRestaurantDiscountsPromise,
  markRestaurantOrderOnAccountPromise,
  updateRentalPromise,
  updateRentalGuarantyPromise,
  updateCarePromise,
  updateCareTaskStatusPromise,
  setCareEdgeDegreePromise,
  markCareEdgeLabelPrintedPromise,
  getCareEdgeHistoryPromise,
  getCareMemoHistoryPromise,
  getOrderMemoHistoryPromise,
  createCareVerifyCodePromise,
  veriCareFinishCodePromise,
  setCarePickImagePromise,
  updateCareBrandPromise,
  addCareBrandPromise,
  createScanQrCodeByStaffPromise,
  createReceptCheckinByStaffPromise,
  getReceptCheckinByStaffPromise,
  scanReceptCheckinPromise,
  verifyReceptCheckinPhonePromise,
  getReceptCheckinByCustomerPromise,
  updateMemberInfoByStaffPromise,
  queryReceptCellPromise,
  enterReceptByPhonePromise,
  enterReceptByVipPromise,
  createCarePickByStaffPromise,
  getCarePickByStaffPromise,
  verifyCarePickPromise,
  getCarePickFoodVoucherPromise,
  getOrderFoodVoucherStatusPromise,
  getTodayAuthCellListPromise,
  giveReceptAuthPromise,
  stopScanQrCodePromise,
  getOAQrCodeUrlPromise,
  getPrinterListPromise,
  getAllPrintersPromise,
  getMyInfo,
  payWithDepositPromise,
  writeoffCareOrderPromise,
  getRentalPunchCardInfoPromise,
  getRentalBenefitQuotePromise,
  setRentalBenefitModePromise,
  commitRentalBenefitPromise,
  useRentalPunchCardPromise,
  getPunchCardProductsPromise,
  getPunchCardProductPromise,
  getAllPunchCardProductsPromise,
  getPunchCardCategoryCodePromise,
  addPunchCardProductPromise,
  modPunchCardProductPromise,
  deletePunchCardProductPromise,
  getShopListPromise,
  getProductPromise,
  getMyPunchCardsPromise,
  getMyPunchCardUsagesPromise,
  getPunchCardUsagesByStaffPromise,
  getPunchCardSalesByStaffPromise,
  searchTicketsByStaffPromise,
  searchTicketMembersByStaffPromise,
  getTicketTemplateOptionsPromise,
  getTicketIssuerOptionsPromise,
  getTicketTemplateListPromise,
  getTicketTemplateDetailPromise,
  saveTicketTemplatePromise,
  saveTicketProductRulePromise,
  deleteTicketProductRulePromise,
  getTicketRuleProductOptionsPromise,
  shareTicketTemplatePromise,
  generateTicketPosterPromise,
  createQrCodeBatchPromise,
  getOaLimitQrCodeUrlPromise,
  getMyCoachPromise,
  getMyDistributorPromise,
  getMyCoachCardsPromise,
  listUsableCoachCardsPromise,
  getShareBatchesPromise,
  revokeShareBatchPromise,
  getShareBatchPromise,
  claimSharedTicketPromise,
  setTicketToMiniSharePromise,
  acceptMiniTicketPromise,
  shareMiniTicketTemplatePromise,
  createMiniQrCodeBatchPromise,
  staffCouponTemplatesPromise,
  staffCouponBatchesPromise,
  createStaffCouponBatchPromise,
  revokeStaffCouponBatchPromise,
  deleteStaffCouponBatchPromise,
  claimStaffCouponBatchPromise,
  getMiniShareBatchPromise,
  claimMiniSharedTicketPromise,
  claimMiniQrCodeTicketPromise,
  generateMiniTicketPosterPromise,
  getCareProductsPromise,
  saveCareProductPromise,
  deleteCareProductPromise,
  getTicketDetailByStaffPromise,
  getMemberCouponsByStaffPromise,
  updatePunchCardEquipByStaffPromise,
  refundMyPunchCardPromise,
  checkMyPunchCardPurchasePromise,
  bindWechatCellPromise,
  placeMyPunchCardOrderPromise,
  getMyPunchCardOrderPromise,
  startMyPunchCardPaymentPromise,
  preparePunchCardSalePromise,
  startPunchCardSaleQrPromise,
  finalizePunchCardSalePromise,
  searchMembersByStaffPromise,
  getMemberDetailByStaffPromise,
  updateMemberProfilePromise,
  getTagLibraryPromise,
  getTagLibraryStatsPromise,
  mergeTagPresetPromise,
  deleteTagPresetPromise,
  addTagPresetPromise,
  addMemberTagPromise,
  removeMemberTagPromise,
  setMemberVipPromise,
  registerMemberByPhonePromise,
  chargeMemberDepositPromise,
  grantPunchCardPromise,
  getPunchCardPresetsPromise,
  grantCouponPromise,
  getCouponTemplatesPromise,
  mergeMemberByStaffPromise,
  getMemberAssetsByStaffPromise,
  searchDepositAccountsByStaffPromise,
  getDepositAccountDetailByStaffPromise,
  getMemberTicketsPromise,
  getMemberCardsPromise,
  calcCareChargePromise,
  getUnreturnedRentItemPromise,
  getUnpickedCareItemsByStaffPromise,
  getIncompleteCareItemsByStaffPromise,
  getCareDailyWorkloadPromise,
  getCareDailyWorkloadItemsPromise,
  queryRentItemChangeCompatibleCategory,
  updateRentPackageCategoryPromise,
  getPackageListByShopPromise,
  updateRentItemPromise,
  getMatExpireBatchesPromise,
  saveMatExpireBatchPromise,
  disposeMatExpireBatchPromise,
  deleteMatExpireBatchPromise,
  genMatExpireBatchNoPromise,
  getMatExpireImagesPromise,
  ocrScanMatExpirePromise,
  uploadMatExpirePhotoPromise
}
