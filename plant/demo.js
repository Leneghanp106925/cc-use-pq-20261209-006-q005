import { checks, registerBatch, obligations } from '../quality/catalog.js';
import { normalizeReport, receiveReport } from '../quality/reports.js';
import { empty } from './store.js';

export function makeReport(requirement, revision = 1, value = undefined) {
  const spec = checks[requirement.code];
  return {
    target: requirement.target, lot: requirement.lot, code: requirement.code,
    method: spec.method, unit: spec.unit,
    value: value ?? (spec.lower ?? 0),
    revision, document: 'LAB-' + requirement.lot + '-' + requirement.code,
    laboratory: '合成实验室', tested: '2026-12-08', note: '模拟检验数据',
  };
}

export function sample() {
  const data = empty();
  const shell = { role: 'shell', lot: 'CT-21', supplier: '云棉织造' };
  const snap = { role: 'fastener', lot: 'SN-17', supplier: '星河配件' };
  registerBatch(data, {
    id: 'G-101', style: 'romper', manufactured: '2026-12-07',
    quantity: 120, parts: [shell, snap],
  });
  registerBatch(data, {
    id: 'G-102', style: 'romper', manufactured: '2026-12-08',
    quantity: 80, parts: [shell, { ...snap, lot: 'SN-18' }],
  });
  registerBatch(data, {
    id: 'G-201', style: 'jacket', manufactured: '2026-12-08',
    quantity: 60, parts: [
      { role: 'shell', lot: 'CT-22', supplier: '云棉织造' },
      { role: 'lining', lot: 'LI-3', supplier: '青穗纺织' },
      { role: 'zip', lot: 'ZP-8', supplier: '星河配件' },
    ],
  });
  const keys = new Set();
  for (const batch of Object.values(data.batches)) {
    for (const requirement of obligations(batch)) {
      const key = [requirement.target, requirement.lot, requirement.code].join('/');
      if (keys.has(key)) continue;
      keys.add(key);
      if (batch.id === 'G-102' && requirement.code === 'pull') continue;
      if (batch.id === 'G-201' && requirement.code === 'shrink') {
        receiveReport(data, normalizeReport(data, makeReport(requirement, 1, 4.2)));
      } else {
        receiveReport(data, normalizeReport(data, makeReport(requirement)));
      }
    }
  }
  return data;
}
