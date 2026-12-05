// 品牌列表页：看、搜、改名、合并、隐藏。后端接口用假的 data.js 代替。
const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const path = require('node:path')
const { loadPage, settle, tap } = require('./reception_harness.js')

const root = path.join(__dirname, '..')
const read = file => fs.readFileSync(path.join(root, file), 'utf8')
const brandAdmin = () => require('../utils/brand_admin.js')

const PAGE = 'pages/careadmin/brand_list/brand_list.js'

const row = (id, type, name, extra) => Object.assign({
  id, brand_type: type, brand_name: name, chinese_name: '', displayedName: name,
  hidden: false, aliases: [], careCount: 0, equipmentCount: 0
}, extra || {})

const boards = () => [
  row(1, '单板', 'ABBA', { chinese_name: 'ABBA', displayedName: 'ABBA/ABBA', hidden: true, careCount: 12, equipmentCount: 5 }),
  row(2, '单板', 'Korua', { chinese_name: '科鲁亚', displayedName: 'Korua/科鲁亚', careCount: 9, equipmentCount: 6, aliases: ['Kobua'] }),
  row(3, '单板', 'koyua', { careCount: 6, equipmentCount: 6 })
]
const skis = () => [row(11, '双板', 'Atomic', { chinese_name: '阿托米克', displayedName: 'Atomic/阿托米克', careCount: 512, equipmentCount: 388 })]

const preview = { fromId: 3, fromName: 'koyua', toId: 2, toName: 'Korua', careCount: 6, equipmentCount: 6, cardCount: 0, hidesAfterMerge: false }

function fakeData(options) {
  const o = Object.assign({ canManage: true }, options || {})
  const calls = []
  const answer = (name, args, value) => {
    calls.push([name].concat(args))
    return o.fail === name ? Promise.reject('失败原因') : Promise.resolve(value)
  }
  return {
    calls,
    getBrandAdminListPromise: (type, key) => answer('list', [type, key],
      { canManage: o.canManage, brands: type === '单板' ? boards() : skis() }),
    renameBrandPromise: (id, brandName, chineseName, key) => answer('rename', [id, brandName, chineseName, key], row(id, '单板', brandName)),
    setBrandHiddenPromise: (id, hidden, key) => answer('hidden', [id, hidden, key], row(id, '单板', 'x', { hidden })),
    previewBrandMergePromise: (fromId, toId, key) => answer('preview', [fromId, toId, key], o.preview || preview),
    mergeBrandPromise: (fromId, toId, key) => answer('merge', [fromId, toId, key], { batch: 1, careCount: 6, equipmentCount: 6, cardCount: 0 })
  }
}

// 假的 wx：记下弹过什么，按 choose / confirm 回答
function fakeWx(options) {
  const o = options || {}
  // hides：微信里 hideLoading 会连提示气泡一起关掉，失败后调它，后端返回的原因就看不见了
  const shown = { sheets: [], modals: [], toasts: [], navs: [], hides: 0 }
  global.wx = {
    showActionSheet({ itemList, success, fail }) {
      shown.sheets.push(itemList)
      const index = typeof o.choose === 'string' ? itemList.indexOf(o.choose) : -1
      if (index >= 0) success({ tapIndex: index })
      else if (fail) fail({ errMsg: 'showActionSheet:fail cancel' })
    },
    showModal(args) {
      shown.modals.push(args)
      args.success({ confirm: o.confirm !== false, cancel: o.confirm === false })
    },
    showToast(args) { shown.toasts.push(args.title) },
    navigateTo(args) { shown.navs.push(args.url) },
    stopPullDownRefresh() {},
    setNavigationBarTitle() {},
    showLoading() {},
    hideLoading() { shown.hides++ },
    hideToast() { shown.hides++ }
  }
  return shown
}

async function open(options, wxOptions) {
  const shown = fakeWx(wxOptions)
  global.getApp = () => ({ globalData: { sessionKey: 'KEY' }, loginPromiseNew: Promise.resolve() })
  const data = fakeData(options)
  const page = loadPage(PAGE, data)
  page.onLoad({})
  page.onShow()
  await settle()
  return { page, data, shown }
}
const named = (data, name) => data.calls.filter(c => c[0] === name)
const ids = rows => rows.map(r => r.id)

test('搜索匹配英文名、中文名、旧名字，不分大小写；空关键字返回全部且顺序不变', () => {
  const { filterBrands } = brandAdmin()
  assert.deepStrictEqual(ids(filterBrands(boards(), '')), [1, 2, 3])
  assert.deepStrictEqual(ids(filterBrands(boards(), '   ')), [1, 2, 3])
  assert.deepStrictEqual(ids(filterBrands(boards(), 'KORU')), [2])
  assert.deepStrictEqual(ids(filterBrands(boards(), '科鲁')), [2])
  assert.deepStrictEqual(ids(filterBrands(boards(), 'kobu')), [2])
  assert.deepStrictEqual(ids(filterBrands(boards(), ' ko ')), [2, 3])
  assert.deepStrictEqual(ids(filterBrands(boards(), '没有这个')), [])
  // 中文名、旧名字缺失时不报错
  assert.deepStrictEqual(ids(filterBrands([{ id: 9, brand_name: 'Head' }], 'hea')), [9])
})

test('条数和旧名字的文字', () => {
  const { countsText, aliasText } = brandAdmin()
  assert.strictEqual(countsText({ careCount: 512, equipmentCount: 388 }), '养护 512 · 装备 388')
  assert.strictEqual(countsText({ careCount: 0, equipmentCount: 0 }), '养护 0 · 装备 0')
  assert.strictEqual(aliasText({ aliases: ['Kobua'] }), '旧名字：Kobua')
  assert.strictEqual(aliasText({ aliases: ['Kobua', 'koyua'] }), '旧名字：Kobua、koyua')
  assert.strictEqual(aliasText({ aliases: [] }), '')
  assert.strictEqual(aliasText({}), '')
})

test('合并确认框的文字', () => {
  const { mergeConfirmText } = brandAdmin()
  assert.strictEqual(mergeConfirmText(preview),
    '把「koyua」合并到「Korua」\n养护记录 6 条、顾客装备 6 件、季卡 0 张会改过去。\n合并后「koyua」就没有了，小程序里不能撤销。')
  assert.strictEqual(mergeConfirmText(Object.assign({}, preview, { hidesAfterMerge: true })),
    '把「koyua」合并到「Korua」\n养护记录 6 条、顾客装备 6 件、季卡 0 张会改过去。\n合并后「koyua」就没有了，小程序里不能撤销。\n「Korua」是隐藏品牌，合并后选品牌时看不到它。')
})

test('打开页面先看单板，行上有名字、条数、旧名字和已隐藏，顺序用后端返回的', async () => {
  const { page, data } = await open()
  assert.deepStrictEqual(named(data, 'list'), [['list', '单板', 'KEY']])
  assert.deepStrictEqual(ids(page.data.rows), [1, 2, 3])
  assert.strictEqual(page.data.rows[1].displayedName, 'Korua/科鲁亚')
  assert.strictEqual(page.data.rows[1]._counts, '养护 9 · 装备 6')
  assert.strictEqual(page.data.rows[1]._aliases, '旧名字：Kobua')
  assert.strictEqual(page.data.rows[0].hidden, true)
  assert.strictEqual(page.data.canManage, true)
})

test('切页签请求对应类型', async () => {
  const { page, data } = await open()
  page.onTabTap(tap({ type: '双板' }))
  await settle()
  assert.deepStrictEqual(named(data, 'list')[1], ['list', '双板', 'KEY'])
  assert.deepStrictEqual(ids(page.data.rows), [11])
  // 点当前页签不重复请求
  page.onTabTap(tap({ type: '双板' }))
  await settle()
  assert.strictEqual(named(data, 'list').length, 2)
})

test('慢的旧页签结果不盖掉当前页签', async () => {
  fakeWx()
  global.getApp = () => ({ globalData: { sessionKey: 'KEY' }, loginPromiseNew: Promise.resolve() })
  const data = fakeData()
  let releaseBoards = null
  const plain = data.getBrandAdminListPromise
  data.getBrandAdminListPromise = (type, key) => type === '单板'
    ? new Promise(r => { releaseBoards = () => r({ canManage: true, brands: boards() }) })
    : plain(type, key)
  const page = loadPage(PAGE, data)
  page.onLoad({})
  page.onShow()
  await settle()
  page.onTabTap(tap({ type: '双板' }))
  await settle()
  releaseBoards()
  await settle()
  assert.deepStrictEqual(ids(page.data.rows), [11])
})

test('搜索框过滤当前页签', async () => {
  const { page } = await open()
  page.onSearchInput({ detail: { value: 'kobua' } })
  assert.deepStrictEqual(ids(page.data.rows), [2])
  page.onSearchInput({ detail: { value: '' } })
  assert.deepStrictEqual(ids(page.data.rows), [1, 2, 3])
})

test('不能管理的人点一行只看到「查看所有订单」，看不到改名/合并/隐藏', async () => {
  const { page, data, shown } = await open({ canManage: false }, { choose: '改名' })
  page.onRowTap(tap({ id: 3 }))
  await settle()
  assert.deepStrictEqual(shown.sheets, [['查看所有订单']])
  assert.strictEqual(page.data.rename.show, false)
  assert.strictEqual(data.calls.filter(c => c[0] !== 'list').length, 0)
})

test('点一行的菜单：显示中的品牌是“隐藏”，隐藏中的是“取消隐藏”，都带“查看所有订单”', async () => {
  const { page, shown } = await open()
  page.onRowTap(tap({ id: 3 }))
  page.onRowTap(tap({ id: 1 }))
  await settle()
  assert.deepStrictEqual(shown.sheets, [
    ['改名', '合并到…', '隐藏', '查看所有订单'],
    ['改名', '合并到…', '取消隐藏', '查看所有订单']
  ])
})

test('点「查看所有订单」跳转到养护订单列表页并带品牌参数', async () => {
  const { page, shown } = await open({}, { choose: '查看所有订单' })
  page.onRowTap(tap({ id: 2 }))
  await settle()
  assert.deepStrictEqual(shown.navs, [
    '/pages/admin/care/care_order_list?brandId=2&brandName=' + encodeURIComponent('Korua/科鲁亚')
      + '&brandType=' + encodeURIComponent('单板')
  ])
})

test('改名弹层带当前值，成功后关掉并重新拉列表', async () => {
  const { page, data } = await open({}, { choose: '改名' })
  page.onRowTap(tap({ id: 2 }))
  assert.strictEqual(page.data.rename.show, true)
  assert.strictEqual(page.data.rename.brandName, 'Korua')
  assert.strictEqual(page.data.rename.chineseName, '科鲁亚')
  page.onRenameInput({ currentTarget: { dataset: { field: 'brandName' } }, detail: { value: 'Korua2' } })
  page.onRenameInput({ currentTarget: { dataset: { field: 'chineseName' } }, detail: { value: '' } })
  page.onConfirmRename()
  await settle()
  assert.deepStrictEqual(named(data, 'rename'), [['rename', 2, 'Korua2', '', 'KEY']])
  assert.strictEqual(page.data.rename.show, false)
  assert.strictEqual(named(data, 'list').length, 2)
})

test('改名被后端拒绝时弹层和输入保留，不重新拉列表，可以再试', async () => {
  const { page, data } = await open({ fail: 'rename' }, { choose: '改名' })
  page.onRowTap(tap({ id: 2 }))
  page.onRenameInput({ currentTarget: { dataset: { field: 'brandName' } }, detail: { value: 'koyua' } })
  page.onConfirmRename()
  await settle()
  assert.strictEqual(page.data.rename.show, true)
  assert.strictEqual(page.data.rename.brandName, 'koyua')
  assert.strictEqual(named(data, 'list').length, 1)
  page.onConfirmRename()
  await settle()
  assert.strictEqual(named(data, 'rename').length, 2)
})

test('改名时连点两下只提交一次', async () => {
  const { page, data } = await open({}, { choose: '改名' })
  page.onRowTap(tap({ id: 2 }))
  page.onConfirmRename()
  page.onConfirmRename()
  await settle()
  assert.strictEqual(named(data, 'rename').length, 1)
})

test('合并目标不含自己、含隐藏品牌，可以搜索', async () => {
  const { page } = await open({}, { choose: '合并到…' })
  page.onRowTap(tap({ id: 3 }))
  assert.strictEqual(page.data.merge.show, true)
  assert.strictEqual(page.data.merge.fromName, 'koyua')
  assert.deepStrictEqual(ids(page.data.merge.targets), [1, 2])
  page.onMergeSearchInput({ detail: { value: 'kobua' } })
  assert.deepStrictEqual(ids(page.data.merge.targets), [2])
  // 搜自己的名字也不能把自己选进来
  page.onMergeSearchInput({ detail: { value: 'koyua' } })
  assert.deepStrictEqual(ids(page.data.merge.targets), [])
})

test('列表里搜过之后选合并目标，仍然是整个类型里挑', async () => {
  const { page } = await open({}, { choose: '合并到…' })
  page.onSearchInput({ detail: { value: 'koyua' } })
  page.onRowTap(tap({ id: 3 }))
  assert.deepStrictEqual(ids(page.data.merge.targets), [1, 2])
})

test('确认框文字等于 mergeConfirmText；点取消不合并', async () => {
  const { page, data, shown } = await open({}, { choose: '合并到…', confirm: false })
  page.onRowTap(tap({ id: 3 }))
  page.onPickMergeTarget(tap({ id: 2 }))
  await settle()
  assert.deepStrictEqual(named(data, 'preview'), [['preview', 3, 2, 'KEY']])
  assert.strictEqual(shown.modals.length, 1)
  assert.strictEqual(shown.modals[0].content, brandAdmin().mergeConfirmText(preview))
  assert.strictEqual(shown.modals[0].cancelText, '取消')
  assert.strictEqual(shown.modals[0].confirmText, '合并')
  assert.strictEqual(named(data, 'merge').length, 0)
  assert.strictEqual(named(data, 'list').length, 1)
  // 取消后选目标的弹层还在，可以换一个
  assert.strictEqual(page.data.merge.show, true)
})

test('确认合并只调一次，关掉弹层并重新拉列表', async () => {
  const { page, data } = await open({}, { choose: '合并到…' })
  page.onRowTap(tap({ id: 3 }))
  page.onPickMergeTarget(tap({ id: 2 }))
  page.onPickMergeTarget(tap({ id: 2 }))
  await settle()
  assert.deepStrictEqual(named(data, 'merge'), [['merge', 3, 2, 'KEY']])
  assert.strictEqual(page.data.merge.show, false)
  assert.strictEqual(named(data, 'list').length, 2)
})

for (const step of ['preview', 'merge']) {
  test('合并在' + (step === 'preview' ? '查条数' : '提交') + '时失败：弹层保留，可以再试，不重新拉列表', async () => {
    const { page, data, shown } = await open({ fail: step }, { choose: '合并到…' })
    page.onRowTap(tap({ id: 3 }))
    page.onPickMergeTarget(tap({ id: 2 }))
    await settle()
    assert.strictEqual(page.data.merge.show, true)
    assert.strictEqual(named(data, 'list').length, 1)
    assert.strictEqual(shown.hides, 0, '失败原因的提示不能被关掉')
    page.onPickMergeTarget(tap({ id: 2 }))
    await settle()
    assert.strictEqual(named(data, step).length, 2)
  })
}

test('合并进行中弹层关不掉', async () => {
  const { page, data } = await open({}, { choose: '合并到…' })
  let release = null
  data.mergeBrandPromise = () => new Promise(r => { release = r })
  page.onRowTap(tap({ id: 3 }))
  page.onPickMergeTarget(tap({ id: 2 }))
  await settle()
  page.onCloseMerge()
  assert.strictEqual(page.data.merge.show, true)
  assert.strictEqual(page.data.merge.busy, true)
  release({})
  await settle()
  assert.strictEqual(page.data.merge.show, false)
})

test('隐藏、取消隐藏成功后重新拉列表', async () => {
  const hide = await open({}, { choose: '隐藏' })
  hide.page.onRowTap(tap({ id: 3 }))
  await settle()
  assert.deepStrictEqual(named(hide.data, 'hidden'), [['hidden', 3, true, 'KEY']])
  assert.strictEqual(named(hide.data, 'list').length, 2)

  const show = await open({}, { choose: '取消隐藏' })
  show.page.onRowTap(tap({ id: 1 }))
  await settle()
  assert.deepStrictEqual(named(show.data, 'hidden'), [['hidden', 1, false, 'KEY']])
  assert.strictEqual(named(show.data, 'list').length, 2)
})

test('data.js 的五个接口：地址、方法和请求体对得上后端', async () => {
  const requests = []
  const dataPath = require.resolve('../utils/data.js')
  delete require.cache[dataPath]
  global.getApp = () => ({ globalData: { requestPrefix: 'https://x/api/' } })
  global.wx = {
    request({ url, method, data, success }) {
      requests.push([method, url, data])
      success({ statusCode: 200, data: { code: 0, data: null } })
    },
    showToast() {}
  }
  const data = require('../utils/data.js')
  const log = console.log
  console.log = () => {}
  try {
    await data.getBrandAdminListPromise('单板', 'a+b')
    await data.renameBrandPromise(2, 'Korua', '', 'a+b')
    await data.setBrandHiddenPromise(2, true, 'a+b')
    await data.previewBrandMergePromise(3, 2, 'a+b')
    await data.mergeBrandPromise(3, 2, 'a+b')
  } finally {
    console.log = log
    delete require.cache[dataPath]
  }
  const key = 'sessionKey=a%2Bb'
  assert.deepStrictEqual(requests, [
    ['GET', 'https://x/api/Brand/GetBrandAdminList?type=' + encodeURIComponent('单板') + '&' + key, undefined],
    ['POST', 'https://x/api/Brand/RenameBrand?' + key, { id: 2, brandName: 'Korua', chineseName: '' }],
    ['POST', 'https://x/api/Brand/SetBrandHidden?' + key, { id: 2, hidden: true }],
    ['GET', 'https://x/api/Brand/PreviewMerge?fromId=3&toId=2&' + key, undefined],
    ['POST', 'https://x/api/Brand/MergeBrand?' + key, { fromId: 3, toId: 2 }]
  ])
})

test('分包登记了页面，养护菜单有入口并能跳过去', () => {
  const appJson = JSON.parse(read('app.json'))
  const packages = appJson.subPackages || appJson.subpackages
  const careadmin = packages.find(p => p.root === 'pages/careadmin')
  assert.ok(careadmin.pages.includes('brand_list/brand_list'))
  for (const ext of ['js', 'json', 'wxml', 'wxss']) {
    assert.ok(fs.existsSync(path.join(root, 'pages/careadmin/brand_list/brand_list.' + ext)), ext)
  }
  assert.match(read('pages/admin/admin.wxml'), /<mp-cell id="care_brand_list" value="【养护】品牌列表" bindtap="nav" ><\/mp-cell>/)

  let admin = null
  const visited = []
  global.getApp = () => ({ globalData: {} })
  global.wx = { navigateTo: ({ url }) => visited.push(url) }
  const adminPath = require.resolve('../pages/admin/admin.js')
  delete require.cache[adminPath]
  global.Page = definition => { admin = definition }
  try { require(adminPath) } finally { delete global.Page; delete require.cache[adminPath] }
  admin.nav({ currentTarget: { id: 'care_brand_list' } })
  assert.deepStrictEqual(visited, ['/pages/careadmin/brand_list/brand_list'])
})

test('页面把事件接到了对应的方法上', () => {
  const wxml = read('pages/careadmin/brand_list/brand_list.wxml')
  const page = loadPage(PAGE, fakeData())
  const handlers = [...wxml.matchAll(/(?:bind|catch)(?:tap|input|touchmove|change)="(\w+)"/g)].map(m => m[1])
  for (const name of handlers) assert.strictEqual(typeof page[name], 'function', name)
  for (const name of ['onTabTap', 'onSearchInput', 'onRowTap', 'onRenameInput', 'onConfirmRename', 'onMergeSearchInput', 'onPickMergeTarget']) {
    assert.ok(handlers.includes(name), name + ' 没有绑定')
  }
})
