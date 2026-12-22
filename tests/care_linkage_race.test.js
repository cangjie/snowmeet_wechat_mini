// 点了服务项、服务端还没返回时又改了别的内容：前一次响应会被丢弃，联动不能跟着丢。
// 起因：WF_YH_261221_00010 选了「先双项，晚点寄存」却只剩修刃，按单项 ¥170 收款（2026-12-22）。
const test = require('node:test');
const assert = require('node:assert/strict');
const { loadComponent, settle } = require('./reception_harness');

function setup(t, patch) {
  const oldApp = global.getApp, oldWx = global.wx;
  global.getApp = () => ({ globalData: { sessionKey: 'test' }, loginPromiseNew: Promise.resolve() });
  global.wx = { showToast() {}, showModal() {} };
  t.after(() => { global.getApp = oldApp; global.wx = oldWx; });
  const pending = [];
  // 服务端替身：只做计价，不补联动 —— 模拟「带联动标记的那次响应被丢弃」之后的请求
  const form = loadComponent('components/reception/care_recept_form/care_recept_form.js', {
    getMemberTicketsPromise: async () => [],
    calcCareChargePromise: req => new Promise(resolve => pending.push({ req, reply() {
      const c = { ...req.care };
      c.common_charge = c.need_edge && c.need_wax ? 230 : c.need_edge || c.need_wax ? 170 : 0;
      resolve({ care: c });
    } })),
  });
  Object.assign(form.data, { memberId: null, shop: '万龙服务中心', cares: [{ id: 1, equipment: '双板', brand: '测试', scale: '159',
    need_edge: 0, need_wax: 0, need_unwax: 0, free_wax: 0, urgent: 0, edge_degree: null, common_charge: 0, repair_charge: 0, discount: 0, careImages: [], ...patch }] });
  form._refreshCares();
  return { form, pending, c: () => form.data.displayCares[0] };
}
const tap = dataset => ({ currentTarget: { dataset: { cidx: 0, ...dataset } } });
// 第一次请求还没返回就改长度，再让两次请求按顺序返回
async function editBeforeReply({ form, pending }) {
  await settle();
  form.onFieldBlur({ ...tap({ field: 'scale' }), detail: { value: '160' } });
  await settle();
  assert.equal(pending.length, 2);
  assert.equal(pending[1].req.changedField, null);
  pending.forEach(p => p.reply());
  await settle();   // 不用 waitForPrices：机打蜡没有券卡时它会报「权益未确认」，与联动无关
}

test('点「先双项」后立刻改别的：修刃、热蜡、刮蜡都在，按双项计价', async t => {
  const s = setup(t, { need_edge: 1, edge_degree: '88', urgent: 1 });
  s.form.onSummerTap(tap({ mode: 'later' }));
  await editBeforeReply(s);
  const c = s.c();
  assert.deepEqual([c.summer, c.need_edge, c.need_wax, c.need_unwax, c.urgent, c.edge_degree, c.common_charge],
    ['later', 1, 1, 1, 0, '88', 230]);
});

test('点「直接寄存」后立刻改别的：单项服务都清掉', async t => {
  const s = setup(t, { need_edge: 1, need_wax: 1, need_unwax: 1, edge_degree: '89' });
  s.form.onSummerTap(tap({ mode: 'now' }));
  await editBeforeReply(s);
  const c = s.c();
  assert.deepEqual([c.summer, c.need_edge, c.need_wax, c.need_unwax], ['now', 0, 0, 0]);
});

test('关热蜡后立刻改别的：刮蜡跟着关', async t => {
  const s = setup(t, { need_edge: 1, need_wax: 1, need_unwax: 1, edge_degree: '89' });
  s.form.onSvcToggle(tap({ flag: 'need_wax' }));
  await editBeforeReply(s);
  assert.deepEqual([s.c().need_wax, s.c().need_unwax], [0, 0]);
});

test('开机打蜡后立刻改别的：热蜡、刮蜡都清掉；开热蜡则清机打蜡', async t => {
  const s = setup(t, { need_wax: 1, need_unwax: 1 });
  s.form.onSvcToggle(tap({ flag: 'free_wax' }));
  await editBeforeReply(s);
  assert.deepEqual([s.c().free_wax, s.c().need_wax, s.c().need_unwax], [1, 0, 0]);

  const s2 = setup(t, { free_wax: 1 });
  s2.form.onSvcToggle(tap({ flag: 'need_wax' }));
  await editBeforeReply(s2);
  assert.deepEqual([s2.c().free_wax, s2.c().need_wax, s2.c().need_unwax], [0, 1, 1]);
});
