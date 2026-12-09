import { el, panel, table, label, details, field } from './widgets.js';
import { request } from './router.js';

const STORE_KEY = 'textile-lookup-baselines';
let searchToken = 0;
const DRIFT_TEXT = {
  shipped: '已出库件数变化', remaining: '在库剩余变化', available: '当前可出库件数变化',
  release: '处置状态变化', decision: '处置版次变化', fingerprint: '证据指纹变化',
  'report-revision': '报告最新版次变化', 'formal-added': '旧版被新的正式处置引用',
  'batch-gone': '批次离开查询范围', 'series-gone': '报告系列消失',
};

export function saveBaseline(snapshot) {
  let list = [];
  try { list = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '[]'); } catch { list = []; }
  list = list.filter(item => !(item.mode === snapshot.mode && item.term === snapshot.term
    && item.batch?.id === snapshot.batch?.id));
  list.unshift(snapshot);
  sessionStorage.setItem(STORE_KEY, JSON.stringify(list.slice(0, 8)));
}

export function readBaseline(mode, term, batch) {
  try {
    const list = JSON.parse(sessionStorage.getItem(STORE_KEY) ?? '[]');
    return list.find(item => item.mode === mode && item.term === term && item.batch?.id === batch) ?? null;
  } catch { return null; }
}

function revisionBadge(item) {
  const tags = [el('span', { class: 'rev-head' }, 'v' + item.revision + ' · ' + item.document)];
  if (item.active) tags.push(el('span', { class: 'status passed' }, '当前版'));
  if (item.formal) {
    tags.push(el('span', { class: 'status released' },
      '正式处置 v' + item.firstDecision + ' · ' + (item.formalOutcome === 'released' ? '放行' : '暂扣')));
  }
  if (!item.active && !item.formal) tags.push(el('span', { class: 'status missing' }, '仅新版前存档'));
  return el('div', { class: 'rev-tags' }, ...tags);
}

function seriesPanel(series) {
  const rows = series.history.map(item => [
    revisionBadge(item), label(item.result), item.value + ' ' + item.unit,
    item.laboratory, item.tested,
  ]);
  return panel('报告身份 ' + series.lot + ' · ' + series.code,
    el('p', { class: 'caption' }, '报告号 ' + series.document + ' · 最新版 v' + series.current +
      ' · 共 ' + series.history.length + ' 版'),
    table(['版本与用途', '结果', '实测', '实验室', '检测日'], rows));
}

function driftBanner(changes) {
  if (!changes.length) {
    return el('section', { class: 'panel drift-ok', role: 'status' },
      el('h2', {}, '返回核对'), el('p', {}, '选择所依据的事实与离开时一致，没有变化。'));
  }
  return el('section', { class: 'panel drift', role: 'status' },
    el('h2', {}, '返回核对：选择依据已变化'),
    el('ul', {}, changes.map(change => el('li', {},
      DRIFT_TEXT[change.kind] ?? change.kind,
      change.batch ? '（成衣批 ' + change.batch + '）' : '',
      change.code ? ' · ' + change.lot + '/' + change.code : '',
      change.from !== undefined ? '：' + change.from + ' → ' + change.to : ''))));
}

function guardedLink(context, mode, term, row, view, title) {
  const target = new URLSearchParams({ view, id: row.batch });
  const href = '/?' + target.toString();
  return el('a', {
    href,
    onclick: event => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      event.preventDefault();
      // 离开查询前固化所选版本与批次事实，返回时据此核对变化。
      request('/api/lookup?' + new URLSearchParams({ mode, q: term, batch: row.batch }))
        .then(baseline => saveBaseline(baseline))
        .catch(error => {
          context.root.append(el('p', { class: 'problem', role: 'status' },
            '选择基线未保存：' + error.message));
        })
        .finally(() => context.go(view, row.batch));
    },
  }, title);
}

function reQueryForm(context, mode, term) {
  const input = el('input', { 'aria-label': '报告号或来料批号', maxlength: 64,
    placeholder: '扫描或输入报告号 / 来料批号', enterkeyhint: 'search', value: term });
  const select = el('select', { 'aria-label': '查询条件' },
    el('option', { value: 'lot', selected: mode === 'lot' }, '来料批号'),
    el('option', { value: 'document', selected: mode === 'document' }, '报告号'));
  return el('form', { class: 'scan-form panel', onsubmit: event => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    context.go('lookup', new URLSearchParams({ mode: select.value, q: value }).toString());
  } }, field('查询条件', select), field('扫描编号', input),
    el('button', { type: 'submit', class: 'primary' }, '重新查询'));
}

export async function render(context) {
  const params = new URLSearchParams(location.search);
  const mode = params.get('mode') === 'document' ? 'document' : 'lot';
  const term = (params.get('q') ?? context.id ?? '').trim();
  const selectedBatch = params.get('batch') ?? '';
  // 每次进入查询（含切换查询条件）领取新令牌；旧响应回来时令牌已失效，不能覆盖当前结果。
  const token = ++searchToken;
  if (!term) throw new Error('请先输入报告号或来料批号');

  const query = new URLSearchParams({ mode, q: term });
  const answer = await request('/api/lookup?' + query);
  if (token !== searchToken || !context.current()) return;

  const baseline = selectedBatch ? readBaseline(mode, term, selectedBatch) : null;
  let drift = [];
  if (baseline) {
    const selection = await request('/api/lookup?' + query +
      '&batch=' + encodeURIComponent(selectedBatch) +
      '&baseline=' + encodeURIComponent(JSON.stringify(baseline)));
    if (token !== searchToken || !context.current()) return;
    drift = selection.drift;
  }

  const headRows = answer.rows.map(row => [
    guardedLink(context, mode, term, row, 'inspection', row.batch),
    row.style, label(row.release), String(row.shipped), String(row.available), String(row.remaining),
    el('div', { class: 'row-links' },
      guardedLink(context, mode, term, row, 'inspection', '凭证'),
      guardedLink(context, mode, term, row, 'stock', '库存')),
  ]);

  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '扫码查询 · ' + term),
      el('a', { href: '/?', onclick: event => {
        event.preventDefault();
        context.go('queue');
      } }, '返回总览')),
    el('p', { class: 'caption', 'data-revision': answer.revision },
      '查询方式：' + (mode === 'document' ? '报告号' : '来料批号') +
      ' · 档案版本 ' + answer.revision),
    reQueryForm(context, mode, term),
    baseline ? driftBanner(drift) : null,
    details('查询汇总', [
      ['关联成衣批', String(answer.rowCount) +
        (answer.truncated ? '（首屏仅显示前 ' + answer.shown + ' 行）' : '')],
      ['合计已出库（件）', String(answer.totals.shipped)],
      ['合计当前可出库（件）', String(answer.totals.available)],
      ['合计在库（件）', String(answer.totals.remaining)],
    ]),
    ...answer.series.map(seriesPanel),
    panel('关联批次出货与待核验',
      table(['成衣批', '款式', '处置', '已出库', '当前可出库', '在库', '进入'], headRows),
      el('p', { class: 'caption' }, '首屏最多 20 行；当前可出库为 0 表示证据或处置不允许出库。')),
  );
}
