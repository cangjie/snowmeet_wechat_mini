// 打印弹窗自动连打印机：今日取板先连红色那台，连不上再换别的（用户 2026-12-12 要求）
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadComponent, settle } = require('./reception_harness');
const util = require('../utils/util.js');

const FILE = 'components/care/print_care_label.js';
const TODAY = '2026-12-12T00:00:00';

function setup(t, careExtra, colors, { now = '2026-12-12T15:00:00', fakeData = {} } = {}) {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(now).getTime() });
  const previous = { app: global.getApp, wx: global.wx, connect: util.connectBLEPromise, scan: util.getBLEDeviceNameListInRangePromise };
  const tried = [], timeouts = [], pending = {};
  global.getApp = () => ({ globalData: {} });
  global.wx = {
    showToast() {}, onBLEConnectionStateChange() {}, offBLEConnectionStateChange() {},
    closeBLEConnection: o => o.complete && o.complete({}),
  };
  util.connectBLEPromise = (id, timeout) => {
    tried.push(id); timeouts.push(timeout);
    return new Promise((resolve, reject) => { pending[id] = { resolve, reject }; });
  };
  t.after(() => {
    global.getApp = previous.app; global.wx = previous.wx;
    util.connectBLEPromise = previous.connect; util.getBLEDeviceNameListInRangePromise = previous.scan;
  });
  const care = Object.assign({ id: 1, shop: '万龙服务中心', create_date: '2026-10-25T12:11:00', urgent: 0 }, careExtra);
  const order = { id: 2, biz_date: '2026-10-25T12:11:00' };
  const component = loadComponent(FILE, fakeData, { care, order, type: 'label' });
  component.data.availablePrinters = colors.map((color, i) => ({ deviceId: 'd' + i, status: '未连接', printer: { name: 'P' + i, color } }));
  return {
    component, tried, timeouts,
    status: () => component.data.availablePrinters.map(p => p.status),
    fail: async id => { pending[id].reject('链接失败'); await settle(); },
    succeed: async id => { pending[id].resolve({ deviceId: id }); await settle(); },
  };
}

test('今日取板：默认连红色打印机，连上就停', async t => {
  const s = setup(t, { member_pick_date: TODAY }, ['white', 'red', 'yellow']);
  s.component.autoConnect();
  assert.deepEqual(s.tried, ['d1']);
  await s.succeed('d1');
  assert.deepEqual(s.status(), ['未连接', '已连接', '未连接']);
  assert.deepEqual(s.tried, ['d1']);
  assert.ok(s.timeouts[0] > 0, '要带超时，否则连不上时可能一直不回调');
});

test('今日取板：红色连不上再联其他的，另一台红色排在前面', async t => {
  const s = setup(t, { member_pick_date: TODAY }, ['white', 'red', 'yellow', 'red']);
  s.component.autoConnect();
  await s.fail('d3');
  await s.fail('d1');
  await s.succeed('d0');
  assert.deepEqual(s.tried, ['d3', 'd1', 'd0']);
  assert.deepEqual(s.status(), ['已连接', '连接失败', '未连接', '连接失败']);
});

test('今日取板：全都连不上时每台只试一次', async t => {
  const s = setup(t, { member_pick_date: TODAY }, ['white', 'red']);
  s.component.autoConnect();
  await s.fail('d1');
  await s.fail('d0');
  assert.deepEqual(s.tried, ['d1', 'd0']);
  assert.deepEqual(s.status(), ['连接失败', '连接失败']);
});

test('不是今日取板：和原来一样，连不上不自动换', async t => {
  const s = setup(t, { member_pick_date: '2026-12-13T00:00:00' }, ['white', 'red']);
  s.component.autoConnect();
  await s.fail('d0');
  assert.deepEqual(s.tried, ['d0']);
});

for (const [name, careExtra, colors, now, expected] of [
  ['昨天开单、没填取板日期（次日就是今天）连红色', {}, ['white', 'red', 'yellow'], '2026-10-26T09:00:00', 'd1'],
  ['今天开单、没填取板日期（次日是明天）连第一台', {}, ['white', 'red', 'yellow'], '2026-10-25T09:00:00', 'd0'],
  ['今日取板的招待单：红色优先于黄色', { entertain: true, member_pick_date: TODAY }, ['white', 'red', 'yellow'], '2026-12-12T09:00:00', 'd1'],
  ['不是今天的招待单仍连黄色', { entertain: true, member_pick_date: '2026-12-14T00:00:00' }, ['white', 'red', 'yellow'], '2026-12-12T09:00:00', 'd2'],
  ['今日取板的质保单、附近没有红色：仍连黄色', { warranty: true, member_pick_date: TODAY }, ['white', 'yellow'], '2026-12-12T09:00:00', 'd1'],
  ['今日取板、附近没有红色：连第一台', { member_pick_date: TODAY }, ['white', 'yellow'], '2026-12-12T09:00:00', 'd0'],
]) {
  test(name, async t => {
    const s = setup(t, careExtra, colors, { now });
    s.component.autoConnect();
    assert.deepEqual(s.tried, [expected]);
  });
}

test('自动换打印机途中店员手动点了一台：不再自动换，迟到的失败只记在原来那台上', async t => {
  const s = setup(t, { member_pick_date: TODAY }, ['white', 'red', 'yellow']);
  s.component.autoConnect();
  s.component.connectDeviceManual({ currentTarget: { id: '2' } });
  await s.fail('d1');
  assert.deepEqual(s.tried, ['d1', 'd2']);
  assert.equal(s.status()[2], '连接中');
  await s.succeed('d2');
  assert.deepEqual(s.status(), ['未连接', '连接失败', '已连接']);
});

test('打印弹窗关掉后不再接着试下一台', async t => {
  const s = setup(t, { member_pick_date: TODAY }, ['white', 'red']);
  s.component.autoConnect();
  s.component.invokeLifecycle('detached');
  await s.fail('d1');
  assert.deepEqual(s.tried, ['d1']);
});

test('打开打印弹窗扫描到打印机后，今日取板的自动连红色那台', async t => {
  const fakeData = { getPrinterListPromise: () => Promise.resolve([{ name: 'A', color: 'white' }, { name: 'B', color: 'red' }]) };
  const s = setup(t, { member_pick_date: TODAY }, [], { fakeData });
  util.getBLEDeviceNameListInRangePromise = () => Promise.resolve({ devices: [
    { name: 'A', deviceId: 'd0', connectable: true }, { name: 'B', deviceId: 'd1', connectable: true }] });
  s.component.invokeLifecycle('ready');
  await settle();
  assert.deepEqual(s.tried, ['d1']);
});

test('蓝牙连接函数：按需带超时；连上后找不到可写通道要报失败，不能一直挂着', async t => {
  const previousWx = global.wx;
  t.after(() => { global.wx = previousWx; });
  const options = [];
  global.wx = { createBLEConnection: o => { options.push(o); o.fail(); } };
  await assert.rejects(util.connectBLEPromise('x', 8000));
  await assert.rejects(util.connectBLEPromise('x'));
  assert.equal(options[0].timeout, 8000);
  assert.equal('timeout' in options[1], false);

  global.wx = {
    createBLEConnection: o => o.success({}),
    getBLEDeviceServices: o => o.success({ services: [] }),
  };
  let timer;
  const hung = new Promise(resolve => { timer = setTimeout(() => resolve('挂住了'), 200); });
  const result = await Promise.race([util.connectBLEPromise('x').then(() => '连上了', () => '失败'), hung]);
  clearTimeout(timer);
  assert.equal(result, '失败');
});
