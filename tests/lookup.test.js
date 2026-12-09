import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Desk } from '../plant/desk.js';
import { Register } from '../plant/store.js';
import { populated } from '../plant/demo-large.js';
import { sample, makeReport } from '../plant/demo.js';
import { lookup, lookupBaseline, describeDrift, LOOKUP_ROW_LIMIT } from '../plant/lookup.js';
import { normalizeReport, receiveReport } from '../quality/reports.js';

const clock = () => '2026-12-09T00:00:00.000Z';
function fixture(t) {
  const folder = mkdtempSync(join(tmpdir(), 'quality-lookup-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const desk = new Desk(new Register(join(folder, 'desk.json'), populated), clock);
  return { desk, data: populated() };
}

test('至少 45 个合法成衣批且档案通过完整性检查', () => {
  const data = populated();
  assert.ok(Object.keys(data.batches).length >= 45);
  assert.equal(Object.keys(data.batches).length, 48);
  for (const batch of Object.values(data.batches)) {
    assert.ok(batch.quantity > 0);
    assert.ok(batch.parts.length >= 2);
  }
});

test('来料批号查询返回报告身份、版本用途和出货余额', () => {
  const data = populated();
  const answer = lookup(data, 'lot', 'CT-20');
  assert.equal(answer.mode, 'lot');
  assert.equal(answer.term, 'CT-20');
  assert.ok(answer.series.length >= 2);
  const metals = answer.series.find(series => series.code === 'metals');
  assert.equal(metals.document, 'LAB-CT-20-metals');
  assert.equal(metals.current, 3);
  const revisions = metals.history.map(row => row.revision);
  assert.deepEqual(revisions, [3, 2, 1]);
  const first = metals.history.find(row => row.revision === 1);
  const second = metals.history.find(row => row.revision === 2);
  const third = metals.history.find(row => row.revision === 3);
  assert.equal(first.formal, true);
  assert.equal(first.firstDecision, 1);
  assert.equal(second.formal, false);
  assert.equal(second.active, false);
  assert.equal(third.formal, true);
  assert.equal(third.active, true);
  for (const row of answer.rows) {
    assert.ok(Number.isSafeInteger(row.shipped));
    assert.ok(Number.isSafeInteger(row.available));
    assert.ok(row.available <= row.remaining);
  }
  assert.equal(answer.shown, Math.min(answer.rowCount, LOOKUP_ROW_LIMIT));
});

test('报告号查询只返回该报告所属系列及正式使用它的批次', () => {
  const data = populated();
  const answer = lookup(data, 'document', 'LAB-CT-20-metals');
  assert.equal(answer.series.length, 1);
  assert.equal(answer.series[0].code, 'metals');
  assert.ok(answer.rowCount >= 2);
  for (const row of answer.rows) {
    assert.ok(row.references.some(ref => ref.document === 'LAB-CT-20-metals'));
  }
  assert.throws(() => lookup(data, 'document', 'LAB-NOPE'), { code: 'lookup', status: 404 });
  assert.throws(() => lookup(data, 'lot', 'ZZ-9'), { code: 'lookup', status: 404 });
  assert.throws(() => lookup(data, 'weird', 'CT-20'), { code: 'lookup-mode' });
});

test('两版均被正式处置引用时各自标记正式用途', () => {
  const data = populated();
  const answer = lookup(data, 'lot', 'CT-24');
  const softener = answer.series.find(series => series.code === 'softener');
  assert.ok(softener);
  const formal = softener.history.filter(row => row.formal);
  assert.ok(formal.length >= 2);
  const decisions = new Set(formal.flatMap(row => [row.firstDecision]));
  assert.ok(decisions.size >= 2);
});

test('查询结果的已出库与可出库和库存快照一致', t => {
  const { desk } = fixture(t);
  const answer = desk.lookup('lot', 'CT-20');
  for (const row of answer.rows) {
    const inventory = desk.inventory(row.batch);
    assert.equal(row.shipped, inventory.shipped);
    assert.equal(row.remaining, inventory.remaining);
    assert.equal(row.available, inventory.available);
    assert.equal(row.release, inventory.release);
  }
  const sums = answer.rows.reduce((total, row) => {
    total.shipped += row.shipped;
    total.available += row.available;
    return total;
  }, { shipped: 0, available: 0 });
  assert.deepEqual({ shipped: answer.totals.shipped, available: answer.totals.available }, sums);
});

test('另一会话出货后，基线与当前结果的差异可被逐项列出', () => {
  const data = populated();
  const answer = lookup(data, 'lot', 'CT-20');
  const target = answer.rows.find(row => row.available > 0);
  assert.ok(target);
  const baseline = lookupBaseline(data, 'lot', 'CT-20', target.batch);
  assert.equal(baseline.batch.id, target.batch);
  const changed = structuredClone(data);
  changed.revision++;
  const batch = changed.batches[target.batch];
  batch.movements.push({
    reference: 'OUT-DRIFT-1', destination: '模拟门店', quantity: 7,
    timestamp: clock(), actor: 'lin', decision: target.decision,
    fingerprint: target.fingerprint,
  });
  const current = lookup(changed, 'lot', 'CT-20');
  const drift = describeDrift(baseline, current);
  const kinds = drift.map(change => change.kind).sort();
  assert.ok(kinds.includes('shipped'));
  assert.ok(kinds.includes('remaining'));
  assert.ok(kinds.includes('available'));
  const shipped = drift.find(change => change.kind === 'shipped');
  assert.equal(shipped.to - shipped.from, 7);
  assert.deepEqual(describeDrift(baseline, answer), []);
});

test('实验室更正报告后差异包含报告版次变化', () => {
  const data = populated();
  const answer = lookup(data, 'lot', 'CT-20');
  const target = answer.rows[0].batch;
  const baseline = lookupBaseline(data, 'lot', 'CT-20', target);
  const changed = structuredClone(data);
  changed.revision++;
  const requirement = { target: 'material', lot: 'CT-20', code: 'softener' };
  const report = makeReport(requirement, 3, 0.06);
  receiveReport(changed, normalizeReport(changed, report));
  const current = lookup(changed, 'lot', 'CT-20');
  const drift = describeDrift(baseline, current);
  assert.ok(drift.some(change => change.kind === 'report-revision' && change.code === 'softener'));
  assert.ok(drift.some(change => change.kind === 'fingerprint'));
});

test('首屏结果行最多 20 行并标明截断', () => {
  const data = populated();
  // 让 CT-20 被额外成衣批引用，构造超过 20 个关联批次。
  const source = data.batches[Object.keys(data.batches)[0]];
  const sharedLot = source.parts[0].lot;
  for (let index = 0; index < 18; index++) {
    const id = 'G-9' + String(10 + index);
    data.batches[id] = {
      id, style: source.style, manufactured: '2026-12-09', quantity: 40,
      parts: source.parts.map(part => ({ ...part })), decisions: [], movements: [],
    };
  }
  const answer = lookup(data, 'lot', sharedLot);
  assert.ok(answer.rowCount > LOOKUP_ROW_LIMIT);
  assert.equal(answer.rows.length, LOOKUP_ROW_LIMIT);
  assert.equal(answer.shown, LOOKUP_ROW_LIMIT);
  assert.equal(answer.truncated, true);
});

test('基线只接受查询范围内的批次', () => {
  const data = populated();
  assert.throws(() => lookupBaseline(data, 'lot', 'CT-20', 'G-999'),
    { code: 'lookup-selection', status: 404 });
});

test('小样本档案同样可以查询，缺失编号给出 404', () => {
  const data = sample();
  const answer = lookup(data, 'lot', 'CT-21');
  assert.equal(answer.rowCount, 2);
  const document = answer.series[0].document;
  const byDocument = lookup(data, 'document', document);
  assert.equal(byDocument.term, document);
  assert.equal(byDocument.series[0].document, document);
  assert.equal(byDocument.rowCount, 2);
  assert.deepEqual(byDocument.rows.map(row => row.batch).sort(), ['G-101', 'G-102']);
});
