import { details, table, label, el } from './widgets.js';
import { request } from './router.js';

export async function showReportHistory(context, item, output) {
  const search = new URLSearchParams({ target: item.target, lot: item.lot, code: item.code });
  try {
    const rows = await request('/api/reports?' + search);
    if (!context.current()) return;
    output.replaceChildren(table(['报告', '版本', '值', '方法', '实验室', '检测日'], rows.map(row => [
      row.document, row.revision, row.value + ' ' + row.unit, row.method, row.laboratory, row.tested,
    ])));
  } catch (error) {
    if (context.current()) output.textContent = error.message;
  }
}

export async function showDecision(context, version, output) {
  try {
    const report = await request('/api/batches/' + encodeURIComponent(context.id) + '/certificate?version=' + version);
    if (!context.current()) return;
    output.replaceChildren(details('处置 v' + version, [
      ['结果', label(report.outcome)], ['数量', report.quantity], ['说明', report.note],
    ]),
    table(['物料', '项目', '原版', '原结果', '测量'], report.evidence.map(item => [
      item.lot, item.code, item.report?.revision ?? '—', label(item.result),
      item.report ? item.report.value + ' ' + item.report.unit : '—',
    ])));
  } catch (error) {
    if (context.current()) output.textContent = error.message;
  }
}

export async function showComparison(context, before, after, output) {
  try {
    const diff = await request('/api/batches/' + encodeURIComponent(context.id) +
      '/compare?before=' + before + '&after=' + after);
    if (!context.current()) return;
    output.replaceChildren(el('h3', {}, '处置 v' + before + ' → v' + after),
      label(diff.previous), label(diff.current),
      table(['批号', '项目', '原版本', '新版本', '旧结果', '新结果'], diff.changes.map(item => [
        item.lot, item.code, item.earlier ?? '—', item.later ?? '—', label(item.priorResult), label(item.nextResult),
      ])));
  } catch (error) {
    if (context.current()) output.textContent = error.message;
  }
}
