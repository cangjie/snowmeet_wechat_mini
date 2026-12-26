const PNG_PREFIX = 'data:image/png;base64,'

function isLocalUrl(url) {
  return /^https:\/\/(?:localhost|127\.0\.0\.1):\d+\//.test(url)
}

function load(url) {
  return new Promise((resolve, reject) => {
    wx.request({
      url, responseType: 'arraybuffer',
      success(res) {
        if (res.statusCode !== 200) {
          reject(new Error('二维码获取失败（HTTP ' + res.statusCode + '）'))
          return
        }
        const bytes = res.data instanceof ArrayBuffer ? new Uint8Array(res.data) : null
        if (!bytes || bytes.length < 8 ||
            ![137, 80, 78, 71, 13, 10, 26, 10].every((v, i) => bytes[i] === v)) {
          reject(new Error('二维码图片格式无效'))
          return
        }
        resolve(PNG_PREFIX + wx.arrayBufferToBase64(res.data))
      },
      fail(err) {
        console.warn('本地二维码请求失败', err)
        reject(new Error('二维码网络请求失败，请重试'))
      }
    })
  })
}

// 把页面上显示的二维码存成图片再转发；微信版本太低或不支持时改为打开预览，长按转发
function share(qr) {
  const failed = title => { wx.hideLoading(); wx.showToast({ title, icon: 'none' }) }
  wx.showLoading({ title: '准备分享…' })
  if (qr.indexOf(PNG_PREFIX) === 0) {
    const path = wx.env.USER_DATA_PATH + '/payment_share_qr.png'
    wx.getFileSystemManager().writeFile({
      filePath: path, data: qr.slice(PNG_PREFIX.length), encoding: 'base64',
      success() { wx.hideLoading(); openShareMenu(path) },
      fail() { failed('保存二维码失败') }
    })
    return
  }
  wx.downloadFile({
    url: qr,
    success(res) {
      if (res.statusCode !== 200 || !res.tempFilePath) return failed('下载二维码失败')
      wx.hideLoading()
      openShareMenu(res.tempFilePath)
    },
    fail() { failed('下载二维码失败') }
  })
}

function openShareMenu(path) {
  if (typeof wx.showShareImageMenu !== 'function') return wx.previewImage({ urls: [path] })
  wx.showShareImageMenu({
    path,
    fail(err) {
      console.warn('分享二维码失败', err)
      if (((err && err.errMsg) || '').indexOf('cancel') >= 0) return
      wx.showToast({ title: '当前环境不支持直接分享，已打开预览，可长按图片转发', icon: 'none', duration: 2500 })
      wx.previewImage({ urls: [path] })
    }
  })
}

module.exports = { isLocalUrl, load, share }
