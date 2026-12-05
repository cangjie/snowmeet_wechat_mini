const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { loadPage, tap, settle } = require('./reception_harness');
const util = require('../utils/util');

test('筛选日期、所属门店和批次状态后从第一页查询，翻页持续使用已查询条件', async t => {
  const oldApp = global.getApp, oldWx = global.wx, oldRequest = util.performWebRequest;
  const requests = [];
  global.getApp = () => ({ globalData: { sessionKey: 's', requestPrefix: 'https://example.test/' }, loginPromiseNew: Promise.resolve() });
  global.wx = { showToast() {} };
  util.performWebRequest = async url => {
    requests.push(new URL(url).searchParams);
    const page = requests[requests.length - 1].get('page');
    return { total: 2, completed: 0, cancelled: 0, batchTotal: 2, staffStats: [], items: [{ id: +page, cares: [] }] };
  };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; util.performWebRequest = oldRequest; });
  const page = loadPage('pages/careadmin/internal_list/internal_list.js', {});
  await page.onShow();
  page.onDateRangeChange({ detail: { startDate: '2026-12-01', endDate: '2026-12-05' } });
  page.shopSelected({ detail: { shop: '万龙体验中心' } });
  page.selectStatus(tap({ value: '进行中' }));
  page.more();
  await settle();
  assert.equal(requests[1].get('page'), '2');
  assert.equal(requests[1].get('status'), '全部');
  assert.equal(requests[1].get('shop'), '');
  page.query();
  await settle();
  assert.equal(requests[2].get('page'), '1');
  assert.equal(requests[2].get('startDate'), '2026-12-01');
  assert.equal(requests[2].get('endDate'), '2026-12-05');
  assert.equal(requests[2].get('shop'), '万龙体验中心');
  assert.equal(requests[2].get('status'), '进行中');
  assert.equal(page.data.items.length, 1);
  page.more();
  await settle();
  assert.equal(requests[3].get('page'), '2');
  assert.equal(requests[3].get('status'), '进行中');
});

test('内部养护列表使用统一门店和日期组件，提供全部批次状态', t => {
  const oldApp = global.getApp;
  global.getApp = () => ({ globalData: {} });
  t.after(() => { global.getApp = oldApp; });
  const page = loadPage('pages/careadmin/internal_list/internal_list.js', {});
  assert.deepEqual(page.data.statuses, ['全部', '未开始', '进行中', '已完成', '已取消']);
  const base = path.join(__dirname, '../pages/careadmin/internal_list/internal_list');
  const wxml = fs.readFileSync(base + '.wxml', 'utf8');
  const json = JSON.parse(fs.readFileSync(base + '.json', 'utf8'));
  assert.equal(json.usingComponents['date-range-picker'], '/components/date-range-picker/index');
  assert.equal(json.usingComponents['shop-selector'], '/components/shop_selector/shop_selector');
  assert.match(wxml, /所属门店/);
  assert.match(wxml, /批次状态/);
  assert.match(wxml, /defaultShop="全部门店"/);
  assert.match(wxml, /bindtap="query"/);
});
