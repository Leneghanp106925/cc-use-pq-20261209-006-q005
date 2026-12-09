import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Desk } from '../plant/desk.js';
import { Register, saveSnapshot, validateSnapshot } from '../plant/store.js';
import { sample, makeReport } from '../plant/demo.js';
import { traceExport } from '../plant/trace.js';

const clock = () => '2026-12-09T00:00:00.000Z';
function fixture(t, save = saveSnapshot) {
  const folder = mkdtempSync(join(tmpdir(), 'quality-tests-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const file = join(folder, 'desk.json');
  const register = new Register(file, sample, save);
  const desk = new Desk(register, clock);
  return { register, desk, file };
}

function release(desk, id, request = 'release-' + id, outcome = 'released', overrides = {}) {
  const observed = desk.inspection(id);
  return desk.decide(id, { actor: 'han', request,
    expectedVersion: observed.release.decision?.version ?? 0,
    fingerprint: observed.inspection.fingerprint, note: '模拟处置', outcome, ...overrides });
}

function shipForm(desk, id, request, quantity = 10, overrides = {}) {
  const stock = desk.inventory(id);
  return {
    actor: 'lin', request, reference: 'OUT-' + request, destination: '模拟门店',
    quantity, expectedRemaining: stock.remaining, decision: stock.decision,
    fingerprint: stock.fingerprint, ...overrides,
  };
}

function correction(desk, lot, revision, value, request = 'revision-' + revision, code = 'metals') {
  return desk.submitReport({ ...makeReport({ target: 'material', lot, code }, revision, value),
    actor: 'wei', request });
}

test('共享来料修订影响两个成衣批，独立款式不需重新核验', t => {
  const { desk } = fixture(t);
  const first = release(desk, 'G-101');
  const other = desk.inspection('G-102');
  const missing = other.inspection.items.find(row => row.result === 'missing');
  desk.submitReport({ ...makeReport(missing), actor: 'wei', request: 'complete' });
  release(desk, 'G-102');
  const unaffected = desk.inspection('G-201');
  const initial = desk.dashboard();
  assert.equal(initial.quantities.available, 200);
  assert.equal(initial.counts.released, 2);
  const result = correction(desk, 'CT-21', 2, 11);
  assert.deepEqual(result.affected, [
    { batch: 'G-101', release: 'recheck' },
    { batch: 'G-102', release: 'recheck' },
  ]);
  assert.equal(desk.inspection('G-101').inspection.result, 'failed');
  assert.equal(desk.inspection('G-102').inspection.result, 'failed');
  assert.deepEqual(desk.inspection('G-201'), unaffected);
  const current = desk.dashboard();
  assert.equal(current.counts.recheck, 2);
  assert.equal(current.quantities.available, 0);
  assert.equal(current.quantities.remaining, 260);
  assert.equal(desk.certificate('G-101', 1).fingerprint, first.decision.fingerprint);
  const old = desk.certificate('G-101', 1).evidence.find(row => row.code === 'metals' && row.lot === 'CT-21');
  assert.equal(old.report.revision, 1);
});

test('出货、报告修订、暂扣、再放行保持真实数量与原流向', t => {
  const { desk, file } = fixture(t);
  release(desk, 'G-101');
  const form = shipForm(desk, 'G-101', 'first-shipment', 40);
  const shipped = desk.ship('G-101', form);
  assert.equal(shipped.stock.remaining, 80);
  assert.equal(shipped.move.decision, 1);
  correction(desk, 'CT-21', 2, 11);
  assert.equal(desk.inventory('G-101').available, 0);
  assert.throws(() => desk.ship('G-101', shipForm(desk, 'G-101', 'blocked')), { code: 'not-released' });
  const retry = desk.ship('G-101', form);
  assert.equal(retry.replayed, true);
  assert.deepEqual(retry.move, shipped.move);
  const held = release(desk, 'G-101', 'hold', 'held');
  assert.equal(held.decision.version, 2);
  correction(desk, 'CT-21', 3, 6);
  assert.equal(desk.inventory('G-101').available, 0);
  const again = release(desk, 'G-101', 'release-again');
  assert.equal(again.decision.version, 3);
  assert.equal(desk.inventory('G-101').available, 80);
  const second = desk.ship('G-101', shipForm(desk, 'G-101', 'second-shipment', 35));
  assert.equal(second.move.decision, 3);
  assert.equal(second.stock.remaining, 45);
  const reopened = new Desk(new Register(file), clock);
  const trace = reopened.trace('CT-21');
  const usage = trace.usage[0];
  assert.deepEqual(trace.totals, { initial: 200, shipped: 75, remaining: 125, available: 45 });
  assert.equal(usage.inventory.shipments.length, 2);
  assert.deepEqual(usage.inventory.shipments.map(row => row.decision), [3, 1]);
  assert.deepEqual(usage.decisions.map(row => row.version), [1, 2, 3]);
  assert.equal(reopened.certificate('G-101', 1).outcome, 'released');
  assert.deepEqual(reopened.ship('G-101', form).move, shipped.move);
  assert.equal(reopened.inventory('G-101').remaining, 45);
});

test('竞争出库必须与库存和用户看到的处置版本一致', t => {
  const { desk } = fixture(t);
  release(desk, 'G-101');
  const first = shipForm(desk, 'G-101', 'a', 90);
  const second = shipForm(desk, 'G-101', 'b', 40);
  desk.ship('G-101', first);
  assert.throws(() => desk.ship('G-101', second), { code: 'stock-changed' });
  assert.throws(() => desk.ship('G-101', shipForm(desk, 'G-101', 'too-big', 31)), { code: 'insufficient' });
  const old = shipForm(desk, 'G-101', 'c', 30);
  correction(desk, 'CT-21', 2, 1);
  release(desk, 'G-101', 'new-sign');
  assert.throws(() => desk.ship('G-101', old), { code: 'release-moved' });
  const final = desk.ship('G-101', shipForm(desk, 'G-101', 'c', 30));
  assert.equal(final.stock.shipped, 120);
  assert.equal(final.stock.remaining, 0);
  assert.equal(desk.inventory('G-101').available, 0);
  assert.equal(desk.inventory('G-101').shipments.length, 2);
});

test('交接单全局唯一，失败不消费流水，成功流水绑定原输入', t => {
  const { desk } = fixture(t);
  release(desk, 'G-101');
  const missing = desk.inspection('G-102').inspection.items.find(row => row.result === 'missing');
  desk.submitReport({ ...makeReport(missing), actor: 'wei', request: 'complete' });
  release(desk, 'G-102');
  const a = shipForm(desk, 'G-101', 'a', 20, { reference: 'SHARED' });
  desk.ship('G-101', a);
  const b = shipForm(desk, 'G-102', 'b', 15, { reference: 'SHARED' });
  assert.throws(() => desk.ship('G-102', b), { code: 'duplicate-shipment' });
  assert.equal(desk.inventory('G-102').remaining, 80);
  b.reference = 'NEW';
  desk.ship('G-102', b);
  assert.equal(desk.inventory('G-102').remaining, 65);
  assert.throws(() => desk.ship('G-102', { ...b, quantity: 16 }), { code: 'request-conflict' });
  assert.equal(desk.inventory('G-102').remaining, 65);
  const retry = desk.ship('G-102', b);
  assert.equal(retry.replayed, true);
  assert.equal(retry.move.quantity, 15);
});

test('岗位权限和修订输入分别核验，错误不修改档案', t => {
  const { desk } = fixture(t);
  const initial = desk.dashboard();
  assert.throws(() => release(desk, 'G-101', 'wrong', 'released', { actor: 'lin' }), { code: 'role' });
  const need = desk.inspection('G-101').inspection.items[0];
  assert.throws(() => desk.submitReport({ ...makeReport(need, 2), actor: 'han', request: 'wrong' }), { code: 'role' });
  const invalid = shipForm(desk, 'G-101', 'wrong', 5, { actor: 'wei' });
  assert.throws(() => desk.ship('G-101', invalid), { code: 'role' });
  assert.deepEqual(desk.dashboard(), initial);
  const hold = release(desk, 'G-201', 'hold', 'held');
  assert.equal(hold.decision.outcome, 'held');
  assert.equal(desk.inventory('G-201').available, 0);
});

test('落盘故障不留下半次正式出库，随后同流水可成功重试', t => {
  let failing = false;
  const { desk, file, register } = fixture(t, (path, next) => {
    if (failing) throw new Error('模拟磁盘故障');
    saveSnapshot(path, next);
  });
  release(desk, 'G-101');
  const form = shipForm(desk, 'G-101', 'retry', 70);
  const previous = readFileSync(file, 'utf8');
  const revision = desk.dashboard().revision;
  failing = true;
  assert.throws(() => desk.ship('G-101', form), /模拟磁盘故障/);
  assert.equal(readFileSync(file, 'utf8'), previous);
  assert.equal(desk.dashboard().revision, revision);
  assert.equal(desk.inventory('G-101').remaining, 120);
  const saved = register.read(data => data);
  assert.equal(saved.receipts['lin/retry'], undefined);
  failing = false;
  const updated = desk.ship('G-101', form);
  assert.equal(updated.replayed, false);
  assert.equal(updated.stock.remaining, 50);
  assert.equal(updated.revision, revision + 1);
  assert.deepEqual(new Desk(new Register(file)).inventory('G-101'), desk.inventory('G-101'));
});

test('恢复档案检查已签发依据、出库引用和数据余额', t => {
  const { desk, file } = fixture(t);
  release(desk, 'G-101');
  desk.ship('G-101', shipForm(desk, 'G-101', 'integrity', 10));
  const original = JSON.parse(readFileSync(file, 'utf8'));
  validateSnapshot(original);
  const changed = structuredClone(original);
  changed.batches['G-101'].movements[0].quantity = 121;
  assert.throws(() => validateSnapshot(changed), { code: 'snapshot' });
  const missing = structuredClone(original);
  delete missing.reports['material/CT-21/metals'];
  assert.throws(() => validateSnapshot(missing), { code: 'report-reference' });
  const reference = structuredClone(original);
  reference.batches['G-101'].movements[0].decision = 3;
  assert.throws(() => validateSnapshot(reference), { code: 'snapshot' });
  writeFileSync(file, JSON.stringify(reference));
  assert.throws(() => new Register(file), { code: 'snapshot' });
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), reference);
});

test('追查导出保留实际交接单与当前覆盖，不重复计算批次汇总', t => {
  const { desk } = fixture(t);
  release(desk, 'G-101');
  desk.ship('G-101', shipForm(desk, 'G-101', 'first', 12, { destination: '模拟门店\t甲' }));
  desk.ship('G-101', shipForm(desk, 'G-101', 'second', 8, { destination: '模拟门店乙' }));
  const trace = desk.trace('CT-21');
  assert.equal(trace.totals.initial, 200);
  assert.equal(trace.totals.shipped, 20);
  assert.equal(trace.totals.available, 100);
  assert.equal(trace.usage.length, 2);
  const rows = traceExport(trace).trimEnd().split('\n');
  assert.equal(rows.length, 4);
  assert.ok(rows.every(line => line.split('\t').length === 10 || line === rows.at(-1)));
  assert.ok(rows.some(line => line.includes('模拟门店 甲')));
  assert.ok(rows.some(line => line.includes('OUT-second')));
  assert.throws(() => desk.trace('UNKNOWN'), { code: 'lot' });
});
