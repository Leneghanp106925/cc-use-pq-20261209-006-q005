import { checks, date, ensure, getCheck, identifier, text, amount } from './catalog.js';

function targetExists(data, kind, lot) {
  if (kind === 'garment') return Object.hasOwn(data.batches, lot);
  return Object.values(data.batches).some(batch => batch.parts.some(part => part.lot === lot));
}

export function reportKey(target, lot, code) {
  return [target, lot, code].join('/');
}

export function normalizeReport(data, body) {
  const code = body.code;
  const check = getCheck(code);
  ensure(body.target === check.scope, 'target', '检测项目与样品层级不符');
  const lot = identifier(body.lot, '样品');
  ensure(targetExists(data, body.target, lot), 'sample', '没有登记该样品', 404);
  ensure(body.unit === check.unit && body.method === check.method,
    'method', '报告单位或检测方法不适用于本项');
  const value = body.value;
  const scale = 10 ** check.digits;
  ensure(typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 1e6
    && Math.abs(value * scale - Math.round(value * scale)) < 1e-7,
  'measurement', '检测值精度或范围无效');
  if (code !== 'shrink') ensure(value >= 0, 'measurement', '检测值不能为负');
  if (code === 'appearance') ensure(value <= 5, 'measurement', '外观等级超出范围');
  return {
    target: body.target, lot, code, unit: check.unit, method: check.method, value,
    revision: amount(body.revision, '报告版本', 1, 10000),
    document: identifier(body.document, '报告'),
    laboratory: text(body.laboratory, '实验室', 80),
    tested: date(body.tested), note: text(body.note, '检验说明', 240),
  };
}

export function receiveReport(data, report) {
  const key = reportKey(report.target, report.lot, report.code);
  const previous = data.reports[key] ?? [];
  const same = previous.find(row => row.revision === report.revision);
  if (same) {
    ensure(JSON.stringify(same) === JSON.stringify(report), 'report-conflict',
      '同一报告版本已有不同内容', 409);
    return { outcome: 'duplicate', report: same };
  }
  const document = Object.values(data.reports).flat().find(row =>
    row.document === report.document && reportKey(row.target, row.lot, row.code) !== key);
  ensure(!document, 'document-conflict', '报告号已归于其他检验样品或项目', 409);
  previous.push(report);
  previous.sort((a, b) => a.revision - b.revision);
  data.reports[key] = previous;
  const active = previous.at(-1);
  return { outcome: report === active ? 'current' : 'late', report, activeRevision: active.revision };
}

export function currentReport(data, requirement) {
  const key = reportKey(requirement.target, requirement.lot, requirement.code);
  return data.reports[key]?.at(-1) ?? null;
}

export function reportHistory(data, target, lot, code) {
  getCheck(code);
  identifier(lot, '样品');
  ensure(['garment', 'material'].includes(target), 'target', '样品层级无效');
  const key = reportKey(target, lot, code);
  return (data.reports[key] ?? []).slice().reverse();
}

export function resultOf(report) {
  const check = checks[report.code];
  const lower = check.lower !== undefined && report.value < check.lower;
  const upper = check.upper !== undefined && report.value > check.upper;
  return lower || upper ? 'failed' : 'passed';
}

export function reportReference(report) {
  return report ? {
    target: report.target, lot: report.lot, code: report.code,
    revision: report.revision, document: report.document,
  } : null;
}

export function locateReport(data, ref) {
  const rows = data.reports[reportKey(ref.target, ref.lot, ref.code)];
  const row = rows?.find(report => report.revision === ref.revision);
  ensure(row && row.document === ref.document, 'report-reference', '报告引用不存在', 500);
  return row;
}

export function affectedBatches(data, target, lot) {
  return Object.values(data.batches).filter(batch => target === 'garment'
    ? batch.id === lot : batch.parts.some(part => part.lot === lot));
}
