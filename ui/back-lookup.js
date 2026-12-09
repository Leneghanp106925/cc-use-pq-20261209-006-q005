import { el } from './widgets.js';

// 从查询进入凭证或库存后，返回时保留所选查询条件、版本与批次。
export function returnToLookup(context) {
  const params = new URLSearchParams(location.search);
  if (params.get('view') !== 'inspection' && params.get('view') !== 'stock') return null;
  const state = new URLSearchParams();
  for (const key of ['mode', 'q']) {
    const value = params.get(key);
    if (value) state.set(key, value);
  }
  if (!state.has('q')) return null;
  state.set('view', 'lookup');
  state.set('batch', params.get('id') ?? context.id);
  const href = '/?' + state.toString();
  return el('a', { class: 'back-lookup', href, onclick: event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    context.go('lookup', state.toString());
  } }, '返回扫码查询（含版本核对）');
}
