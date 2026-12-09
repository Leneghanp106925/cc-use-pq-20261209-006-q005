import { el, field, input, panel, table, submit, errorBox, label, details } from './widgets.js';
import { action, request } from './router.js';
import { returnToLookup } from './back-lookup.js';

export async function render(context) {
  const record = await request('/api/batches/' + encodeURIComponent(context.id) + '/stock');
  if (!context.current()) return;
  const quantity = input('出库数量', { type: 'number', min: 1, max: record.remaining, value: 1 });
  const destination = input('交接方', { maxlength: 100, placeholder: '模拟交接单位' });
  const reference = input('交接单', { maxlength: 64 });
  const output = errorBox();
  const send = submit('确认出库', output, () => [
    '/api/batches/' + encodeURIComponent(context.id) + '/ship',
    { actor: 'lin', quantity: Number(quantity.value), destination: destination.value,
      reference: reference.value, expectedRemaining: record.remaining,
      decision: record.decision, fingerprint: record.fingerprint },
    () => context.current() && context.refresh(),
  ]);
  if (record.available === 0) send.disabled = true;
  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '出库 ' + record.batch),
      action('返回检验', 'inspection', record.batch, context), action('总览', 'queue', '', context)),
    returnToLookup(context),
    details('库存与放行', [
      ['处置', label(record.release)], ['原始数量', record.initial],
      ['出库', record.shipped], ['剩余', record.remaining], ['可出库', record.available],
    ]),
    panel('仓储交接', el('p', {}, '林工 · 仓储'),
      field('交接单', reference), field('交接方', destination),
      field('出库数量', quantity), send, output,
      record.available === 0 ? el('p', { class: 'problem' }, '当前没有可发货库存。') : null),
    panel('实际出库档案', table(['交接单', '交接方', '数量', '处置单', '时间'],
      record.shipments.map(move => [
        move.reference, move.destination, move.quantity,
        el('a', { href: '/api/batches/' + encodeURIComponent(record.batch) +
          '/certificate?version=' + move.decision + '&download=1' }, 'v' + move.decision), move.timestamp,
      ]))),
  );
}
