import { getCheck, getStyle } from './catalog.js';

export function summarizeInspection(inspection) {
  const groups = new Map();
  for (const item of inspection.items) {
    if (!groups.has(item.role)) {
      groups.set(item.role, { role: item.role, lot: item.lot, total: 0,
        passed: 0, failed: 0, missing: 0, blockedBy: [] });
    }
    const group = groups.get(item.role);
    group.total++;
    group[item.result]++;
    if (item.result !== 'passed') {
      group.blockedBy.push({
        code: item.code,
        title: getCheck(item.code).title,
        result: item.result,
        report: item.report?.document ?? null,
      });
    }
  }
  return [...groups.values()].map(group => ({
    ...group, result: group.failed ? 'failed' : group.missing ? 'incomplete' : 'passed',
  }));
}

export function qualityLabel(batch, inspection) {
  const style = getStyle(batch.style);
  const sections = summarizeInspection(inspection);
  return {
    style: style.title, age: style.months, manufactured: batch.manufactured,
    quantity: batch.quantity, sections,
    total: inspection.items.length, passed: inspection.items.length - inspection.failed - inspection.missing,
    failed: inspection.failed, missing: inspection.missing,
  };
}
