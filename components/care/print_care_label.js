// components/care/print_care_label.js
const app = getApp()
const data = require('../../utils/data.js')
const util = require('../../utils/util.js')
var tsc = require("../../utils/ble_label_printer/tsc.js")

// 含包 / 含杖（care.with_bag / care.with_pole，开单时二选一，单板没有雪杖）：标签上写「含包」或「含杖」，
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
          that.data.connectingIndex = that.getDefaultPrinterIndex()
          that.connectDevice()
          console.log('get ble list', availablePrinters)
        }).catch(function (exp) {
          console.log('get ble list failed', exp)
        })
      })
    },
    detached() {
      var that = this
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
      util.connectBLEPromise(printerList[connectingIndex].deviceId).then(function (device) {
        console.log('device connect', device)
        var printers = that.data.availablePrinters
        var printer = printers[that.data.connectingIndex]
        printer.connected = true
        printer.status = '已连接'
        that.setData({ ready: true, currentDevice: device, availablePrinters: printers, ready: true })
      }).catch(function () {
        var printers = that.data.availablePrinters
        var connectingIndex = that.data.connectingIndex
        if (!isNaN(connectingIndex) && connectingIndex != null) {
          var printer = printers[connectingIndex]
          printer.status = '连接失败'
          that.setData({ availablePrinters: printers })
          wx.closeBLEConnection({
            deviceId: printer.deviceId,
          })
        }
        /*
        connectingIndex++
        that.data.connectingIndex = connectingIndex
        that.connectDevice()
        */
      })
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
      var brand = care.brand == null ? '未填' : care.brand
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
      var orderDate = new Date(that.properties.order.biz_date || care.create_date)
      var orderDateStr = (orderDate.getMonth() + 1).toString() + '-' + orderDate.getDate().toString()
      var urgent = false
      if (care.urgent == 1) {
        urgent = true
      }
      var pickDate = new Date(orderDate)
      if (care.member_pick_date != null) {
        pickDate = new Date(care.member_pick_date)
      }
      else {
        if (!urgent) {
          pickDate.setDate(pickDate.getDate() + 1)
        }
      }
      var pickDateStr = (pickDate.getMonth() + 1).toString() + '-' + pickDate.getDate().toString()
      var scale = care.scale ? care.scale : '未填'
      var pickDays = (Date.UTC(pickDate.getFullYear(), pickDate.getMonth(), pickDate.getDate())
        - Date.UTC(orderDate.getFullYear(), orderDate.getMonth(), orderDate.getDate())) / 86400000
      var pickDateTitle = pickDays == 0 ? '当日' : (pickDays == 1 ? '次日' : '多日')
      var command = tsc.jpPrinter.createNew()
      command.setCls()//清除缓冲区，防止下一个没生效
      command.setSize(75, 50)//设置标签大小，单位mm.具体参数请用尺子量一下
      command.setGap(4)//设置两个标签之间的间隙，单位mm.具体参数请用尺子量一下
      command.setCls()//清除缓冲区
      command.setText(20, 20, font, 0, 1, 1, labelType + ' ' + (urgent ? '(急)' : '') + orderNum)
      command.setText(20, 20 + 40, font, 0, 1, 1, internal ? ('装备编号：' + (care.serials || '')) : (maskedName + " " + maskedCell))
      command.setText(20, 20 + 40 + 40, font, 0, 1, 1, type + "：" + brand + " 长度：" + scale)
      if (extras != '') {
        // 含包 / 含杖：标在右上角（订单号、姓名手机号右边的空位，二维码上方），只有一个时放大一倍更醒目
        command.setText(420, 45, font, 0, extras.length > 2 ? 1 : 2, extras.length > 2 ? 1 : 2, extras)
      }
      if (edge.toString() == '1') {
        command.setText(20, 20 + 40 + 40 + 55, font, 0, 1, 1, "修刃 " + degree + "：")
      }
      else if (summer){
        command.setText(20, 20 + 40 + 40 + 55, font, 0, 1, 1, "非雪季养护 " + degree + "：")
      }
      if (more != '') {
        command.setText(300, 20 + 40 + 40 + 55, font, 0, 1, 1, "其他：" + more)
      }
      if (memo != undefined && memo != '') {
        command.setText(200, 20 + 40 + 40 + 55 + 35, font, 0, 1, 1, "注：" + memo)
      }
      if (candle.toString() == '1' || care.maintain_board == 1) {
        // 养板与热蜡同一类业务、互斥：养板那行写「养板：」，其余照旧
        command.setText(20, 20 + 40 + 40 + 55 + 55, font, 0, 1, 1, care.maintain_board == 1 ? "养板：" : "热打蜡：")
        // 热蜡 / 养板后二选一：刮蜡（做刮蜡工序）/ 封板（不刮蜡，取板后赠开板刮蜡券）
        command.setText(20, 20 + 40 + 40 + 55 + 55 + 55, font, 0, 1, 1, care.seal_board == 1 ? "封板（不刮蜡）" : "刮蜡：")
      }
      else if (care.free_wax == 1){
        command.setText(20, 20 + 40 + 40 + 55 + 55, font, 0, 1, 1, "机打蜡：")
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
      command.setText(290, 20 + 40 + 40 + 55 + 55 + 55 + 50, "TSS24.BF2", 0, 1, 1, orderInfoStr)
      command.setText(20, 20 + 40 + 40 + 55 + 55 + 55 + 50, font, 0, 1, 1, priceStr)
      if (!internal) command.setText(20, 350, font, 0, 1, 1, "取板 " + pickDateTitle + " " + pickDateStr)
      command.setText(300, 350, font, 0, 1, 1, "订单日期：" + orderDateStr)
      // 二维码使用短链接 care_order_detail，由公众平台扫码规则映射到新版养护详情页。
      // 小程序页面路径与二维码链接路径分别配置，已打印标签保留原链接。
      // 2026-07-21 cellWidth 3→4（放大二维码，跟食材过期提醒标签同一次调优诉求）+ x 从 400 左移到 360，
      // 留够右侧安全边距防止在 75mm 标签宽度上出边被裁——见 x=300 处"其他："/"注："两个可选文本字段
      // 与二维码共享同一竖向区间（y≈150-190），若这两个字段实际内容较长，理论上仍可能与放大后的二维码
      // 左边缘重叠，需要下一批真机打印时留意实际效果
      var qrCodeText = 'https://mini.snowmeet.top/mapp/admin/care/care_order_detail?orderId=' + that.data.order.id.toString() + '&careId=' + care.id.toString()
      command.setQrcode(360, 20 + 40 + 65 + 25, "L", 4, "M", qrCodeText)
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
      var index = 0
      if (care.free_wax == 1 || care.urgent == 1) {
        for (var i = 0; i < printers.length; i++) {
          var printer = printers[i]
          if (printer.printer.color == 'red') {
            index = i
          }
        }
      }
      else if (care.entertain || care.warranty) {
        for (var i = 0; i < printers.length; i++) {
          var printer = printers[i]
          if (printer.printer.color == 'yellow') {
            index = i
          }
        }
      }
      else {
        index = 0
      }
      return index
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
