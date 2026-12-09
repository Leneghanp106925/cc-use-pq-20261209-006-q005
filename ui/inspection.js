import { el, field, panel, input, select, table, label, submit, errorBox, button, details } from './widgets.js';
import { action, request } from './router.js';
import { returnToLookup } from './back-lookup.js';

function reportDetails(context, item) {
  const output = el('div', { class: 'history-detail' });
  const show = button('报告历史', async () => {
    show.disabled = true;
    try {
      const { showReportHistory } = await import('./report-history.js');
      if (context.current()) await showReportHistory(context, item, output);
    } finally {
      show.disabled = false;
    }
  });
  return el('div', {}, show, output);
}

function componentResults(context, quality) {
  const rows = quality.sections.map(section => [
    section.role, section.lot, label(section.result),
    section.passed + ' / ' + section.total,
    section.blockedBy.length ? el('ul', {}, section.blockedBy.map(item =>
      el('li', {}, item.title + ' · ', label(item.result)))) : '—',
    section.role === 'finished' ? '成衣检验' : action('追查物料', 'trace', section.lot, context),
  ]);
  return panel('部件检验覆盖', el('p', {}, quality.style + ' · ' + quality.age + ' 个月 · ' +
    quality.passed + ' / ' + quality.total + ' 项通过'),
    table(['部件', '批号', '检验情况', '完成数', '待办', '来源'], rows));
}

function reports(context, inspection) {
  const rows = inspection.items.map(item => [
    item.role, item.lot, item.title, label(item.result),
    item.report ? item.report.document + ' v' + item.report.revision : '待收录',
    item.report ? item.report.value + ' ' + item.report.unit : '—',
    el('div', {},
      action(item.report ? '收录更正' : '收录报告', 'report', context.id + ':' + item.role + ':' + item.code, context),
      reportDetails(context, item)),
  ]);
  return panel('应检与实测', table(['部件', '批号', '项目', '结果', '报告', '测量', '查看'], rows));
}

function decisionForm(context, data) {
  const outcome = select('处置结果', [
    { value: 'released', label: '正式放行' },
    { value: 'held', label: '暂扣' },
  ], data.inspection.result === 'passed' ? 'released' : 'held');
  if (data.inspection.result !== 'passed') outcome.options[0].disabled = true;
  const note = el('textarea', { 'aria-label': '处置说明', rows: 3, maxlength: 240 });
  const output = errorBox();
  const send = submit('签发处置单', output, () => [
    '/api/batches/' + encodeURIComponent(context.id) + '/decision',
    { actor: 'han', expectedVersion: data.release.decision?.version ?? 0,
      fingerprint: data.inspection.fingerprint, outcome: outcome.value, note: note.value },
    () => context.current() && context.refresh(),
  ]);
  return panel('主管处置', el('p', {}, '韩工 · 放行主管'),
    field('本次结果', outcome), field('说明', note), send, output);
}

function history(context, batch) {
  const records = batch.decisions.slice().reverse();
  const rows = records.map(decision => [
    'v' + decision.version, label(decision.outcome), decision.timestamp, decision.note,
    el('a', { href: '/api/batches/' + encodeURIComponent(batch.id) + '/certificate?version=' + decision.version + '&download=1' }, '凭证 JSON'),
    button('查看', async () => {
      const { showDecision } = await import('./report-history.js');
      if (context.current()) await showDecision(context, decision.version, comparison);
    }),
  ]);
  const comparison = el('div', { class: 'comparison' });
  const compare = button('对照最新两版', async () => {
    const { showComparison } = await import('./report-history.js');
    if (context.current()) await showComparison(context, records[1].version, records[0].version, comparison);
  });
  compare.disabled = records.length < 2;
  return panel('正式处置档案',
    records.length ? table(['版次', '结果', '时间', '说明', '下载', '详情'], rows) : el('p', {}, '尚未签发'),
    compare, comparison);
}

export async function render(context) {
  const data = await request('/api/batches/' + encodeURIComponent(context.id));
  if (!context.current()) return;
  const { batch, inventory, inspection, release } = data;
  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '检验 ' + batch.id),
      action('返回总览', 'queue', '', context), action('库存', 'stock', batch.id, context)),
    returnToLookup(context),
    details('当前处置', [
      ['检验', label(inspection.result)], ['处置', label(release.status)],
      ['在库数量', inventory.remaining], ['可出库数量', inventory.available],
    ]),
    componentResults(context, data.quality),
    reports(context, inspection),
    decisionForm(context, data),
    history(context, batch),
  );
}
