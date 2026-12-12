// components/care/print_care_label.js
const app = getApp()
const data = require('../../utils/data.js')
const util = require('../../utils/util.js')
var tsc = require("../../utils/ble_label_printer/tsc.js")

// 含包 / 含杖（care.with_bag / care.with_pole，可以两个都有，单板没有雪杖）：标签上写「(包)」「(杖)」或「(包+杖)」，
// 并且只要含包或含杖，【存根】一次打两张（一张跟装备、一张跟包 / 杖）；顾客联不变，一张
function extrasText(care) {
  var list = []
  if (care && care.with_bag == true) list.push('含包')
  if (care && care.with_pole == true) list.push('含杖')
  return list.join(' ')
}
function stubCopies(care) {
  return extrasText(care) != '' ? 2 : 1
}
// 标签上的取板日期：填了就用填的；没填按立等当天、其他次日（相对订单日期）
function pickDates(order, care) {
  var orderDate = new Date((order && order.biz_date) || care.create_date)
  var pickDate = new Date(orderDate)
  if (care.member_pick_date != null) {
    pickDate = new Date(care.member_pick_date)
  }
  else if (care.urgent != 1) {
    pickDate.setDate(pickDate.getDate() + 1)
  }
  return { orderDate: orderDate, pickDate: pickDate }
}
// 今天要取走的（内部养护没有顾客取板）
function isPickToday(order, care) {
  if (order && order.type === '内部养护') return false
  return pickDates(order, care).pickDate.toDateString() === new Date().toDateString()
}
// 点阵字一段文字的宽度（点）：中文占整格，西文半格
function textWidth(str, size) {
  return str.split('').reduce(function (w, c) { return w + (c.charCodeAt(0) > 255 ? size : size / 2) }, 0)
}
// 纸张实际打得到的右边界（点）。标签标称 75mm = 600 点，但靠右打不下（用户 2026-12-12 实打）；
// 原版订单日期一直印到 540 点，以它为限
var LABEL_RIGHT = 540
// 按最大宽度折行；行数用完还有字时，最后一行截短、以「…」收尾
function wrapText(str, size, maxWidth, maxLines) {
  var lines = ['']
  var chars = str.split('')
  for (var i = 0; i < chars.length; i++) {
    var line = lines[lines.length - 1]
    if (textWidth(line + chars[i], size) <= maxWidth) {
      lines[lines.length - 1] = line + chars[i]
    } else if (lines.length < maxLines) {
      lines.push(chars[i])
    } else {
      while (textWidth(line + '…', size) > maxWidth) line = line.slice(0, -1)
      lines[lines.length - 1] = line + '…'
      break
    }
  }
  return lines
}
// 标签上只印英文品牌（用户 2026-12-12）：「Salomon/萨洛蒙」→「Salomon」；只有中文名、斜杠后不是中文的照印
function brandOnLabel(brand) {
  var m = /^(.+?)\/[^\/]*[一-鿿]/.exec(brand)
  return m ? m[1] : brand
}
// 取板日期的候选字号 [字体, 点阵宽, 横向倍数]，由大到小；高度一律放大一倍
var PICK_SIZES = [['TSS32.BF2', 32, 2], ['TSS24.BF2', 24, 2], ['TSS32.BF2', 32, 1], ['TSS24.BF2', 24, 1]]
// 取板日期靠右贴边，取不压左边姓名 / 手机号的最大字号。
// font 是 TSS24.BF2 的打印机（Printer_ 开头）只用 24 点字
function fitPickDate(pickText, leftEnd, font) {
  var sizes = PICK_SIZES.filter(function (s) { return font != 'TSS24.BF2' || s[1] == 24 })
  var pick
  for (var i = 0; i < sizes.length; i++) {
    pick = { font: sizes[i][0], size: sizes[i][1], xm: sizes[i][2],
      x: LABEL_RIGHT - textWidth(pickText, sizes[i][1]) * sizes[i][2] - 2 }
    if (pick.x >= leftEnd + 8) break
  }
  return pick
}
// 只比日期、不比钟点
function dayNumber(date) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) / 86400000
}
// 蓝牙连接超时（毫秒）：不给超时时部分手机连不上会一直没有回调，就换不到下一台
var CONNECT_TIMEOUT_MS = 8000
Component({

  /**
   * Component properties
   */
  properties: {
    care: Object,
    order: Object,
    type: String
  },

  /**
   * Component initial data
   */
  data: {
    printType: '顾客小票',
    currentDeviceIndex: null,
    hasConnected: false
  },
  // 打印按钮只在列表里有「已连接」的打印机时可点；状态每次变化都会 setData availablePrinters
  observers: {
    'availablePrinters': function (printers) {
      var hasConnected = (printers || []).some(function (p) { return p.status == '已连接' })
      if (hasConnected != this.data.hasConnected) {
        this.setData({ hasConnected })
      }
    }
  },
  lifetimes: {
    ready() {
      var that = this
      var type = ''
      switch (that.properties.type) {
        case 'label':
          type = '标签存根'
          break
        case 'invoice':
          type = '顾客小票'
          break
        default:
          break
      }
      console.log('care', that.properties.care)
      that.setData({ order: that.properties.order,printType: type })
      // 打印机关机或走远掉线时，把列表里对应的「已连接」改回「未连接」（打印按钮随之变灰）
      that._onBLEStateChange = function (res) {
        if (res.connected) {
          return
        }
        var printers = that.data.availablePrinters || []
        for (var i = 0; i < printers.length; i++) {
          if (printers[i].deviceId == res.deviceId && printers[i].status == '已连接') {
            printers[i].status = '未连接'
            if (that.data.connectingIndex == i) {
              that.data.connectingIndex = null
            }
            that.setData({ availablePrinters: printers })
          }
        }
      }
      wx.onBLEConnectionStateChange(that._onBLEStateChange)
      wx.showToast({
        title: '正在连接打印机',
        icon: 'loading'
      })
      data.getPrinterListPromise(that.properties.care.shop).then(function (printers) {
        console.log('get printers', printers)
        for (var i = 0; i < printers.length; i++) {
          var printer = printers[i]
          switch (printer.color) {
            case 'white':
              printer.colorStr = '白'
              break
            case 'yellow':
              printer.colorStr = '黄'
              break
            case 'red':
              printer.colorStr = '红'
              break
            default:
              break
          }
        }
        that.setData({ printers })
        util.getBLEDeviceNameListInRangePromise().then(function (list) {
          var availablePrinters = []
          for (var i = 0; i < printers.length; i++) {
            for (var j = 0; j < list.devices.length; j++) {
              if (list.devices[j].name.indexOf(printers[i].name) >= 0) {
                if (list.devices[j].connectable == true) {
                  var printer = list.devices[j]
                  printer.printer = printers[i]
                  printer.status = '未连接'
                  availablePrinters.push(printer)
                }
              }
            }
          }
          that.setData({ availablePrinters })
          //that.data.availablePrinters = availablePrinters
          //that.data.connectingIndex = 0
          if (availablePrinters.length <= 0) {
            wx.showToast({
              title: '未搜索到打印机',
              icon: 'error'
            })
            return
          }
          that.autoConnect()
          console.log('get ble list', availablePrinters)
        }).catch(function (exp) {
          console.log('get ble list failed', exp)
        })
      })
    },
    detached() {
      var that = this
      that.stopAutoConnect()
      if (that._onBLEStateChange && wx.offBLEConnectionStateChange) {
        wx.offBLEConnectionStateChange(that._onBLEStateChange)
      }
      var connectingIndex = that.data.connectingIndex
      if (!isNaN(connectingIndex) && connectingIndex != null) {
        var printers = that.data.availablePrinters
        var printer = printers[connectingIndex]
        wx.closeBLEConnection({
          deviceId: printer.deviceId,
        })
      }
    }

  },

  /**
   * Component methods
   */
  methods: {
    setPrintType(e) {
      var that = this
      that.data.printType = e.detail.value
    },
    getDeviceNameList: function () {
      var that = this
      var task = that.data.maintain_in_shop_request
      var color = that.data.color
      if (color == undefined) {
        color = 'white'
        that.setData({ color: color })
      }
      var getDeviceNameUrl = 'https://' + app.globalData.domainName + '/core/Printer/GetPrinters?shop=' + encodeURIComponent(task.shop) + '&color=' + color + '&sessionKey=' + encodeURIComponent(app.globalData.sessionKey)

      var deviceName = []
      wx.request({
        url: getDeviceNameUrl,
        success: (res) => {
          if (res.statusCode == 200) {
            if (that.data.color != undefined) {
              for (var i = 0; i < res.data.length; i++) {
                deviceName.push(res.data[i].name)
              }
            }
            that.data.deviceName = deviceName
            this.getDeviceNameListInRange()
          }
        },
        fail: (res) => {
          that.setData({ finish: true })
          console.log(res)
        }
      })
    },
    connectDevice() {
      var that = this
      var connectingIndex = that.data.connectingIndex
      var printerList = that.data.availablePrinters;
      if (connectingIndex >= that.data.availablePrinters.length) {
        wx.showToast({
          title: '连接失败',
          icon: 'error'
        })
        return
      }
      printerList[connectingIndex].status = '连接中'
      that.setData({ availablePrinters: printerList })
      // 记住这次连的是哪一台：途中店员可能改点别的，结果回来时不能记到那一台上
      var index = connectingIndex
      util.connectBLEPromise(printerList[index].deviceId, CONNECT_TIMEOUT_MS).then(function (device) {
        console.log('device connect', device)
        var printers = that.data.availablePrinters
        var printer = printers[index]
        printer.connected = true
        printer.status = '已连接'
        that.setData({ ready: true, currentDevice: device, availablePrinters: printers, ready: true })
      }).catch(function () {
        var printers = that.data.availablePrinters
        var printer = printers[index]
        printer.status = '连接失败'
        that.setData({ availablePrinters: printers })
        wx.closeBLEConnection({
          deviceId: printer.deviceId,
        })
        // 自动连接的那一台失败了才换下一台；店员手动操作过就不再接手
        if (that._autoIndex === index) {
          that.connectNextAuto()
        }
      })
    },
    // 打开弹窗后的自动连接。今日取板：先连红色那台，连不上再依次换别的（红色的排前面，
    // 用户 2026-12-12 要求）；其余只连默认那台，和原来一样
    autoConnect() {
      var that = this
      var first = that.getDefaultPrinterIndex()
      var rest = []
      if (isPickToday(that.properties.order, that.properties.care)) {
        var printers = that.data.availablePrinters
        var others = printers.map(function (p, i) { return i }).filter(function (i) { return i != first })
        var isRed = function (i) { return printers[i].printer.color == 'red' }
        rest = others.filter(isRed).concat(others.filter(function (i) { return !isRed(i) }))
      }
      that._autoQueue = [first].concat(rest)
      that.connectNextAuto()
    },
    connectNextAuto() {
      var queue = this._autoQueue
      if (!queue || queue.length == 0) return
      this._autoIndex = queue.shift()
      this.data.connectingIndex = this._autoIndex
      this.connectDevice()
    },
    stopAutoConnect() {
      this._autoQueue = null
      this._autoIndex = null
    },
    getCommand(labelType) {
      var that = this
      var care = that.properties.care
      var connectingIndex = that.data.connectingIndex
      var printer = that.data.availablePrinters[connectingIndex]
      var font = 'TSS32.BF2'
      if (printer.printer.name.indexOf('Printer_')>=0){
        font = 'TSS24.BF2'
      }
      var brand = care.brand == null ? '未填' : brandOnLabel(care.brand)
      var orderNum = care.task_flow_code
      var name = care.customerName == null ? '' : care.customerName
      var cell = care.customerCell == null ? '' : care.customerCell
      var maskedCell = cell
      var maskedName = name
      if (labelType == '【客户联】' ) {
        maskedName = name
        maskedCell = cell
        that.data.copies = 1
      }
      else {
        // 存根：含包 / 含杖打两张，其余一张
        that.data.copies = stubCopies(care)
      }
      var summer = care.biz_type == '非雪季养护' ? true: false
      var internal = that.properties.order && that.properties.order.type === '内部养护'
      var edge = care.need_edge
      var candle = care.need_wax
      var degree = care.edge_degree == null ? '89' : care.edge_degree
      var type = care.equipment
      var more = care.repair_more ? care.repair_more : ''
      var memo = care.repair_memo ? care.repair_memo : ''
      var extras = extrasText(care)
      var dates = pickDates(that.properties.order, care)
      var orderDate = dates.orderDate
      var orderDateStr = (orderDate.getMonth() + 1).toString() + '-' + orderDate.getDate().toString()
      var urgent = false
      if (care.urgent == 1) {
        urgent = true
      }
      var pickDate = dates.pickDate
      var pickDateStr = (pickDate.getMonth() + 1).toString() + '-' + pickDate.getDate().toString()
      var scale = care.scale ? care.scale : '未填'
      var command = tsc.jpPrinter.createNew()
      command.setCls()//清除缓冲区，防止下一个没生效
      command.setSize(75, 50)//设置标签大小，单位mm.具体参数请用尺子量一下
      command.setGap(4)//设置两个标签之间的间隙，单位mm.具体参数请用尺子量一下
      command.setCls()//清除缓冲区
      // 版面（用户 2026-12-12）：右上角取板日期，二维码上头订单日期，含包 / 含杖跟在装备名称后面。
      // 标签 600×400 点，右边只能打到 LABEL_RIGHT，最下面一行到 382
      var fontSize = font == 'TSS24.BF2' ? 24 : 32
      var pickText = ''
      if (!internal) {
        // 「今日 / 明日」按打印当天算
        var daysToPick = dayNumber(pickDate) - dayNumber(new Date())
        pickText = daysToPick == 0 ? '今日(' + pickDateStr + ')'
          : (daysToPick == 1 ? '明日(' + pickDateStr + ')' : pickDateStr)
      }
      // 第一行：【存根】/【客户联】+ 任务编号
      command.setText(20, 20, font, 0, 1, 1, labelType + ' ' + (urgent ? '(急)' : '') + orderNum)
      // 姓名、手机号分两行（用户 2026-12-12），右边空出来印取板日期
      var nameLine = internal ? ('装备编号：' + (care.serials || '')) : String(maskedName)
      var cellLine = internal ? '' : String(maskedCell)
      if (nameLine != '') command.setText(20, 62, font, 0, 1, 1, nameLine)
      if (cellLine != '') command.setText(20, 98, font, 0, 1, 1, cellLine)
      if (pickText != '') {
        var pick = fitPickDate(pickText, 20 + Math.max(textWidth(nameLine, fontSize), textWidth(cellLine, fontSize)), font)
        // 右上角、横竖都放大；点阵字体没有加粗指令，错开 2 点再印一遍
        command.setText(pick.x, 97 - pick.size, pick.font, 0, pick.xm, 2, pickText)
        command.setText(pick.x + 2, 97 - pick.size, pick.font, 0, pick.xm, 2, pickText)
      }
      // 装备那一行「双板 Salomon - 170」，带包 / 杖时后面加「(包)」「(杖)」，都带写「(包+杖)」（用户 2026-12-12）；
      // 整行原字号打不下时改小一号
      var equipText = type + ' ' + brand + ' - ' + scale + (extras != '' ? ' (' + extras.replace(/含/g, '').replace(' ', '+') + ')' : '')
      command.setText(20, 138, 20 + textWidth(equipText, fontSize) <= LABEL_RIGHT ? font : 'TSS24.BF2', 0, 1, 1, equipText)
      // 订单日期：二维码正上方居中
      var orderDateLabel = "订单日期：" + orderDateStr
      command.setText(434 - textWidth(orderDateLabel, 24) / 2, 176, "TSS24.BF2", 0, 1, 1, orderDateLabel)
      if (edge.toString() == '1') {
        command.setText(20, 184, font, 0, 1, 1, "修刃 " + degree + "：")
      }
      else if (summer){
        command.setText(20, 184, font, 0, 1, 1, "非雪季养护 " + degree + "：")
      }
      if (more != '') {
        command.setText(200, 224, font, 0, 1, 1, "其他：" + more)
      }
      if (memo != undefined && memo != '') {
        var memoText = "注：" + memo
        var memoMaxWidth = 360 - 16 - 20 // 二维码在 x=360，左边留 4 格白边
        if (textWidth(memoText, fontSize) <= memoMaxWidth) {
          command.setText(20, 305, font, 0, 1, 1, memoText)
        }
        else {
          // 一行放不下：改小字分两行（用户 2026-12-12），还放不下的在第二行末尾用「…」
          wrapText(memoText, 24, memoMaxWidth, 2).forEach(function (line, i) {
            command.setText(20, 300 + i * 25, "TSS24.BF2", 0, 1, 1, line)
          })
        }
      }
      if (candle.toString() == '1' || care.maintain_board == 1) {
        // 养板与热蜡同一类业务、互斥：养板那行写「养板：」，其余照旧
        command.setText(20, 224, font, 0, 1, 1, care.maintain_board == 1 ? "养板：" : "热打蜡：")
        // 热蜡 / 养板后二选一：刮蜡（做刮蜡工序）/ 封板（不刮蜡，取板后赠开板刮蜡券）
        command.setText(20, 264, font, 0, 1, 1, care.seal_board == 1 ? "封板（不刮蜡）" : "刮蜡：")
      }
      else if (care.free_wax == 1){
        command.setText(20, 224, font, 0, 1, 1, "机打蜡：")
      }
      var orderInfoStr = ''
      var priceStr = ''
      if (internal) {
        orderInfoStr = '内部养护'
      }
      else if (care.entertain == true) {
        orderInfoStr = '招待'
      }
      else if (care.warranty == true) {
        orderInfoStr = '质保'
      }
      else {
        orderInfoStr = that.data.order.code
        priceStr = '金额：' + parseFloat(that.data.order.paidAmount).toFixed(2)
      }
      if (priceStr != '') {
        command.setText(20, 350, font, 0, 1, 1, priceStr)
      }
      command.setText(290, 358, "TSS24.BF2", 0, 1, 1, orderInfoStr)
      // 二维码使用短链接 care_order_detail，由公众平台扫码规则映射到新版养护详情页。
      // 小程序页面路径与二维码链接路径分别配置，已打印标签保留原链接。
      // 每格 4 点、版本 5 共 37 格 = 148 点见方：x 360~508、y 206~354。上面是订单日期，
      // x 取 360 是给右侧留安全边距，避免在 75mm 标签上被裁
      var qrCodeText = 'https://mini.snowmeet.top/mapp/admin/care/care_order_detail?orderId=' + that.data.order.id.toString() + '&careId=' + care.id.toString()
      command.setQrcode(360, 206, "L", 4, "M", qrCodeText)
      command.setPagePrint()
      return command.getData()
    },
    print(e) {
      var that = this
      // 这一次打印有没有哪一包写失败：全部发完且没失败，才通知页面「打印成功」（见 notifyPrinted）
      that._sendFailed = false
      var buff = null
      if (that.data.printType == '顾客小票') {
        buff = that.getCommand('【客户联】')
      }
      else {
        buff = that.getCommand('【存根】')
      }
      var newBuff = [...buff]
      that.prepareSend(newBuff)
    },
    prepareSend: function (buff) {
      var that = this
      var time = 128
      var looptime = parseInt(buff.length / time);
      var lastData = parseInt(buff.length % time);
      console.log(looptime + "---" + lastData)
      that.setData({
        looptime: looptime + 1,
        lastData: lastData,
        currentTime: 1,
        oneTimeData: time,
        currentPrint: 1
      })
      that.send(buff)
    },
    send: function (buff) {
      var that = this
      var currentTime = that.data.currentTime
      var loopTime = that.data.looptime
      var lastData = that.data.lastData
      var onTimeData = that.data.oneTimeData
      var printNum = that.data.copies
      var currentPrint = that.data.currentPrint
      if (currentPrint > 5) {
        return
      }
      var buf
      var dataView
      if (currentTime < loopTime) {
        buf = new ArrayBuffer(onTimeData)
        dataView = new DataView(buf)
        for (var i = 0; i < onTimeData; ++i) {
          dataView.setUint8(i, buff[(currentTime - 1) * onTimeData + i])
        }
      } else {
        buf = new ArrayBuffer(lastData)
        dataView = new DataView(buf)
        for (var i = 0; i < lastData; ++i) {
          dataView.setUint8(i, buff[(currentTime - 1) * onTimeData + i])
        }
      }
      var that = this
      var device = that.data.currentDevice
      wx.writeBLECharacteristicValue({
        deviceId: device.deviceId,
        serviceId: device.writeServiceId,
        characteristicId: device.writeUUID,
        value: buf,
        success: function (res) {
          console.log(currentPrint)
          if (currentPrint == printNum) {
            wx.showToast({
              title: '已打印第' + currentPrint + '张成功',
            })
            that.setData({ nowPrinting: false, finish: true })
           
          }
        },
        fail: function (e) {
          that._sendFailed = true
          wx.showToast({
            title: '打印第' + currentPrint + '张失败',
            icon: 'none',
          })
          that.setData({ finish: true })
        },
        complete: function () {
          currentTime++
          console.log(currentTime)
          that.setData({ finish: true })
          if (currentTime <= loopTime) {
            that.setData({
              currentTime: currentTime
            })
            that.send(buff)
          } else {
            console.log(currentPrint)
            if (currentPrint == printNum) {
              // 打完保持连接，补打不用重连；关闭弹窗（detached）时才断开
              that.setData({
                looptime: 0,
                lastData: 0,
                currentTime: 1,
                isLabelSend: false,
                currentPrint: 1,
                readyForPrint: true
              })
              if (!that._sendFailed) {
                that.notifyPrinted()
              }
            } else {
              currentPrint++
              that.setData({
                currentPrint: currentPrint,
                currentTime: 1,
              })
              that.send(buff)
            }
          }
        }
      })
    },
    // 全部数据发完（含包 / 含杖的两张存根都发完）且没有哪一包失败：告诉页面打印成功了。
    // 详情页据此清掉「改过修刃角度、标签还没重打」的状态；degree 是这次印在标签上的角度（和 getCommand 同口径，空按 89）
    notifyPrinted() {
      var that = this
      var care = that.properties.care || {}
      that.triggerEvent('printed', {
        type: that.data.printType == '顾客小票' ? '顾客小票' : '标签存根',
        careId: care.id,
        degree: care.edge_degree == null ? '89' : String(care.edge_degree).trim()
      })
    },
    printCustLabel(e) {
      wx.showModal({
        title: '打印确认',
        content: '即将打印【顾客小票】',
        complete: (res) => {
          if (res.cancel) {

          }
          if (res.confirm) {
            var that = this
            that.data.printType = '顾客小票'
            that.print(e)
          }
        }
      })
    },
    printCommonLabel(e) {
      var care = this.properties.care
      wx.showModal({
        title: '打印确认',
        content: '即将打印【标签存根】' + (stubCopies(care) > 1 ? '，共 ' + stubCopies(care) + ' 张（' + extrasText(care) + '）' : ''),
        complete: (res) => {
          if (res.cancel) {

          }
          if (res.confirm) {
            var that = this
            that.data.printType = '标签存根'
            that.print(e)
          }
        }
      })

    },
    pringLabel(e) {
      var that = this
      switch (that.properties.type) {
        case 'label':
          that.data.printType = '标签存根'
          break
        case 'invoice':
          that.data.printType = '顾客小票'
          break
        default:
          break
      }
      wx.showModal({
        title: '打印确认',
        content: '即将打印【' + that.data.printType + '】',
        complete: (res) => {
          if (res.cancel) {

          }

          if (res.confirm) {
            that.print(e)
          }
        }
      })
    },
    disconnectDevice(e) {
      var that = this
      that.stopAutoConnect()
      var id = e.currentTarget.id
      that.data.connectingIndex = parseInt(id)
      var printers = that.data.availablePrinters
      var printer = printers[id]
      wx.closeBLEConnection({
        deviceId: printer.deviceId,
        success: () => {
          var printers = that.data.availablePrinters
          printers[that.data.connectingIndex].status = '未连接'
          that.setData({ connectingIndex: null, availablePrinters: printers })
        }
      })

    },
    connectDeviceManual(e) {
      var that = this
      that.stopAutoConnect()
      var id = e.currentTarget.id
      var connectingIndex = that.data.connectingIndex
      if (!isNaN(connectingIndex) && connectingIndex != null) {
        var printers = that.data.availablePrinters
        var printer = printers[id]
        wx.closeBLEConnection({
          deviceId: printer.deviceId,
          success: (res) => {
            console.log('disconnect success', res)
          },
          fail: (res) => {
            console.log('disconnect fail', res)
          },
          complete: () => {
            var printers = that.data.availablePrinters
            printers[that.data.connectingIndex].status = '未连接'
            that.setData({ connectingIndex: null, availablePrinters: printers })
            that.data.connectingIndex = id
            that.connectDevice()
          }
        })
      }
      else {
        that.data.connectingIndex = parseInt(id)
        that.connectDevice()
      }
    },
    getDefaultPrinterIndex() {
      var that = this
      var printers = that.data.availablePrinters
      var care = that.properties.care
      // 同一颜色有多台时取最后一台（原有行为）；没有返回 -1
      var lastOf = function (color) {
        var found = -1
        for (var i = 0; i < printers.length; i++) {
          if (printers[i].printer.color == color) {
            found = i
          }
        }
        return found
      }
      var rush = care.free_wax == 1 || care.urgent == 1
      var index = -1
      // 今日取板、立等、免费打蜡用红色
      if (rush || isPickToday(that.properties.order, care)) {
        index = lastOf('red')
      }
      // 招待、质保用黄色（今日取板但附近没有红色时也还是黄色）
      if (index < 0 && !rush && (care.entertain || care.warranty)) {
        index = lastOf('yellow')
      }
      return index < 0 ? 0 : index
    },
    redayToPrint(e){
      var that = this
      var connectingIndex = that.data.connectingIndex
      if (isNaN(connectingIndex) || connectingIndex == null){
        connectingIndex = that.getDefaultPrinterIndex()
        that.data.connectingIndex = connectingIndex
        that.data.ready = false
        that.connectDevice()
        setTimeout(()=>{
          that.print(e)
        }, 5000)
        
      }
      else{
        that.print(e)
      }
      
    }
  }
})
