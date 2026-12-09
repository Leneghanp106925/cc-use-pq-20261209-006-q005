import { el, field, input, panel, select, submit, errorBox } from './widgets.js';
import { action, request } from './router.js';

export async function render(context) {
  const catalog = await request('/api/catalog');
  if (!context.current()) return;
  const id = input('成衣批号', { maxlength: 64 });
  const style = select('款式', Object.entries(catalog.styles).map(([value, item]) =>
    ({ value, label: item.title })));
  const manufactured = input('生产日', { type: 'date', value: '2026-12-09' });
  const quantity = input('成衣数量', { type: 'number', value: 10, min: 1 });
  const materials = el('div', { class: 'materials' });
  let components;
  function update() {
    components = catalog.styles[style.value].components.map(component => ({
      role: component.role, lot: input(component.title + '物料批号', { maxlength: 64 }),
      supplier: input(component.title + '供货方', { maxlength: 72 }),
      title: component.title,
    }));
    materials.replaceChildren(...components.map(item => el('fieldset', {},
      el('legend', {}, item.title), field('物料批号', item.lot), field('供货方', item.supplier))));
  }
  style.addEventListener('change', update);
  update();
  const output = errorBox();
  const send = submit('登记成衣批', output, () => [
    '/api/batches', { actor: 'lin', id: id.value, style: style.value, manufactured: manufactured.value,
      quantity: Number(quantity.value), parts: components.map(({ role, lot, supplier }) =>
        ({ role, lot: lot.value, supplier: supplier.value })) },
    result => context.current() && context.go('inspection', result.batch),
  ]);
  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '登记成衣批'), action('总览', 'queue', '', context)),
    panel('仓储建档', field('成衣批号', id), field('款式', style),
      field('生产日', manufactured), field('成衣数量', quantity), materials, send, output),
  );
}
