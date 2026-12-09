import { el, button, errorBox, label, table, field } from './widgets.js';

export function link(state, value = '') {
  const query = new URLSearchParams(location.search);
  query.delete('view');
  query.delete('id');
  if (state !== 'queue') query.set('view', state);
  if (state === 'lookup' && value) {
    for (const [key, entry] of new URLSearchParams(value)) query.set(key, entry);
  } else if (value) {
    query.set('id', value);
  }
  return '/?' + query.toString();
}

export function action(title, state, id, context) {
  return el('a', { href: link(state, id), onclick: event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    context.go(state, id);
  } }, title);
}

export async function request(path) {
  const response = await fetch(path);
  const data = await response.json();
  if (!response.ok) throw new Error(data.message);
  return data;
}

async function queue(context) {
  const board = await request('/api/dashboard');
  if (!context.current()) return;
  const { counts, quantities } = board;
  const cards = [
    ['全部批次', board.batches.length, '批次'],
    ['待复核', counts.recheck, '批次'],
    ['可出库', quantities.available, '件'],
    ['已出库', quantities.shipped, '件'],
  ];
  const rows = board.batches.map(batch => [
    action(batch.id, 'inspection', batch.id, context),
    batch.style, batch.manufactured, label(batch.result), label(batch.status),
    String(batch.available) + ' / ' + String(batch.remaining),
    action('库存', 'stock', batch.id, context),
  ]);
  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '成衣批次'), action('登记新批', 'register', '', context)),
    el('div', { class: 'cards' }, cards.map(([title, number, unit]) =>
      el('article', { class: 'metric' }, el('p', {}, title),
        el('strong', {}, number), el('small', {}, unit)))),
    el('section', { class: 'panel scan' }, el('h2', {}, '仓储扫码查询'), scanLookup(context)),
    el('section', { class: 'panel' }, table(
      ['批号', '款式', '生产日', '检验情况', '处置', '可发 / 在库', '操作'], rows, '当前批次'),
      el('p', { class: 'caption', 'data-revision': board.revision }, '档案版本 ' + board.revision)),
    el('div', { class: 'page-title' }, el('h2', {}, '物料追查')),
    el('section', { class: 'panel' }, traceLookup(context)),
  );
}

function scanLookup(context) {
  const term = el('input', { placeholder: '扫描或输入报告号 / 来料批号，例如 CT-21',
    'aria-label': '报告号或来料批号', maxlength: 64, enterkeyhint: 'search' });
  const mode = el('select', { 'aria-label': '查询条件' },
    el('option', { value: 'lot' }, '来料批号'),
    el('option', { value: 'document' }, '报告号'));
  return el('form', { class: 'scan-form', onsubmit: event => {
    event.preventDefault();
    const value = term.value.trim();
    if (!value) return;
    context.go('lookup', new URLSearchParams({ mode: mode.value, q: value }).toString());
  } }, field('查询条件', mode), field('扫描编号', term),
    el('button', { type: 'submit', class: 'primary' }, '查询出货与待核验'));
}

function traceLookup(context) {
  const lot = el('input', { placeholder: '例如 CT-21', 'aria-label': '物料批号', maxlength: 64 });
  return el('form', { onsubmit: event => {
    event.preventDefault();
    if (lot.value.trim()) context.go('trace', lot.value.trim());
  } }, field('按物料批号', lot), el('button', { type: 'submit' }, '追查'));
}

export function mount(loaders) {
  const root = document.querySelector('#desk');
  let visit = 0;
  const valid = new Set(['queue', ...Object.keys(loaders)]);
  async function go(view, id = '', push = true) {
    if (!valid.has(view)) view = 'queue';
    if (push) history.pushState(null, '', link(view, id));
    const now = ++visit;
    root.setAttribute('aria-busy', 'true');
    const output = errorBox();
    root.replaceChildren(el('p', { class: 'loading' }, '读取办理资料…'));
    const context = { root, id, view, go, current: () => visit === now,
      refresh: () => go(view, id, false) };
    try {
      const render = view === 'queue' ? queue : (await loaders[view]()).render;
      if (context.current()) await render(context);
      if (context.current()) root.dataset.ready = view;
    } catch (error) {
      if (context.current()) {
        output.textContent = error.message;
        root.replaceChildren(output, button('返回批次总览', () => go('queue')));
        root.dataset.ready = 'error';
      }
    } finally {
      if (context.current()) root.removeAttribute('aria-busy');
    }
  }
  function fromAddress() {
    const params = new URLSearchParams(location.search);
    const view = params.get('view') || 'queue';
    if (view === 'lookup') {
      const id = new URLSearchParams();
      for (const key of ['mode', 'q', 'batch']) {
        const value = params.get(key);
        if (value) id.set(key, value);
      }
      return go('lookup', id.toString(), false);
    }
    return go(view, params.get('id') || '', false);
  }
  window.addEventListener('popstate', fromAddress);
  document.querySelector('nav a').addEventListener('click', event => {
    event.preventDefault();
    go('queue');
  });
  fromAddress();
}
