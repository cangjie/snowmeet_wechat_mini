const test = require('node:test')
const assert = require('node:assert/strict')
const price = require('../utils/rent_date_price.js')
const util = require('../utils/util.js')

const prices = [
  { day_type: '周末', rent_type: '日场', scene: '门市', price: 360 },
  { day_type: '周末', rent_type: '下午场', scene: '门市', price: 300 },
  { day_type: '周末', rent_type: '夜场', scene: '门市', price: 200 }
]

test('旗舰店当天任何起租时间都选择日场，其他门店保留时段价格', () => {
  for (const hour of [9, 14, 17, 23]) {
    const now = new Date(2026, 11, 13, hour)
    assert.equal(price.rentTypeForDate('2026-12-13', now, '崇礼旗舰店'), '日场')
    assert.equal(price.catalogPriceFor(prices, '2026-12-13', now, '崇礼旗舰店').price, 360)
    assert.equal(price.repricePreset(null, prices, '2026-12-13', now, '崇礼旗舰店').price, 360)
  }
  assert.equal(price.rentTypeForDate('2026-12-13', new Date(2026, 11, 13, 17), '万龙服务中心'), '夜场')
})

test('开单创建价格预设时旗舰店取日场，其他门店仍按夜场', () => {
  const RealDate = Date
  class EveningDate extends RealDate {
    constructor(...args) { super(...(args.length ? args : [2026, 11, 13, 17, 0, 0])) }
    static now() { return new RealDate(2026, 11, 13, 17).getTime() }
  }
  try {
    global.Date = EveningDate
    const flagship = { priceList: prices, pricePresets: [] }
    const other = { priceList: prices, pricePresets: [] }
    const today = new RealDate(2026, 11, 13)
    util.createRentalDetail(flagship, today, today, '崇礼旗舰店')
    util.createRentalDetail(other, today, today, '万龙服务中心')
    assert.equal(flagship.pricePresets[0].price, 360)
    assert.equal(flagship.pricePresets[0].rent_type, '日场')
    assert.equal(other.pricePresets[0].price, 200)
  } finally { global.Date = RealDate }
})
