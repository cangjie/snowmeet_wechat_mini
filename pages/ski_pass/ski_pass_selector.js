// pages/ski_pass/ski_pass_selector.js
// 雪票首页：按「时长 + 场次」分组，每组写最低价；点进去在详情页选装备和日期。
// 价格人人可看，订票也对所有人开放（2026-11-06 起；之前只有店员能订）。
const app = getApp()
const skipassGroup = require('../../utils/skipass_group.js')
const tabbar = require('../../utils/tabbar.js')
const cart = require('../../utils/skipass_cart.js')
const staffScene = require('../../utils/skipass_staff_scene.js')

function safeDecode(value) {
  try {
    return decodeURIComponent(value)
  } catch (e) {
    return value
  }
}

Page({
  data: {
    resort: '万龙',
    groups: [],
    tabs: [],
    resortArr: [],
    activeTab: 0,
    showTabs: false,
    tabIndex: tabbar.tabIndexOf(tabbar.SKIPASS_URL),
    loaded: false,
    loadFailed: false
  },

  _now() {
    return new Date()
  },

  onChange(e) {
    var that = this
    var value = Number(e.currentTarget.dataset.index)
    if (!Number.isInteger(value) || value < 0 || value >= that.data.resortArr.length || value === that.data.activeTab) return
    that.setData({ groups: [], loaded: false, activeTab: value, resort: that.data.resortArr[value] })
    that.GetData()
  },

  onLoad(options) {
    var that = this
    options = options || {}
    var resort = options.resort ? safeDecode(options.resort) : ''
    if (!resort || resort == 'undefined') {
      resort = '万龙'
    }
    that.setData({ resort })
    if (options.memberId) {
      that.setData({ memberId: options.memberId })
    }
    const staffId = staffScene.fromOptions(options) || options.staffId
    if (staffId) that.applyStaffId(staffId)
    // 扫的是教练 / 机构的订票码（scene d=）：本次订票归这位分销商，不再带员工
    const distributorId = staffScene.distributorFromOptions(options) || options.distributorId
    if (distributorId) that.applyDistributorId(distributorId)
    app.loginPromiseNew.then(function () {
      that.setData({
        tabbarItemList: app.globalData.userTabBarItem,
        canGetInfo: true,
      })
      that.getResortArr()
    })
  },

  // 已打开的小程序再次扫码时，页面可能复用；在显示时接收这次入口的员工。
  onShow() {
    const revision = app.globalData.entryRevision
    const staffId = app.globalData.skipassQrStaffId
    const distributorId = app.globalData.skipassQrDistributorId
    if ((staffId || distributorId) && this._staffEntryRevision !== revision) {
      this._staffEntryRevision = revision
      if (distributorId) this.applyDistributorId(distributorId)
      else this.applyStaffId(staffId)
    }
  },
  applyStaffId(staffId) {
    // 员工码和分销商码互斥，后扫的覆盖先扫的
    this.setData({ staffId, distributorId: '' })
    const existing = cart.load()
    if (existing.items.length) {
      const next = Object.assign({}, existing, { staffId })
      delete next.distributorId
      cart.save(next)
    }
  },
  applyDistributorId(distributorId) {
    this.setData({ distributorId: String(distributorId), staffId: '' })
    const existing = cart.load()
    if (existing.items.length) cart.save(Object.assign({}, existing, { distributorId: String(distributorId), staffId: '' }))
  },

  getResortArr() {
    var that = this
    var getUrl = 'https://' + app.globalData.domainName + '/core/SkiPass/GetResorts?sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')
    wx.request({
      url: getUrl,
      method: 'GET',
      success: (res) => {
        var resort = that.data.resort
        var resortArr = ['万龙']
        if (res.statusCode == 200 && Array.isArray(res.data)) {
          // 南山已关店（2026-09-30），小程序里的南山雪票代码已删除；服务端 GetResorts 仍会返回南山，这里剔除。
          resortArr = res.data.filter(function (r) {
            return r != '南山' && (!['富龙', '云顶', '太舞'].includes(r) || !!app.globalData.staff)
          })
        }
        // 与「我的」页的管理员入口使用同一个 staff 状态。云顶、太舞当前仅在员工端测试。
        if (app.globalData.staff && !resortArr.includes('云顶')) resortArr.push('云顶')
        if (app.globalData.staff && !resortArr.includes('太舞')) resortArr.push('太舞')
        if (resortArr.length == 0) {
          resortArr = ['万龙']
        }
        var tabs = []
        var activeTab = -1
        for (var i = 0; i < resortArr.length; i++) {
          tabs.push({ title: resortArr[i], title2: '', img: '', desc: '' })
          if (resort == resortArr[i]) {
            activeTab = i
          }
        }
        // 带着列表里没有的雪场（如旧链接里的 resort=南山）进来时，落到第一个雪场，
        // 否则会按那个雪场去查商品并走万龙的下单流程。
        if (activeTab < 0) {
          activeTab = 0
          resort = resortArr[0]
        }
        that.setData({ tabs, resortArr, activeTab, resort, showTabs: resortArr.length > 1 })
        that.GetData()
      },
      fail: () => {
        that.setData({ loaded: true, loadFailed: true })
      }
    })
  },

  GetData() {
    var that = this
    var resort = that.data.resort
    var getUrl = 'https://' + app.globalData.domainName + '/core/SkiPass/GetProductsByResort?showHidden=0&resort=' + encodeURIComponent(resort)
      + '&sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')
    wx.request({
      url: getUrl,
      method: 'GET',
      success: (res) => {
        if (that.data.resort !== resort) return
        if (res.statusCode != 200 || !Array.isArray(res.data)) {
          that.setData({ groups: [], loaded: true, loadFailed: true })
          return
        }
        var groups = skipassGroup.buildGroups(res.data, that._now()).map(function (g) {
          return { key: g.key, title: g.title, subtitle: g.subtitle, minPriceStr: g.minPriceStr }
        })
        that.setData({ groups, loaded: true, loadFailed: false })
      },
      fail: () => {
        if (that.data.resort !== resort) return
        that.setData({ groups: [], loaded: true, loadFailed: true })
      }
    })
  },

  tabSwitch: function (e) {
    wx.redirectTo({
      url: e.detail.item.pagePath
    })
  },

  gotoDetail(e) {
    var that = this
    var key = e.currentTarget.dataset.key
    var url = 'skipass_detail_new?group=' + encodeURIComponent(key) + '&resort=' + encodeURIComponent(that.data.resort)
    url += (that.data.memberId ? ('&memberId=' + that.data.memberId) : '')
    url += (that.data.staffId ? ('&staffId=' + that.data.staffId) : '')
    url += (that.data.distributorId ? ('&distributorId=' + that.data.distributorId) : '')
    wx.navigateTo({
      url: url,
    })
  },

  onShareAppMessage() {

  }
})
