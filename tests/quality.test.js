import assert from 'node:assert/strict';
import test from 'node:test';
import { checks, date, registerBatch, obligations, getStyle } from '../quality/catalog.js';
import { normalizeReport, receiveReport, reportHistory, currentReport, resultOf, affectedBatches } from '../quality/reports.js';
import { inspectEvidence, releaseStatus, registerDecision, certificate, compareDecision } from '../quality/review.js';
import { summarizeInspection, qualityLabel } from '../quality/summary.js';
import { empty } from '../plant/store.js';
import { makeReport, sample } from '../plant/demo.js';

const time = '2026-12-09T01:00:00.000Z';
const plan = () => ({
  id: 'DE-1', style: 'romper', manufactured: '2026-12-09', quantity: 80,
  parts: [
    { role: 'shell', lot: 'MB-1', supplier: '原料甲' },
    { role: 'fastener', lot: 'MB-2', supplier: '原料乙' },
  ],
});

function submit(data, requirement, revision, value) {
  const report = normalizeReport(data, makeReport(requirement, revision, value));
  return receiveReport(data, report);
}

function decide(data, batch, outcome = 'released', extras = {}) {
  const inspection = inspectEvidence(data, batch);
  return registerDecision(data, batch, {
    actor: 'han', outcome, expectedVersion: batch.decisions.length,
    fingerprint: inspection.fingerprint, note: '测试处置', ...extras,
  }, time);
}

test('登记成衣款式必须匹配完整部件且供方一致', () => {
  const data = empty();
  const batch = registerBatch(data, plan());
  assert.deepEqual(batch.parts, plan().parts);
  assert.equal(batch.quantity, 80);
  assert.equal(batch.decisions.length, 0);
  assert.equal(batch.movements.length, 0);
  const copy = plan();
  assert.throws(() => registerBatch(data, copy), { code: 'batch-exists' });
  copy.id = 'DE-2';
  copy.parts[0].supplier = '不同供方';
  assert.throws(() => registerBatch(data, copy), { code: 'supplier' });
  assert.deepEqual(Object.keys(data.batches), ['DE-1']);
  copy.parts = [{ role: 'shell', lot: 'OTHER', supplier: '甲' }];
  assert.throws(() => registerBatch(data, copy), { code: 'parts' });
  copy.parts.push(copy.parts[0]);
  assert.throws(() => registerBatch(data, copy), { code: 'part-role' });
  assert.equal(Object.keys(data.batches).length, 1);
});

test('日期、款式以及件数遵循公开登记边界', () => {
  assert.equal(date('2024-02-29'), '2024-02-29');
  assert.throws(() => date('2026-02-29'), { code: 'date' });
  assert.throws(() => date('26-12-09'), { code: 'date' });
  assert.throws(() => getStyle('unknown'), { code: 'style' });
  const data = empty();
  const body = plan();
  for (const quantity of [0, -1, 1.5, '12', 100001]) {
    body.quantity = quantity;
    assert.throws(() => registerBatch(data, body), { code: 'amount' });
    assert.equal(Object.keys(data.batches).length, 0);
  }
  body.quantity = 100000;
  assert.equal(registerBatch(data, body).quantity, 100000);
});

test('不同款式的应检矩阵按物料角色和本批成衣构建', () => {
  const data = sample();
  const first = obligations(data.batches['G-101']);
  const jacket = obligations(data.batches['G-201']);
  assert.equal(first.length, 6);
  assert.equal(jacket.length, 9);
  assert.deepEqual(first.filter(row => row.target === 'material').map(row => [row.role, row.code]), [
    ['shell', 'metals'], ['shell', 'softener'], ['fastener', 'metals'],
  ]);
  assert.equal(first.filter(row => row.target === 'garment').length, 3);
  assert.ok(first.filter(row => row.target === 'garment').every(row => row.lot === 'G-101'));
  assert.deepEqual(jacket.filter(row => row.role === 'zip').map(row => row.code), ['metals', 'softener']);
  const sibling = affectedBatches(data, 'material', 'CT-21');
  assert.deepEqual(sibling.map(row => row.id), ['G-101', 'G-102']);
  assert.deepEqual(affectedBatches(data, 'garment', 'G-101').map(row => row.id), ['G-101']);
});

test('报告精度、检测方法、单位、样品层级以及登记批号必须一致', () => {
  const data = sample();
  const need = obligations(data.batches['G-101'])[0];
  const report = makeReport(need, 2, 1.23);
  assert.equal(normalizeReport(data, report).value, 1.23);
  const invalid = [
    [{ ...report, unit: 'ppm' }, 'method'],
    [{ ...report, method: 'OTHER' }, 'method'],
    [{ ...report, target: 'garment' }, 'target'],
    [{ ...report, lot: 'UNKNOWN' }, 'sample'],
    [{ ...report, value: 1.234 }, 'measurement'],
    [{ ...report, value: NaN }, 'measurement'],
    [{ ...report, value: -1 }, 'measurement'],
    [{ ...report, revision: 0 }, 'amount'],
    [{ ...report, laboratory: '' }, 'text'],
    [{ ...report, tested: '2026-11-31' }, 'date'],
  ];
  for (const [body, code] of invalid) {
    assert.throws(() => normalizeReport(data, body), { code });
  }
  const before = reportHistory(data, need.target, need.lot, need.code);
  assert.equal(before.length, 1);
  assert.equal(before[0].revision, 1);
});

test('报告边界取等通过，洗后变形两侧失败，等级必须按有效范围', () => {
  const data = sample();
  const batch = data.batches['G-101'];
  for (const need of obligations(batch)) {
    const spec = checks[need.code];
    const limit = spec.upper ?? spec.lower;
    const atLimit = normalizeReport(data, makeReport(need, 2, limit));
    assert.equal(resultOf(atLimit), 'passed');
    if (need.code !== 'appearance') {
      const step = 1 / 10 ** spec.digits;
      const raw = spec.upper !== undefined ? limit + step : limit - step;
      const value = Number(raw.toFixed(spec.digits));
      const outside = normalizeReport(data, makeReport(need, 2, value));
      assert.equal(resultOf(outside), 'failed');
    }
  }
  const shrink = obligations(batch).find(row => row.code === 'shrink');
  assert.equal(resultOf(normalizeReport(data, makeReport(shrink, 2, -3))), 'passed');
  assert.equal(resultOf(normalizeReport(data, makeReport(shrink, 2, -3.1))), 'failed');
  const appearance = obligations(batch).find(row => row.code === 'appearance');
  assert.throws(() => normalizeReport(data, makeReport(appearance, 2, 6)), { code: 'measurement' });
});

test('迟到的报告保留但不改变已采用的当前版本', () => {
  const data = sample();
  const need = obligations(data.batches['G-101'])[0];
  const current = submit(data, need, 3, 5);
  assert.equal(current.outcome, 'current');
  const late = submit(data, need, 2, 11);
  assert.equal(late.outcome, 'late');
  assert.equal(late.activeRevision, 3);
  assert.equal(currentReport(data, need).value, 5);
  const history = reportHistory(data, need.target, need.lot, need.code);
  assert.deepEqual(history.map(row => row.revision), [3, 2, 1]);
  const duplicate = submit(data, need, 2, 11);
  assert.equal(duplicate.outcome, 'duplicate');
  assert.throws(() => submit(data, need, 2, 8), { code: 'report-conflict' });
  assert.deepEqual(reportHistory(data, need.target, need.lot, need.code), history);
  const wrong = { ...makeReport(obligations(data.batches['G-101'])[1], 2), document: current.report.document };
  assert.throws(() => receiveReport(data, normalizeReport(data, wrong)), { code: 'document-conflict' });
});

test('报告完整性、不合格优先和部件进度有对应的实际项目', () => {
  const data = sample();
  const a = inspectEvidence(data, data.batches['G-101']);
  const b = inspectEvidence(data, data.batches['G-102']);
  const c = inspectEvidence(data, data.batches['G-201']);
  assert.deepEqual([a.result, b.result, c.result], ['passed', 'incomplete', 'failed']);
  assert.equal(a.items.length, 6);
  assert.equal(b.missing, 1);
  assert.equal(c.failed, 1);
  const breakdown = summarizeInspection(b);
  const finished = breakdown.find(row => row.role === 'finished');
  assert.equal(finished.result, 'incomplete');
  assert.equal(finished.passed, 2);
  assert.equal(finished.blockedBy[0].code, 'pull');
  assert.equal(qualityLabel(data.batches['G-102'], b).passed, 5);
  const need = b.items.find(row => row.code === 'metals' && row.lot === 'CT-21');
  submit(data, need, 2, 20);
  const now = inspectEvidence(data, data.batches['G-102']);
  assert.deepEqual([now.result, now.failed, now.missing], ['failed', 1, 1]);
});

test('主管不允许在材料未完整或项目失败时签发放行', () => {
  const data = sample();
  const incomplete = data.batches['G-102'];
  const failed = data.batches['G-201'];
  assert.throws(() => decide(data, incomplete), { code: 'not-passed' });
  assert.throws(() => decide(data, failed), { code: 'not-passed' });
  assert.equal(incomplete.decisions.length, 0);
  assert.equal(failed.decisions.length, 0);
  const hold = decide(data, incomplete, 'held');
  assert.equal(hold.outcome, 'held');
  assert.equal(hold.requirements.find(row => row.code === 'pull').reference, null);
  const old = certificate(data, incomplete, 1);
  assert.equal(old.evidence.find(row => row.code === 'pull').report, null);
  const need = obligations(incomplete).find(row => row.code === 'pull');
  submit(data, need, 1, 45);
  assert.equal(releaseStatus(data, incomplete).status, 'held');
  const release = decide(data, incomplete);
  assert.equal(release.version, 2);
  assert.equal(releaseStatus(data, incomplete).eligible, true);
  assert.deepEqual(certificate(data, incomplete, 1), old);
});

test('查看同值新版时仍要重新核验，原凭证的测量和部件始终可查', () => {
  const data = sample();
  const a = data.batches['G-101'];
  const first = decide(data, a);
  const origin = certificate(data, a, 1);
  const need = obligations(a)[0];
  submit(data, need, 2, 0);
  assert.equal(inspectEvidence(data, a).result, 'passed');
  assert.equal(releaseStatus(data, a).status, 'recheck');
  assert.throws(() => decide(data, a, 'released', { fingerprint: first.fingerprint }), { code: 'evidence-changed' });
  assert.throws(() => decide(data, a, 'released', { expectedVersion: 0 }), { code: 'decision-changed' });
  const next = decide(data, a);
  assert.equal(next.version, 2);
  assert.equal(releaseStatus(data, a).eligible, true);
  assert.deepEqual(certificate(data, a, 1), origin);
  assert.throws(() => decide(data, a), { code: 'same-decision' });
  const comparison = compareDecision(data, a, 1, 2);
  assert.deepEqual([comparison.previous, comparison.current], ['released', 'released']);
  assert.equal(comparison.changes.length, 1);
  assert.deepEqual([comparison.changes[0].earlier, comparison.changes[0].later], [1, 2]);
  assert.deepEqual([comparison.changes[0].earlierValue, comparison.changes[0].laterValue], [0, 0]);
});
