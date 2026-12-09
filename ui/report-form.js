import { el, input, field, panel, submit, errorBox, details, label } from './widgets.js';
import { action, request } from './router.js';

export async function render(context) {
  const [id, role, code] = context.id.split(':');
  const data = await request('/api/batches/' + encodeURIComponent(id));
  const item = data.inspection.items.find(row => row.role === role && row.code === code);
  const { checks } = await request('/api/catalog');
  if (!context.current()) return;
  if (!item || !checks[code]) throw new Error('没有该检验项目');
  const rubric = checks[code];
  const last = item.report;
  const revision = input('报告版本', { type: 'number', min: 1, max: 10000, value: (last?.revision ?? 0) + 1 });
  const value = input('实测值', { type: 'number', step: 1 / 10 ** rubric.digits, value: last?.value ?? '' });
  const documentId = input('报告号', { maxlength: 64, value: last?.document ?? 'LAB-' + item.lot + '-' + code });
  const laboratory = input('实验室', { value: last?.laboratory ?? '合成实验室', maxlength: 80 });
  const tested = input('检测日', { type: 'date', value: last?.tested ?? '2026-12-09' });
  const note = el('textarea', { 'aria-label': '检验说明', rows: 3 });
  const output = errorBox();
  const send = submit('收录报告', output, () => [
    '/api/reports',
    { actor: 'wei', target: item.target, lot: item.lot, code,
      method: rubric.method, unit: rubric.unit, revision: Number(revision.value),
      value: value.value === '' ? null : Number(value.value),
      document: documentId.value, laboratory: laboratory.value, tested: tested.value, note: note.value },
    result => {
      if (!context.current()) return;
      output.textContent = '已收录 · 涉及 ' + result.affected.map(row => row.batch).join('、');
      send.disabled = false;
    },
  ]);
  const range = [rubric.lower === undefined ? '' : '下限 ' + rubric.lower,
    rubric.upper === undefined ? '' : '上限 ' + rubric.upper].filter(Boolean).join(' / ');
  context.root.replaceChildren(
    el('div', { class: 'page-title' }, el('h2', {}, '检验报告 ' + item.title),
      action('返回检验', 'inspection', id, context)),
    details('模拟检测项目（非真实标准）', [
      ['样品', item.lot], ['检测方法', rubric.method], ['单位', rubric.unit],
      ['演示阈值', range], ['当前结果', label(item.result)],
    ]),
    panel('检验员收录', el('p', {}, '魏工 · 检验员'),
      field('报告号', documentId), field('实验室', laboratory), field('检测日', tested),
      field('报告版本', revision), field('实测值 · ' + rubric.unit, value),
      field('检验说明', note), send, output),
  );
}
