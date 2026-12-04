// pages/ski_pass/skipass_detail_new.js
// 雪票详情页：首页选好「时长 + 场次」这一组，这里选装备和日期（带价格的月历，没价格的日期点不了）。
// 所有人都能订（2026-11-06 起开放，之前只有店员能订）：选日期、填游客信息、加入购物车，结算在购物车页。
const app = getApp()
const data = require('../../utils/data.js')
const util = require('../../utils/util.js')
const skipassGroup = require('../../utils/skipass_group.js')
const skipassCalendar = require('../../utils/skipass_calendar.js')
const cartUtil = require('../../utils/skipass_cart.js')
const { getNavMetrics } = require('../../utils/navbar.js')

const WEEK_DAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

// 「11月2日 周一」
function dateLabel(date) {
  var d = new Date(parseInt(date.slice(0, 4), 10), parseInt(date.slice(5, 7), 10) - 1, parseInt(date.slice(8, 10), 10))
  return (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + WEEK_DAYS[d.getDay()]
}

function safeDecode(value) {
  try {
    return decodeURIComponent(value)
  } catch (e) {
    return value
  }
}

Page({

  data: {
    // 导航栏总高度（状态栏 + 导航栏），主内容区据此留出上边距；onLoad 里按机型取实际值
    navTotalHeight: 64,
    resort: '万龙',
    loading: true,
    isStaff: false,
    hasPrice: false,
    groupTitle: '',
    gearOptions: [],
    selectedGearId: 0,
    productId: 0,
    productName: '',
    productImage: '',
    weekLabels: skipassCalendar.WEEK_LABELS,
    months: [],
    selectedDate: '',
    selectedDateText: '',
    priceStr: '',
    // 购票数量固定 1 张
    count: 1,
    summary: 0,
    summaryStr: '',
    // 游客信息（店员填）
    name: '',
    cell: '',
    nameFocused: false,
    phoneFocused: false,
    // 当前商品所属自我游账号；预存款够不够由后端在购物车结算时核对
    source: '',
    // 能不能加入购物车 = 店员 + 这一天有价格 + 这个装备已上线
    canAdd: false,
    cartCount: 0,
    // 加入购物车前的确认弹层（顾客在这里核对、修改日期和接收短信的手机号）
    showConfirm: false,
    confirmName: '',
    confirmCell: '',
    confirmPhoneLoading: false,
    confirmDateRange: [],
    confirmDateIndex: 0,
    confirmDate: '',
    confirmDateText: '',
    confirmPriceStr: ''
  },

  _now() {
    return new Date()
  },

  // 从购物车页回来时刷新右下角张数
  onShow() {
    this.setData({ cartCount: cartUtil.ticketCount(cartUtil.load()) })
  },

  onLoad(options) {
    var that = this
    options = options || {}
    that._options = options
    var resort = options.resort ? safeDecode(options.resort) : ''
    that.setData({
      navTotalHeight: getNavMetrics().totalHeight,
      resort: resort && resort != 'undefined' ? resort : '万龙',
      memberId: options.memberId,
      staffId: options.staffId,
      distributorId: options.distributorId
    })
    app.loginPromiseNew.then(function () {
      // isStaff 只用来区分文案（确认弹层标题）；顾客和店员都带出本人姓名、手机号
      that.setData({ isStaff: !!app.globalData.staff })
      that.GetRealName()
      that.loadProducts()
    })
  },

  // ========================
  // 取这个雪场全部商品，按首页同一套规则分组，打开链接指定的那一组
  // ========================
  loadProducts() {
    var that = this
    var getUrl = 'https://' + app.globalData.domainName + '/core/SkiPass/GetProductsByResort?showHidden=0&resort='
      + encodeURIComponent(that.data.resort) + '&sessionKey=' + encodeURIComponent(app.globalData.sessionKey || '')
    wx.request({
      url: getUrl,
      method: 'GET',
      success: (res) => {
        if (res.statusCode != 200 || !Array.isArray(res.data)) {
          that.showNoPrice()
          return
        }
        var groups = skipassGroup.buildGroups(res.data, that._now())
        var group = null
        var options = that._options
        if (options.group) {
          group = skipassGroup.findGroup(groups, safeDecode(options.group))
        } else if (options.id) {
          // 旧链接只带商品 id：找它所在的分组，并选中它
          group = skipassGroup.findGroupByProductId(groups, options.id)
        }
        if (!group) {
          that.showNoPrice()
          return
        }
        that.applyGroup(group, options.id)
      },
      fail: () => {
        that.showNoPrice()
      }
    })
  },

  showNoPrice() {
    this._group = null
    this._product = null
    this.setData({ loading: false, hasPrice: false, months: [], gearOptions: [], priceStr: '', summary: 0, summaryStr: util.showAmount(0) })
    this._refreshAdd()
  },

  applyGroup(group, preferProductId) {
    var that = this
    that._group = group
    // 暂未上线的装备（含雪具）不作为默认选中；整组都没上线的才退回第一个，下单会被挡住
    var selectable = group.products.filter(function (p) { return !p.comingSoon })
    var candidates = selectable.length ? selectable : group.products
    var product = candidates.find(function (p) { return String(p.id) === String(preferProductId) || (p.productIds || []).some(function (id) { return String(id) === String(preferProductId) }) }) || candidates[0]
    that.setData({
      loading: false,
      hasPrice: true,
      groupTitle: group.title,
      gearOptions: group.products.map(function (p) { return { id: p.id, label: p.gearLabel, minPriceStr: p.minPriceStr, disabled: !!p.comingSoon } })
    })
    wx.setNavigationBarTitle({ title: that.data.resort + ' ' + group.title })
    that.selectProduct(product.id, '')
  },

  // 选中某个装备（商品）：原来选的日期在新商品上还有价格就保留，否则落到它的第一个有价日期
  selectProduct(productId, keepDate) {
    var that = this
    var product = that._group.products.find(function (p) { return String(p.id) === String(productId) })
    if (!product) return
    that._product = product
    var dates = product.prices.map(function (p) { return p.date })
    var date = dates.indexOf(keepDate) >= 0 ? keepDate : dates[0]
    var productImage = 'https://mini.snowmeet.top/images/' + (product.session == '日场' ? 'skipass_day.png' : 'skipass_eve.png')
    var source = product.source || ''
    that.setData({ selectedGearId: product.id, productId: product.id, productName: product.name, productImage, source })
    that.setDate(date)
  },

  setDate(date) {
    var that = this
    var product = that._product
    var hit = product.prices.find(function (p) { return p.date === date })
    if (!hit) return
    var d = new Date(parseInt(date.slice(0, 4), 10), parseInt(date.slice(5, 7), 10) - 1, parseInt(date.slice(8, 10), 10))
    var summary = hit.price * that.data.count
    that.setData({
      productId: hit.productId || product.id,
      productName: hit.productName || product.name,
      source: hit.source || product.source || '',
      selectedDate: date,
      selectedDateText: (d.getMonth() + 1) + '月' + d.getDate() + '日 ' + WEEK_DAYS[d.getDay()],
      priceStr: skipassGroup.fmtPrice(hit.price),
      summary,
      summaryStr: util.showAmount(summary),
      months: skipassCalendar.buildMonths(product.prices, date)
    })
    that._refreshAdd()
  },

  onSelectGear(e) {
    var that = this
    var target = that._group && that._group.products.find(function (p) { return String(p.id) === String(e.currentTarget.dataset.id) })
    if (target && target.comingSoon) {
      wx.showToast({ title: skipassGroup.COMING_SOON_TEXT, icon: 'none' })
      return
    }
    that.selectProduct(e.currentTarget.dataset.id, that.data.selectedDate)
  },

  onSelectDay(e) {
    var that = this
    var date = e.currentTarget.dataset.date
    if (!that._product || !that._product.prices.some(function (p) { return p.date === date })) {
      return
    }
    that.setDate(date)
  },

  _refreshAdd() {
    var d = this.data
    var comingSoon = !!(this._product && this._product.comingSoon)
    this.setData({ canAdd: !!(d.hasPrice && !comingSoon && d.summary > 0) })
  },

  // ========================
  // 游客信息输入
  // ========================
  onNameInput(e) {
    this.data.name = e.detail.value
  },

  onPhoneInput(e) {
    this.data.cell = e.detail.value
  },

  GetRealName() {
    var that = this
    data.getMyInfo(app.globalData.sessionKey).then(function (info) {
      info = info || {}
      that.setData({ name: info.real_name || '', cell: info.cell || '' })
    })
  },

  getCell(e) {
    var that = this
    var url = 'https://' + app.globalData.domainName + '/core/MiniAppUser/UpdateWechatMemberCell?sessionKey=' + encodeURIComponent(app.globalData.sessionKey) + '&encData=' + encodeURIComponent(e.detail.encryptedData) + '&iv=' + encodeURIComponent(e.detail.iv)
    wx.request({
      url: url,
      method: 'GET',
      success: (res) => {
        if (res.statusCode != 200) {
          return
        }
        var member = res.data
        that.setData({ cell: member.currentCell })
      }
    })
  },

  // ========================
  // 加入购物车：票种 + 游玩日期 + 接收短信的手机号；相同的合并成一条，结算在购物车页
  // ========================
  onAddToCart() {
    var that = this
    if (!that.data.canAdd) {
      wx.showToast({ title: that.data.hasPrice ? '该装备暂不能订票' : '该日期暂无价格', icon: 'none' })
      return
    }
    // 打开确认弹层：确认游玩日期、接收订票短信的手机号（店员订票时和顾客当面确认），要改就直接在弹层里改，
    // 金额跟着日期变；确认后才真的加入购物车
    var options = that._product.prices.map(function (p) { return { date: p.date, price: p.price } })
    var idx = options.findIndex(function (o) { return o.date === that.data.selectedDate })
    if (idx < 0) {
      wx.showToast({ title: '该日期暂无价格', icon: 'none' })
      return
    }
    that._confirmOptions = options
    that.setData({
      showConfirm: true,
      confirmName: (that.data.name || '').trim(),
      confirmCell: (that.data.cell || '').trim(),
      confirmDateRange: options.map(function (o) { return dateLabel(o.date) + '  ' + cartUtil.fmtMoney(o.price) }),
      confirmDateIndex: idx,
      confirmDate: options[idx].date,
      confirmDateText: dateLabel(options[idx].date),
      confirmPriceStr: cartUtil.fmtMoney(options[idx].price)
    })
  },

  onConfirmNameInput(e) {
    this.setData({ confirmName: e.detail.value })
  },

  onConfirmCellInput(e) {
    this.setData({ confirmCell: e.detail.value })
  },

  onConfirmGetCell(e) {
    const detail = e && e.detail
    if (!detail || detail.errMsg !== 'getPhoneNumber:ok') return
    if (!detail.encryptedData || !detail.iv) {
      wx.showToast({ title: '获取失败，请手动输入手机号', icon: 'none' })
      return
    }
    if (this.data.confirmPhoneLoading) return
    this.setData({ confirmPhoneLoading: true })
    const url = 'https://' + app.globalData.domainName + '/core/MiniAppUser/UpdateWechatMemberCell?sessionKey='
      + encodeURIComponent(app.globalData.sessionKey) + '&encData=' + encodeURIComponent(detail.encryptedData) + '&iv=' + encodeURIComponent(detail.iv)
    wx.request({
      url: url,
      method: 'GET',
      success: (res) => {
        const cell = res && res.data && res.data.currentCell
        if (res.statusCode !== 200 || typeof cell !== 'string' || !/^1[3-9]\d{9}$/.test(cell.trim())) {
          wx.showToast({ title: '获取失败，请手动输入手机号', icon: 'none' })
          return
        }
        this.setData({ confirmCell: cell.trim() })
      },
      fail: () => wx.showToast({ title: '获取失败，请手动输入手机号', icon: 'none' }),
      complete: () => this.setData({ confirmPhoneLoading: false })
    })
  },

  // 弹层里改日期：这个票种有价格的日期下拉选，应付金额换成新日期的价格
  onConfirmDateChange(e) {
    var idx = Number(e.detail.value)
    var opt = this._confirmOptions && this._confirmOptions[idx]
    if (!opt) return
    this.setData({
      confirmDateIndex: idx,
      confirmDate: opt.date,
      confirmDateText: dateLabel(opt.date),
      confirmPriceStr: cartUtil.fmtMoney(opt.price)
    })
  },

  onCloseConfirm() {
    this.setData({ showConfirm: false })
  },

  onConfirmAdd() {
    var that = this
    var name = (that.data.confirmName || '').trim()
    var cell = (that.data.confirmCell || '').trim()
    if (!name) {
      wx.showToast({ title: '请填写姓名', icon: 'none' })
      return
    }
    if (!/^1[3-9]\d{9}$/.test(cell)) {
      wx.showToast({ title: '请填写正确的手机号', icon: 'none' })
      return
    }
    var opt = that._confirmOptions && that._confirmOptions[that.data.confirmDateIndex]
    if (!opt) {
      wx.showToast({ title: '该日期暂无价格', icon: 'none' })
      return
    }
    // 弹层里改过的姓名、手机号、日期，回写到页面，下一张默认就是这些
    that.setData({ showConfirm: false, name: name, cell: cell })
    if (opt.date !== that.data.selectedDate) {
      that.setDate(opt.date)
    }
    that._addToCart(name, cell, opt.date, opt.price)
  },

  _addToCart(name, cell, date, price) {
    var that = this
    var result = cartUtil.addItem(cartUtil.load(), {
      productId: that.data.productId,
      title: that.data.productName,
      date: date,
      cell: cell,
      name: name,
      price: price,
      source: that.data.source,
      resort: that.data.resort,
      staffId: that.data.staffId,
      distributorId: that.data.distributorId
    }, 1)
    if (result.error) {
      wx.showToast({ title: result.error, icon: 'none' })
      return
    }
    cartUtil.save(result.cart)
    that.setData({ cartCount: cartUtil.ticketCount(result.cart) })
    // 加入后直接进购物车页，店员可以继续选票（购物车页有「继续选票」）或去结算
    wx.navigateTo({ url: '/pages/ski_pass/skipass_cart' })
  },

  onOpenCart() {
    wx.navigateTo({ url: '/pages/ski_pass/skipass_cart' })
  }
})
