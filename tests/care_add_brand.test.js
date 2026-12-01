// 「＋ 新增品牌」：四个页面发完请求后，要选中服务端实际用上的那个品牌。
// 新接口 Care/AddBrandByStaff 返回 { used, aliasName, brands }；认不认得出、新建与否都由服务端定。
const test = require('node:test')
const assert = require('node:assert/strict')
const { loadComponent, loadPage, settle } = require('./reception_harness')

const SKI = [{ id: 1, brand_name: 'Atomic', displayedName: 'Atomic/阿托米克' }]
const OLD_BRAND = 'Atomic/阿托米克'
const YONEX = { id: 2, brand_name: 'YONEX', displayedName: 'YONEX/尤尼克斯' }
const KORUA = { id: 5, brand_name: 'Korua', displayedName: 'Korua/科鲁亚' }
const ABBA = { id: 9, brand_name: 'ABBA', displayedName: 'ABBA/ABBA', hidden: true }

const answer = (used, brands, aliasName) => ({ used, aliasName: aliasName || null, brands: brands || SKI.concat(used ? [used] : []) })

function globals(t) {
  const toasts = []
  const oldApp = global.getApp
  const oldWx = global.wx
  global.getApp = () => ({ globalData: { sessionKey: 'sk', requestPrefix: 'https://api.test/api/' }, loginPromiseNew: Promise.resolve() })
  global.wx = { showToast: (o) => toasts.push(o.title), showModal: (o) => o.success && o.success({ confirm: false }), previewImage() {} }
  t.after(() => { global.getApp = oldApp; global.wx = oldWx })
  return toasts
}

// 假的 data.js：server(brandName, chineseName) 的返回值就是接口结果；抛出的值当作请求层的 reject
const fakeAdd = (server) => async (type, brandName, chineseName, sessionKey) => {
  assert.equal(type, '双板')
  assert.equal(sessionKey, 'sk')
  return server(brandName, chineseName)
}

const PAGES = [
  {
    name: '开单页',
    keepsOldBrandWhenMissing: false,
    run(t, input, server) {
      const toasts = globals(t)
      const form = loadComponent('components/reception/care_recept_form/care_recept_form.js', {
        IMAGE_HOST: 'https://img.test',
        getMemberTicketsPromise: async () => [],
        getMemberCardsPromise: async () => [],
        getMemberAssetsByStaffPromise: async () => ({ depositTotal: 0 }),
        getMemberEquipmentsByStaffPromise: async () => [],
        getMemberCaredEquipmentsPromise: async () => [],
        calcCareChargePromise: async (req) => ({ care: Object.assign({}, req.care) }),
        addCareBrandPromise: fakeAdd(server)
      })
      Object.assign(form.data, {
        memberId: 301, shop: '崇礼旗舰店', newCardMode: '', skiBrandList: SKI.slice(), boardBrandList: [],
        cares: [{ id: 0, timeStamp: 1, equipment: '双板', brand: OLD_BRAND, careImages: [] }]
      })
      form._refreshCares()
      form.data.addBrand = Object.assign({ show: true, cidx: 0 }, input)
      form.onAddBrandConfirm()
      return {
        toasts,
        brand: () => form.data.displayCares[0].brand,
        names: () => form.data.skiBrandList.map((b) => b.displayedName),
        dialogOpen: () => form.data.addBrand.show
      }
    }
  },
  {
    name: '订单详情页',
    keepsOldBrandWhenMissing: true,
    tail: ['新增品牌'],
    run(t, input, server) {
      const toasts = globals(t)
      const page = loadPage('pages/admin/care/care_order_detail/care_order_detail.js', {
        IMAGE_HOST: 'https://img.test',
        addCareBrandPromise: fakeAdd(server)
      })
      page.data.skiBrandList = SKI.slice()
      page.data.cares = [{ id: 7, equipment: '双板', brand: OLD_BRAND, _brandIndex: 0 }]
      page.data.addBrand = Object.assign({ show: true, cidx: 0 }, input)
      page.onAddBrandConfirm()
      return {
        toasts,
        brand: () => page.data.cares[0].brand,
        names: () => page.data.skiBrandList.map((b) => b.displayedName),
        pickedIndex: () => page.data.cares[0]._brandIndex,
        dialogOpen: () => page.data.addBrand.show
      }
    }
  },
  {
    name: '员工装备页',
    keepsOldBrandWhenMissing: false,
    run(t, input, server) {
      const toasts = globals(t)
      const page = loadPage('pages/careadmin/member_equips/member_equips.js', {
        IMAGE_HOST: 'https://img.test',
        addCareBrandPromise: fakeAdd(server)
      })
      page.data.skiBrandList = SKI.slice()
      page.data.editor = Object.assign({}, page.data.editor, { equipment: '双板', brand: OLD_BRAND })
      page.data.addBrand = Object.assign({ show: true }, input)
      page.onConfirmAddBrand()
      return {
        toasts,
        brand: () => page.data.editor.brand,
        names: () => page.data.skiBrandList.map((b) => b.displayedName),
        pickedIndex: () => page.data.editor.brandIndex,
        dialogOpen: () => page.data.addBrand.show
      }
    }
  },
  {
    name: '次卡使用页',
    keepsOldBrandWhenMissing: false,
    run(t, input, server) {
      const toasts = globals(t)
      const page = loadPage('pages/mine/punchcard_usage.js', { addCareBrandPromise: fakeAdd(server) })
      page.data.equipType = '双板'
      page.data.equipBrand = OLD_BRAND
      page.data.skiBrandList = SKI.slice()
      page.data.addBrand = Object.assign({ show: true }, input)
      page.onAddBrandConfirm()
      return {
        toasts,
        brand: () => page.data.equipBrand,
        names: () => page.data.skiBrandList.map((b) => b.displayedName),
        pickedIndex: () => page.data.brandIndex,
        dialogOpen: () => page.data.addBrand.show
      }
    }
  }
]

for (const p of PAGES) {
  const listWith = (...brands) => SKI.concat(brands).map((b) => b.displayedName).concat(p.tail || [])

  test(`${p.name}：选中服务端实际用上的品牌，下拉列表换成返回的列表，不是旧名字就不提示`, async (t) => {
    const result = p.run(t, { name: ' yonex ', chineseName: '' }, () => answer(YONEX))
    await settle()
    assert.equal(result.brand(), 'YONEX/尤尼克斯')
    assert.deepEqual(result.names(), listWith(YONEX))
    assert.equal(result.dialogOpen(), false)
    assert.ok(!result.toasts.some((title) => /现在用/.test(title)), result.toasts.join())
  })

  test(`${p.name}：英文名和中文名去掉首尾空格再提交，新品牌写进去不带斜杠`, async (t) => {
    const sent = []
    const result = p.run(t, { name: ' cloud ', chineseName: '  ' }, (brandName, chineseName) => {
      sent.push([brandName, chineseName])
      return answer({ id: 3, brand_name: brandName, displayedName: brandName })
    })
    await settle()
    assert.deepEqual(sent, [['cloud', '']])
    assert.equal(result.brand(), 'cloud')
  })

  test(`${p.name}：输入旧名字选中现在的品牌并提示`, async (t) => {
    const result = p.run(t, { name: 'Kobua', chineseName: '' }, () => answer(KORUA, null, 'Kobua'))
    await settle()
    assert.equal(result.brand(), 'Korua/科鲁亚')
    assert.ok(result.toasts.includes('「Kobua」现在用「Korua/科鲁亚」'), result.toasts.join())
  })

  test(`${p.name}：返回里带着隐藏品牌能选上`, async (t) => {
    const result = p.run(t, { name: 'abba', chineseName: '' }, () => answer(ABBA))
    await settle()
    assert.equal(result.brand(), 'ABBA/ABBA')
    assert.deepEqual(result.names(), listWith(ABBA))
    if (result.pickedIndex) assert.equal(result.pickedIndex(), 1)
  })

  // 退回旧接口且列表里认不出时的兜底
  test(`${p.name}：返回里认不出刚加的品牌、又没填中文名时，不写出「名字/」`, async (t) => {
    const result = p.run(t, { name: 'cloud', chineseName: '' }, () => answer(null, SKI.slice()))
    await settle()
    assert.equal(result.brand(), p.keepsOldBrandWhenMissing ? OLD_BRAND : 'cloud')
  })

  test(`${p.name}：服务端拒绝时品牌不变，不用笼统提示盖掉它给的原因`, async (t) => {
    const result = p.run(t, { name: 'cloud', chineseName: '' },
      () => { throw '品牌名太长或保存失败，没有新增' })
    await settle()
    assert.equal(result.brand(), OLD_BRAND)
    assert.ok(!result.toasts.includes('新增品牌失败'), result.toasts.join())
  })

  test(`${p.name}：请求出错又没有原因时补一句新增品牌失败`, async (t) => {
    const result = p.run(t, { name: 'cloud', chineseName: '' }, () => { throw 500 })
    await settle()
    assert.equal(result.brand(), OLD_BRAND)
    assert.ok(result.toasts.includes('新增品牌失败'), result.toasts.join())
  })

  test(`${p.name}：英文名只填了空格时提示必填，不发请求`, async (t) => {
    const sent = []
    const result = p.run(t, { name: '   ', chineseName: '云' }, (brandName) => { sent.push(brandName); return answer(null, SKI.slice()) })
    await settle()
    assert.deepEqual(sent, [])
    assert.ok(result.toasts.some((title) => /英文名称/.test(title)))
    assert.equal(result.brand(), OLD_BRAND)
  })
}

// 真的 data.js，只换掉 wx：respond(url) 给出 { statusCode, data }
async function withRealData(t, respond, run) {
  const events = []
  const oldApp = global.getApp
  const oldWx = global.wx
  const oldLog = console.log
  const dataPath = require.resolve('../utils/data.js')
  delete require.cache[dataPath]
  global.getApp = () => ({ globalData: { requestPrefix: 'https://api.test/api/' } })
  global.wx = {
    request({ url, success }) { events.push(url); success(respond(url)) },
    showToast: (o) => events.push('toast ' + o.title),
    hideToast: () => events.push('hideToast')
  }
  console.log = () => {}
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; console.log = oldLog; delete require.cache[dataPath] })
  try {
    return { events, result: await run(require('../utils/data.js')) }
  } finally {
    console.log = oldLog
  }
}
const query = 'type=' + encodeURIComponent('双板') + '&brandName=YONEX&chineseName=' + encodeURIComponent('尤尼克斯') + '&sessionKey=a%2Bb%3D'

test('addCareBrandPromise：走新接口，原样返回结果', async (t) => {
  const body = answer(YONEX)
  const { events, result } = await withRealData(t, () => ({ statusCode: 200, data: { code: 0, data: body } }),
    (data) => data.addCareBrandPromise('双板', 'YONEX', '尤尼克斯', 'a+b='))
  assert.deepEqual(result, body)
  assert.deepEqual(events, ['https://api.test/api/Care/AddBrandByStaff?' + query])
})

test('addCareBrandPromise：接口不存在（后端退回旧版）时收起 404 提示、改用旧接口，选到刚输入的品牌', async (t) => {
  const brands = SKI.concat([YONEX])
  const { events, result } = await withRealData(t,
    (url) => url.includes('AddBrandByStaff') ? { statusCode: 404, data: '' } : { statusCode: 200, data: { code: 0, data: brands } },
    (data) => data.addCareBrandPromise('双板', 'YONEX', '尤尼克斯', 'a+b='))
  assert.deepEqual(result, { used: YONEX, aliasName: null, brands })
  assert.deepEqual(events, [
    'https://api.test/api/Care/AddBrandByStaff?' + query,
    'toast 404',
    'hideToast',
    'https://api.test/api/Care/UpdateBrandByStaff?' + query
  ])
})

test('addCareBrandPromise：旧接口返回里认不出时 used 为空', async (t) => {
  const { result } = await withRealData(t,
    (url) => url.includes('AddBrandByStaff') ? { statusCode: 404, data: '' } : { statusCode: 200, data: { code: 0, data: SKI } },
    (data) => data.addCareBrandPromise('双板', 'cloud', '', 'sk'))
  assert.deepEqual(result, { used: null, aliasName: null, brands: SKI })
})

for (const [label, response, reason] of [
  ['服务端拒绝', { statusCode: 200, data: { code: 1, message: '没有权限' } }, '没有权限'],
  ['服务器出错', { statusCode: 500, data: '' }, 500]
]) {
  test(`addCareBrandPromise：${label}照样失败，不改用旧接口`, async (t) => {
    const { events } = await withRealData(t, () => response, (data) =>
      assert.rejects(data.addCareBrandPromise('双板', 'YONEX', '尤尼克斯', 'a+b='), (err) => err === reason))
    assert.equal(events.filter((e) => e.startsWith('https')).length, 1)
    assert.ok(!events.includes('hideToast'))
  })
}

test('品牌比对：完全相同的优先，其次才按去空格、不分大小写；空名字什么都认不出', () => {
  const { findBrand, brandText } = require('../utils/brand_match')
  const list = [{ brand_name: 'AXER ', displayedName: 'AXER /x' }, { brand_name: 'axer', displayedName: 'axer' }]
  assert.equal(findBrand(list, 'axer').displayedName, 'axer')
  assert.equal(findBrand(list, 'Axer').displayedName, 'AXER /x')
  assert.equal(findBrand(list, ''), null)
  assert.equal(findBrand(null, 'axer'), null)
  assert.equal(brandText([], 'cloud', '云'), 'cloud/云')
  assert.equal(brandText([], 'cloud', undefined), 'cloud')
})
