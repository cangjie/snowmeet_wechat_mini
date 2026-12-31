import fuiConfig from './components/firstui/fui-config/index'
var util = require('./utils/util.js')
var authSession = require('./utils/authSession.js')
var tabbar = require('./utils/tabbar.js')
var autoRelogin = require('./utils/auto_relogin.js')

function containsChinese(str) {
  return /[\u4e00-\u9fff]/.test(str)
}

function tryDecodeChinese(str) {
  if (typeof str !== 'string' || str.indexOf('%') < 0) {
    return str
  }
  try {
    var decoded = decodeURIComponent(str)
    return containsChinese(decoded) ? decoded : str
  }
  catch (e) {
    return str
  }
}

function decodeChineseInPostData(data) {
  if (data == null || data == undefined) {
    return data
  }
  if (Array.isArray(data)) {
    return data.map(function (item) {
      return decodeChineseInPostData(item)
    })
  }
  if (typeof data === 'object') {
    var out = {}
    Object.keys(data).forEach(function (key) {
      out[key] = decodeChineseInPostData(data[key])
    })
    return out
  }
  if (typeof data === 'string') {
    return tryDecodeChinese(data)
  }
  return data
}

function resolveUiProfile(windowWidth) {
  var width = Number(windowWidth || 0)
  var isCompact = width > 0 && width <= 375
  return {
    windowWidth: width,
    isCompact: isCompact,
    fontScale: isCompact ? 0.92 : 1,
  }
}

function patchWxRequestPostDataDecoder() {
  if (wx.__snowmeetPostDataDecodedPatched) {
    return
  }
  // 登录过期时自动重新登录再重发，见 utils/auto_relogin.js
  var nativeRequest = wx.request
  var rawRequest = autoRelogin.wrap(function (options) { return nativeRequest.call(wx, options) }, getApp)
  wx.request = function (options) {
    try {
      if (options && typeof options === 'object') {
        var method = (options.method || 'GET').toUpperCase()
        if (method === 'POST' && options.data != null) {
          options.data = decodeChineseInPostData(options.data)
        }
      }
    }
    catch (e) {
      console.warn('patch wx.request decode post data fail', e)
    }
    return rawRequest.call(wx, options)
  }
  wx.__snowmeetPostDataDecodedPatched = true
}

const LOGIN_REASON_MAX = 100

// 把各种拒绝值（字符串、HTTP 状态码、wx 错误对象、Error）整理成一段不超过 100 字的文字。
function loginFailureText(err) {
  var text = ''
  if (typeof err === 'string') text = err
  else if (typeof err === 'number') text = 'HTTP ' + err
  else if (err) text = err.message || err.errMsg || ''
  return String(text).trim().slice(0, LOGIN_REASON_MAX)
}

// 登录失败原因留一份到微信实时日志（小程序后台「开发管理 → 运维中心 → 实时日志」可查）。
// 附上当时的网络类型；基础库不支持实时日志时直接略过，不影响登录失败的处理。
function reportLoginFailure(stage, message) {
  try {
    if (typeof wx.getRealtimeLogManager !== 'function') return
    const logger = wx.getRealtimeLogManager()
    const write = function (networkType) {
      logger.error('login failed', { stage: stage, message: message, networkType: networkType })
    }
    if (typeof wx.getNetworkType !== 'function') {
      write('')
      return
    }
    wx.getNetworkType({
      success: function (res) { write((res && res.networkType) || '') },
      fail: function () { write('') }
    })
  } catch (e) {
    console.warn('report login failure fail', e)
  }
}

// 环境（域名）：开发版、体验版可以在「我的 → 选择环境」里切换，选的域名存在 USER_DATA_PATH/domain.txt，启动时读回来，API 前缀跟着变。
// 正式版永远用线上域名，不看这个文件。只认线上域名和本机（localhost / 127.0.0.1 带端口，给本地测试后端用）；
// 文件里是别的（比如已经注销的旧测试域名）一律当没选，回到线上域名。
const DEFAULT_DOMAIN = 'mini.snowmeet.top'
const ALLOWED_DOMAIN = /^(mini\.snowmeet\.top|localhost:\d{2,5}|127\.0\.0\.1:\d{2,5})$/

// 保持启动时立即登录；需身份的页面可通过 retryLogin 重新发起同一流程。
// 失败时 resolve 的结果带 stage（wx_login / member_login / no_session / after_login）和 reason，页面可直接显示。
function startLogin() {
  return new Promise(function (resolve) {
    function failLogin(stage, err) {
      console.warn('Login failed, resolving with empty session', stage, err)
      authSession.resetAuthenticationState(getApp())
      const message = loginFailureText(err)
      reportLoginFailure(stage, message)
      resolve({
        authenticated: false,
        message: message || '微信登录失败',
        stage: stage,
        reason: message ? stage + ': ' + message : stage
      })
    }

    console.log('start to log in.')
    wx.login({
      success: (res) => {
        const app = getApp()
        if (util.referStafffId) {
          app.globalData.referStaffId = util.referStafffId
        }
        const env = wx.getAccountInfoSync()
        app.globalData.env = env.miniProgram.envVersion
        if (!app.globalData.env || app.globalData.env == '') {
          app.globalData.env = 'trial'
        }

        // 登录请求发出之前先应用选好的环境（开发版、体验版）；正式版和没选过的都是线上域名。
        if (typeof app.getDomain === 'function') app.getDomain()
        console.log('weixin log in success.', res)
        var url = 'https://' + app.globalData.domainName + '/api/MiniAppHelper/MemberLogin?code=' + res.code + '&openIdType=' + encodeURIComponent('wechat_mini_openid')
        util.performWebRequest(url, undefined).then(function (session) {
          if (!session || typeof session.session_key !== 'string' || !session.session_key.trim()) {
            failLogin('no_session', '未获取到有效微信会话')
            return
          }
          app.globalData.sessionKey = encodeURIComponent(session.session_key)
          app.globalData.member = session.member
          app.globalData.staff = session.staff
          // 教练信息（不是教练为空）。教练中心、「我的」页入口用；管理员中途添加的教练在页面显示时再调 GetMyCoach 刷新
          app.globalData.coach = session.coach || null
          app.globalData.deviceInfo = wx.getDeviceInfo()
          app.globalData.windowInfo = wx.getWindowInfo()
          app.globalData.appBaseInfo = wx.getAppBaseInfo()
          app.globalData.uiProfile = resolveUiProfile(app.globalData.windowInfo && app.globalData.windowInfo.windowWidth)
          wx.getSystemInfoAsync({
            success: (res) => {
              app.globalData.systemInfo = res
              app.globalData.uiProfile = resolveUiProfile(res && res.windowWidth)
              const env = wx.getAccountInfoSync()
              app.globalData.env = env.miniProgram.envVersion
            },
            fail: (res) => {
              console.log('get sys info fail, try sync', res)
              try {
                app.globalData.systemInfo = wx.getSystemInfoSync()
                app.globalData.uiProfile = resolveUiProfile(app.globalData.systemInfo && app.globalData.systemInfo.windowWidth)
              }
              catch (err) {
                console.log('get sys info sync fail', err)
              }
            },
            complete: () => {
              console.log('global data', app.globalData)
              resolve({ authenticated: true })
              console.log('env', env)
            }
          })
        }, function (err) {
          // 请求没成功（网络、状态码、服务端报错）
          failLogin('member_login', err)
        }).catch(function (err) {
          // 拿到会话后的本地处理抛了异常
          failLogin('after_login', err)
        })
      },
      // 登录失败也要结束等待，避免所有依赖 loginPromiseNew 的页面永久卡住。
      fail: function (err) { failLogin('wx_login', err) }
    })
  })
}

// 店员进入小程序后，第一次落在首页或雪票选购页时自动进管理员菜单；落在其他页面
// （扫码、分享、付款等指定页面）不适用，不分冷热启动、不分场景。
const skipassStaffScene = require('./utils/skipass_staff_scene.js')
const ENTRY_PATHS = ['pages/index/index', 'pages/ski_pass/ski_pass_selector']
const ADMIN_URL = '/pages/admin/admin'

function isEntryPath(path) {
  return typeof path === 'string' && ENTRY_PATHS.indexOf(path.replace(/^\//, '')) >= 0
}

function currentRoute() {
  if (typeof getCurrentPages !== 'function') return ''
  const pages = getCurrentPages()
  const page = pages && pages[pages.length - 1]
  return page && page.route ? '/' + page.route : ''
}

// 入口分流，首页冷启动（fromIndex）和后台重新进入共用。
// 「入口」指一次进入小程序：冷启动一次，每次从后台重新进入再算一次，用 entryRevision 区分。
// 同一入口里店员只自动进一次管理员菜单（entryHandledRevision），之后从菜单打开业务页、返回菜单、
// 主动回首页都不会再被弹回后台；回首页的普通落点见 utils/tabbar.js 的 customerLandingUrl（次卡隐藏期间是雪票页）。
// 入口落点 entryPath 取自 onLaunch / onShow 的 res.path。
function routeEntry(options, appRef) {
  const app = appRef || getApp()
  const fromIndex = !!(options && options.fromIndex)
  const revision = app.globalData.entryRevision
  return app.loginPromiseNew.then(function () {
    // 登录期间又换了入口（切后台、重新进入），这次结果作废
    if (revision !== app.globalData.entryRevision) return 'stale'
    const route = currentRoute()
    let target = ''
    if (app.globalData.staff
      && !app.globalData.skipassQrEntry
      && isEntryPath(app.globalData.entryPath)
      && app.globalData.entryHandledRevision !== revision) {
      app.globalData.entryHandledRevision = revision
      // 本次入口已经在管理员页，视为已处理，不重复跳
      if (route === ADMIN_URL) return 'stay'
      target = ADMIN_URL
    }
    else if (fromIndex) {
      target = tabbar.customerLandingUrl()
    }
    if (!target) return 'stay'
    if (app.globalData.entryNavigating) return 'busy'
    app.globalData.entryNavigating = true
    // 冷启动时首页是唯一页面，redirectTo 即可；后台重新进入时页面栈里可能有业务页，用 reLaunch 清栈
    const navigate = fromIndex ? wx.redirectTo : wx.reLaunch
    navigate.call(wx, {
      url: target,
      complete: function () {
        app.globalData.entryNavigating = false
      },
      fail: function (err) {
        console.warn('entry route fail', { scene: app.globalData.scene, target: target, errMsg: err && err.errMsg })
        // 跳转没成功，撤回本次已处理标记，允许下一次重试
        if (target === ADMIN_URL && app.globalData.entryRevision === revision) {
          app.globalData.entryHandledRevision = 0
        }
      }
    })
    return target === ADMIN_URL ? 'admin' : 'landing'
  })
}

App({
  routeEntry: routeEntry,

  onLaunch: function (res) {
    if (typeof this.getDomain === 'function') this.getDomain()   // 先应用选好的环境，再有任何请求
    patchWxRequestPostDataDecoder()
    wx.$fui = fuiConfig

    const updateManager = wx.getUpdateManager()
    this.globalData.scene = res.scene
    this.globalData.entryRevision = 1
    this.globalData.entryPath = res.path
    this.globalData.skipassQrStaffId = res.path && res.path.replace(/^\//, '') === 'pages/ski_pass/ski_pass_selector' ? skipassStaffScene.fromOptions(res.query) : ''
    this.globalData.skipassQrDistributorId = res.path && res.path.replace(/^\//, '') === 'pages/ski_pass/ski_pass_selector' ? skipassStaffScene.distributorFromOptions(res.query) : ''
    this.globalData.skipassQrEntry = !!(this.globalData.skipassQrStaffId || this.globalData.skipassQrDistributorId)
    if (isEntryPath(res.path) && res.path.replace(/^\//, '') !== 'pages/index/index') {
      routeEntry({ fromIndex: false }, this)
    }
    updateManager.onCheckForUpdate(function (res) {
      // 请求完新版本信息的回调
      console.log(res.hasUpdate)
    })
    updateManager.onUpdateReady(function () {
      wx.showModal({
        title: '更新提示',
        content: '新版本已经准备好，是否重启应用？',
        success(res) {
          if (res.confirm) {
            // 新的版本已经下载好，调用 applyUpdate 应用新版本并重启
            updateManager.applyUpdate()
          }
        }
      })
    })
    updateManager.onUpdateFailed(function () {
      // 新版本下载失败
    })
    // 展示本地存储能力
    var logs = wx.getStorageSync('logs') || []
    logs.unshift(Date.now())
    wx.setStorageSync('logs', logs)
    //const app = getApp()
    if (res.query.staffId) {
      util.referStafffId = res.query.staffId
    }


  },
  // 冷启动落在首页时由首页 onLoad 调 routeEntry；落在雪票选购页的冷启动、以及所有从后台重新进入，在这里分流。
  onHide: function () {
    // 作废还没跑完的旧入口结果
    this.globalData.entryRevision += 1
    this._hidden = true
  },
  onShow: function (res) {
    if (!this._hidden) return
    this._hidden = false
    this.globalData.scene = res && res.scene
    this.globalData.entryPath = res && res.path
    this.globalData.skipassQrStaffId = res && res.path && res.path.replace(/^\//, '') === 'pages/ski_pass/ski_pass_selector' ? skipassStaffScene.fromOptions(res.query) : ''
    this.globalData.skipassQrDistributorId = res && res.path && res.path.replace(/^\//, '') === 'pages/ski_pass/ski_pass_selector' ? skipassStaffScene.distributorFromOptions(res.query) : ''
    this.globalData.skipassQrEntry = !!(this.globalData.skipassQrStaffId || this.globalData.skipassQrDistributorId)
    routeEntry({ fromIndex: false }, this)
  },

  loginPromiseNew: startLogin(),
  startLogin: startLogin,

  retryLogin() {
    this.loginPromiseNew = this.startLogin()
    return this.loginPromiseNew
  },

  // 读选好的环境。读出来是什么都不抛异常：读不到、不认识、正式版，都是线上域名。
  getDomain() {
    var domainName = DEFAULT_DOMAIN
    try {
      var envVersion = wx.getAccountInfoSync().miniProgram.envVersion
      if (envVersion !== 'release') {
        var stored = String(wx.getFileSystemManager().readFileSync(wx.env.USER_DATA_PATH + '/domain.txt', 'utf-8') || '').trim()
        if (ALLOWED_DOMAIN.test(stored)) domainName = stored
      }
    } catch (e) {
      // 没有选过环境（没有这个文件）：线上域名
    }
    this._applyDomain(domainName)
    return domainName
  },

  // 「选择环境」页选了域名：存起来，并且当场生效（API 前缀、域名一起换）
  setDomain(domain) {
    try {
      wx.getFileSystemManager().writeFileSync(wx.env.USER_DATA_PATH + '/domain.txt', domain, 'utf-8')
    } catch (e) {
      console.warn('save domain failed', e)
    }
    this._applyDomain(domain)
  },

  // 域名和 API 前缀同时改：所有请求都是用 globalData.requestPrefix 拼的，只改域名不改前缀等于没切
  _applyDomain(domain) {
    this.globalData.domainName = domain
    this.globalData.requestPrefix = 'https://' + domain + '/api/'
    this.domainName = domain
    this.requestPrefix = this.globalData.requestPrefix
  },
  globalData: {
    appId: 'wxd1310896f2aa68bb',
    domainName: 'mini.snowmeet.top',
    requestPrefix: 'https://mini.snowmeet.top/api/',
    userInfo: null,
    sessionKey: '',
    entryRevision: 1,
    entryHandledRevision: 0,
    entryPath: '',
    entryNavigating: false,
    cellNumber: '',
    role: '',
    isWebsocketOpen: false,
    uiProfile: {
      windowWidth: 0,
      isCompact: false,
      fontScale: 1,
    },
    //wssUrl: 'wss://' + domainName + '/ws',
    // 顾客端底部菜单。定义、隐藏开关、各页面高亮下标都在 utils/tabbar.js，页面用 tabIndexOf 取下标，别写死数字。
    userTabBarItem: tabbar.tabBarItems()
  }
})
