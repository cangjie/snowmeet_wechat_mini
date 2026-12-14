// pages/admin/admin.js
const app = getApp()
function init(that) {
  var role = app.globalData.role
  var isSchoolStaff = false
  var isManager = false
  var isAdmin = false
  var isStaff = false
  if (app.globalData.is_manager){
    isManager = true
  }
  if (app.globalData.staff){
    role = 'staff'
    var staff = app.globalData.staff
    if (staff.title_level <= 100){
      isStaff = true
    }
    else if (staff.title_level <= 200){
      isManager = true
    }
    else {
      isAdmin = true
    }
  }
  that.setData({role: role, isManager: isManager, isAdmin: isAdmin})
}
Page({

  /**
   * Page initial data
   */
  data: {
    role: '',
    isSchoolStaff: false,
    isManager: true,
    isAdmin: false,
    
  },

  /**
   * Lifecycle function--Called when page load
   */
  onLoad: function (options) {

    var that = this
    app.loginPromiseNew.then(function(resolve) {
      init(that)
      that.setData({env: app.globalData.env, scene: app.globalData.scene})
    })

  },

  /**
   * Lifecycle function--Called when page is initially rendered
   */
  onReady: function () {

  },

  /**
   * Lifecycle function--Called when page show
   */
  onShow: function () {

  },

  /**
   * Lifecycle function--Called when page hide
   */
  onHide: function () {

  },

  /**
   * Lifecycle function--Called when page unload
   */
  onUnload: function () {

  },

  /**
   * Page event handler function--Called when user drop down
   */
  onPullDownRefresh: function () {

  },

  /**
   * Called when page reach bottom
   */
  onReachBottom: function () {

  },

  /**
   * Called when user click on the top right corner to share
   */
  onShareAppMessage: function () {

  },
  gotoScan: function(){
    wx.navigateTo({
      url: 'scan/scan',
    })
  },
  gotoInShopOrderConfirm: function() {
    wx.navigateTo({
      url: './equip_maintain/in_shop_order_confirm/in_shop_order_confirm',
    })
  },
  goToMaintainInShopQuick: function() {
    wx.navigateTo({
      url: './equip_maintain/on_site/recept',
    })
  },
  goToMaintainInShopList: function() {
    /*
    wx.navigateTo({
      url: '/pages/admin/maintain/order_list',
    })
    */
   wx.navigateTo({
     url: '/pages/admin/maintain/task_list',
   })
  },
  goToMaintainInShopQuickBatch: function(){
    wx.navigateTo({
      url: './equip_maintain/on_site/recept_batch',
    })
  },
  nav: function(e) {
    var path = '/pages/index/index'
    var id = e.currentTarget.id
    switch(id) {
      case 'trial_list':
        path = '/pages/trial/staff'
        break
      case 'expierence_admit':
        path = '/pages/admin/expierence/expierence_admit'
        break
      case 'expierence_active_list':
        path = '/pages/admin/expierence/expierence_active_list'
        break
      case 'test_upload':
        path = '/pages/test/upload/choose_video_upload'
        break
      case 'reserve_instructor':
        path = '/pages/admin/school/lesson/detail_info'
        break
      case 'reserve_instructor_list':
        path = '/pages/admin/school/lesson/lesson_list'
        break
      case 'staff_coupon_batches':
        path = '/pages/admin/ticket/staff_coupon_batches/staff_coupon_batches'
        break
      case 'ticket_template_admin':
        path = '/pages/admin/ticket/template_admin/template_admin'
        break
      case 'rent_list':
        path = 'rent/new_rent_list'
        break
      case 'cross_shop_rent_list':
        path = 'rent/new_rent_list?crossShop=1'
        break
      case 'member_list':
        path = '/pages/admin/member/member_list'
        break
      case 'rent_report':
        path = 'rent/rent_report'
        break
      case 'rent_list_cell':
        path = 'fire/fire_care_list?bizType=rent'
        break
      case 'test':
        path = '/pages/admin/recept/customer_identity'
        break 
      case'utv_race_list':
        path = '/pages/admin/utv/trip_list'
        break 
      case 'utv_reserve_list':
        path = '/pages/admin/utv/reserve_list'
        break
      case 'recept':
        path = '/pages/admin/reception/recept_scan'
        break
      case 'recept_auth':
        path = '/pages/admin/reception/recept_auth_list'
        break
      case 'recept_list':
        path = '/pages/admin/recept/recept_list'
        break
      case 'staff_account_admin':
        path = '/pages/staffadmin/list/list'
        break
      case 'coach_admin':
        path = '/pages/coach/admin/list/list'
        break
      case 'introducer_admin':
        path = '/pages/introducer/admin/list/list'
        break
      case 'share_list':
        path = '/pages/introducer/share/list/list'
        break
      case 'maintain_return':
        path = '/pages/admin/maintain/return_entry'
        break
      case 'rent_unreturned':
        path = '/pages/admin/rent/unreturned'
        break
      case 'care_unpicked':
        path = '/pages/admin/care/care_unpicked_list'
        break
      case 'care_product_admin':
        path = '/pages/admin/care/care_product_admin/care_product_admin'
        break
      case 'care_unfinished':
        path = '/pages/admin/care/care_unfinished_list'
        break
      case 'care_daily_workload':
        path = '/pages/careadmin/workload/workload'
        break
      case 'care_internal':
        path = '/pages/careadmin/internal_list/internal_list'
        break
      case 'care_brand_list':
        path = '/pages/careadmin/brand_list/brand_list'
        break
      case 'rent_search_fuzzy':
        path = '/pages/admin/rent/search_fuzzy'
        break
      case 'maintain_in_stock':
        path = '/pages/admin/maintain/maintain_in_stock'
        break
      case 'category_tree':
        path = '/pages/admin/rent/settings/category_tree'
        break
      case 'rent_package':
        //path = '/pages/admin/rent/settings/rent_package?id=1' 
        path = '/pages/admin/rent/settings/rent_package_list' 
        break
      case 'rent_product_list':
        path = '/pages/admin/rent/settings/rent_product_list'
        break
      case 'rent_product_add':
        path = '/pages/admin/rent/settings/rent_product_add'
        break
      case 'punchcard_sales':
        path = '/pages/admin/rent/punchcard_sales/punchcard_sales'
        break
      case 'punchcard_products':
        path = '/pages/admin/rent/punchcard_products/punchcard_products'
        break
      case 'wl_course_reg':
        path = '/pages/admin/school/course_reg'
        break
      case 'wl_course_list':
        path = '/pages/admin/school/course_reg_list'
        break
      case 'ziwoyou':
        path = '/pages/admin/ski_pass/common_skipass_list'
        break
      case 'skipassqr':
        path = '/pages/admin/ski_pass/reserve_qrcode'
        break
      case 'env':
        path = '/pages/admin/env'
        break
      case 'maintainSerchQuick':
        //path = '/pages/admin/maintain/search_quick'
        path = '/pages/admin/fire/fire_care_list?bizType=care'
        break
      case 'ticket_use':
        path = '/pages/admin/ticket/use_entry'
        break
      case 'coupon_admin':
        path = '/pages/admin/ticket/coupon_admin/coupon_admin'
        break
      case 'ziwoyou_order':
        path = '/pages/admin/ski_pass/dhhs_skipass_order'
        break
      case 'deposit_account_list':
        path = '/pages/admin/deposit/deposit_account_list'
        break
      case 'enterain_form':
        path = '/pages/admin/sale/enterain_form'
        break
      case 'supplement':
        path = '/pages/admin/sale/supplement'
        break
      case 'restaurant_self_pay':
        path = '/pages/restaurant/self_pay_staff/index'
        break
      case 'restaurant_order_list':
        path = '/pages/restaurant/order_list/index'
        break
      case 'restaurant_dish_stocktake':
        path = '/pages/restaurant/dish_stocktake/index'
        break
      case 'mat_expire':
        path = '/pages/fnbinv/stock/stock'
        break
      case 'rent_recepting':
        path = '/pages/admin/reception/recept_scan'
        break
      case 'careOrderList':
        path = '/pages/admin/care/care_order_list'
        break
      default:
        break
    }
    wx.navigateTo({
      url: path
    })
  },
  gotoSummerMaintain: function(e) {
    switch(e.currentTarget.id){
      case 'SummerMaintainRecept':
        wx.navigateTo({
          url: '/pages/admin/equip_maintain/summer/summer_recept',
        })
        break
      case 'SummerMaintainList':
        wx.navigateTo({
          url: '/pages/admin/equip_maintain/summer/summer_list',
        })
        break 
      default:
        break
    }
  },
  gotoSale:(e)=>{
    var navUrl = ''
    switch(e.currentTarget.id){
      case "shopSale":
        navUrl = 'sale/shop_sale_entry'
        break
      case "shopSaleList":
        //navUrl = 'sale/order_list'
        navUrl = 'retail/retail_order_list'
        break
      default:
        break
    }
    wx.navigateTo({
      url: navUrl,
    })
  },
  goToMaintainRecept(){
    wx.redirectTo({
      url: '/pages/admin/maintain/recept',
    })
  },
  reload(){
    wx.redirectTo({
      url: '/pages/admin/admin',
    })
  },
  gotoBackground(){
    wx.scanCode({
      onlyFromCamera: true,
      success:(res)=>{
        console.log(res)
        var timeStamp = res.result
        var setSessionUrl = app.globalData.requestPrefix + 'BackgroundLoginSession/SetSessionKey/' + timeStamp + '?sessionKey=' + app.globalData.sessionKey
        wx.request({
          url: setSessionUrl,
          method: 'GET',
          success:(res)=>{
            console.log(res)
          }
        })
      }
    })
  }
})
