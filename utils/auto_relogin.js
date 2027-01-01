// 登录自动续期：后端登录 2 小时过期，过期后店员的接口会回「没有权限」「用户未登录」这类话，
// 美团相关的接口（桌台、未收款、盘点）则直接回状态码 401。
// 这里包住 wx.request：遇到这种回答先自动重新登录，再用新的登录重发一次，页面和店员都无感（用户 2026-12-31）。
// 只处理店员的手机；这类回答都是在做事之前返回的，重发不会重复下单、重复收款。
const REFUSED = ['没有权限', '无权限', '当前店员无权限', '用户未登录', '不能识别用户身份', '请先登录', '会话失效',
  '登录已失效，请重新进入小程序', 'session 过期或不存在,请重新登录']
const KEY = /([?&]sessionKey=)([^&]*)/
// 刚登录过还被拒绝，说明不是登录过期，不用再登录
const FRESH_MS = 60 * 1000

function isRefused(res) {
  if (res && res.statusCode === 401) return true
  const d = res && res.data
  return !!d && typeof d === 'object' && !!d.code && REFUSED.indexOf(String(d.message || '').trim()) >= 0
}

function withKey(url, sessionKey) {
  // 有的接口文件又编码了一次，换上新的时保持一样的写法
  return url.replace(KEY, (_, head, old) => head + (/%25/.test(old) ? encodeURIComponent(sessionKey) : sessionKey))
}

// getApp：取小程序实例；rawRequest：原来的 wx.request
function wrap(rawRequest, getApp) {
  let loggingIn = null
  let loggedInAt = 0

  // 同时有好几个请求被拒绝时只登录一次；登录没成功就把原来的身份放回去，不影响当前页面
  function login(app) {
    if (loggingIn) return loggingIn
    const g = app.globalData
    const kept = { sessionKey: g.sessionKey, member: g.member, staff: g.staff }
    loggingIn = Promise.resolve(app.retryLogin()).then(r => !!r && r.authenticated === true, () => false).then(ok => {
      loggingIn = null
      if (ok) loggedInAt = Date.now()
      else Object.assign(g, kept)
      return ok
    })
    return loggingIn
  }

  return function (options) {
    const app = getApp()
    if (!options || typeof options.url !== 'string' || !KEY.test(options.url) || !app || !app.globalData) return rawRequest(options)
    const sentAt = Date.now()
    const noKey = !options.url.match(KEY)[2]
    let handled = false

    // 重发后还是被拒绝：不把「没有权限」显示出来。查询类不提示，提交类说清楚没做成
    function finish(res, loggedIn) {
      if (isRefused(res)) {
        const post = String(options.method || 'GET').toUpperCase() !== 'GET'
        const message = !post ? '' : loggedIn ? '此操作仅管理员可用' : '自动登录没有成功，请重试'
        // 401 也换成普通的失败回答，不然页面会弹出「401」
        res = Object.assign({}, res, res.statusCode === 401
          ? { statusCode: 200, data: { code: 1, message, data: null } }
          : { data: Object.assign({}, res.data, { message }) })
      }
      if (options.success) options.success(res)
      if (options.complete) options.complete(res)
    }

    async function recover(res) {
      let ok
      if (noKey) {
        // 页面打开得比登录快，请求发出时还没有登录：等登录完再发
        await app.loginPromiseNew
        ok = !!app.globalData.sessionKey || await login(app)
      } else {
        ok = loggedInAt >= sentAt || Date.now() - loggedInAt < FRESH_MS || await login(app)
      }
      if (!ok) return finish(res, false)
      rawRequest(Object.assign({}, options, {
        url: withKey(options.url, app.globalData.sessionKey),
        success: r => finish(r, true),
        complete: r => { if (!r || r.statusCode === undefined) { if (options.complete) options.complete(r) } }
      }))
    }

    return rawRequest(Object.assign({}, options, {
      success(res) {
        handled = true
        if (isRefused(res) && (app.globalData.staff || noKey)) recover(res).catch(() => finish(res, false))
        else {
          if (options.success) options.success(res)
          if (options.complete) options.complete(res)
        }
      },
      complete(res) { if (!handled && options.complete) options.complete(res) }
    }))
  }
}

module.exports = { wrap, isRefused, withKey }
