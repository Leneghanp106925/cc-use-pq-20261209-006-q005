import { details, panel, el, label, table } from './widgets.js';
import { action, request } from './router.js';

export async function render(context) {
  const lot = encodeURIComponent(context.id);
  const result = await request('/api/trace/' + lot);
  if (!context.current()) return;
  const usage = result.usage.map(item => [
    action(item.batch, 'inspection', item.batch, context),
    item.style, item.roles.map(role => role.role).join('、'),
    label(item.inventory.release), item.inventory.initial, item.inventory.shipped,
    item.inventory.remaining, item.inventory.available, action('出库档案', 'stock', item.batch, context),
  ]);
  const materials = result.reports.map(item => panel('检验 ' + item.code,
    table(['版本', '报告', '实测', '检测日', '说明'], item.history.map(row => [
      row.revision, row.document, row.value + ' ' + row.unit, row.tested, row.note,
    ]))));
  const shipments = result.usage.flatMap(item => item.inventory.shipments.map(move => [
    item.batch, move.reference, move.destination, move.quantity,
    el('a', { href: '/api/batches/' + encodeURIComponent(item.batch) + '/certificate?version=' +
      move.decision + '&download=1' }, '处置 v' + move.decision),
  ]));
  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '物料追查 ' + result.lot),
      action('总览', 'queue', '', context),
      el('a', { href: '/api/trace/' + lot + '/export' }, '下载追查清单')),
    details('涉及成衣', [
      ['合计', result.totals.initial], ['已出库', result.totals.shipped],
      ['剩余库存', result.totals.remaining], ['当前可出库', result.totals.available],
    ]),
    panel('使用范围', table(['成衣批', '款式', '部件', '处置', '初始', '已出', '在库', '可出', '库存'], usage)),
    panel('流向', table(['成衣批', '交接单', '交接方', '数量', '当时依据'], shipments)),
    el('div', { class: 'report-list' }, materials),
  );
}
