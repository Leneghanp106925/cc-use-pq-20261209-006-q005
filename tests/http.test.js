import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { bundle } from '../frontend-pipeline/bundle.js';
import { openDesk } from '../launch.js';
import { makeReport } from '../plant/demo.js';
import { populated } from '../plant/demo-large.js';

async function fixture(t, initial) {
  const folder = await mkdtemp(join(tmpdir(), 'quality-http-'));
  const dist = join(folder, 'dist');
  const manifest = await bundle(dist);
  const station = await openDesk({ dist, port: 0, file: join(folder, 'desk.json'), initial });
  t.after(async () => {
    await new Promise(resolve => station.service.close(resolve));
    await rm(folder, { recursive: true, force: true });
  });
  const read = async path => {
    const response = await fetch(station.origin + path);
    return { status: response.status, body: await response.json(), headers: response.headers };
  };
  const post = async (path, body) => {
    const response = await fetch(station.origin + path, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    });
    return { status: response.status, body: await response.json() };
  };
  return { ...station, read, post, manifest, dist };
}

test('真实 HTTP 校验隔离当前、旧版本和仓储办理', async t => {
  const { read, post } = await fixture(t);
  const overview = await read('/api/dashboard');
  assert.equal(overview.status, 200);
  assert.equal(overview.body.batches.length, 3);
  assert.equal(overview.body.quantities.initial, 260);
  const detail = await read('/api/batches/G-101');
  const matrix = detail.body.inspection;
  const form = {
    actor: 'han', request: 'approve', outcome: 'released',
    expectedVersion: 0, fingerprint: matrix.fingerprint, note: '确认模拟证据',
  };
  const released = await post('/api/batches/G-101/decision', form);
  assert.equal(released.status, 200);
  assert.equal(released.body.inventory.available, 120);
  const stock = (await read('/api/batches/G-101/stock')).body;
  const shipment = {
    actor: 'lin', request: 'ship', expectedRemaining: stock.remaining, decision: stock.decision,
    fingerprint: stock.fingerprint, reference: 'OUT-1', destination: '模拟仓', quantity: 30,
  };
  const sent = await post('/api/batches/G-101/ship', shipment);
  assert.equal(sent.status, 200);
  assert.equal(sent.body.stock.remaining, 90);
  const certificate = await read('/api/batches/G-101/certificate?version=1&download=1');
  assert.match(certificate.headers.get('content-disposition'), /G-101-v1.json/);
  const changed = await post('/api/reports', { ...makeReport(matrix.items[0], 2, 20),
    actor: 'wei', request: 'correction' });
  assert.equal(changed.status, 200);
  assert.equal(changed.body.affected.length, 2);
  const current = (await read('/api/batches/G-101/stock')).body;
  assert.equal(current.release, 'recheck');
  assert.equal(current.available, 0);
  assert.deepEqual((await read('/api/batches/G-101/certificate?version=1')).body, certificate.body);
  const repeat = await post('/api/batches/G-101/ship', shipment);
  assert.equal(repeat.body.replayed, true);
  assert.deepEqual(repeat.body.move, sent.body.move);
  const fresh = await post('/api/batches/G-101/ship', { ...shipment, request: 'new', reference: 'OUT-2',
    expectedRemaining: current.remaining, fingerprint: current.fingerprint });
  assert.equal(fresh.status, 409);
  assert.equal(fresh.body.code, 'not-released');
  const trace = await read('/api/trace/CT-21');
  assert.equal(trace.body.totals.shipped, 30);
  assert.equal(trace.body.totals.available, 0);
});

test('HTTP 输入、缺失资源和重复编号给出明确可分辨的状态', async t => {
  const { read, post, origin } = await fixture(t);
  for (const [route, code] of [
    ['/api/batches/MISSING', 'batch'],
    ['/api/trace/FAKE', 'lot'],
    ['/api/other', 'route'],
    ['/api/batches/G-101/certificate?version=1', 'certificate'],
  ]) {
    const response = await read(route);
    assert.equal(response.status, 404);
    assert.equal(response.body.code, code);
  }
  const badVersion = await read('/api/batches/G-101/certificate?version=-2');
  assert.equal(badVersion.status, 400);
  assert.equal(badVersion.body.code, 'version');
  const forgedRole = await post('/api/reports', { actor: 'lin', request: 'test' });
  assert.equal(forgedRole.status, 403);
  assert.equal(forgedRole.body.code, 'role');
  const broken = await fetch(origin + '/api/reports', { method: 'POST',
    headers: { 'content-type': 'application/json' }, body: '{"actor":' });
  assert.equal(broken.status, 400);
  assert.equal((await broken.json()).code, 'json');
  const text = await fetch(origin + '/api/reports', { method: 'POST', body: 'text' });
  assert.equal(text.status, 415);
  const duplicate = await post('/api/batches', {
    actor: 'lin', request: 'duplicate', id: 'G-101', style: 'romper',
    manufactured: '2026-12-08', quantity: 1, parts: [],
  });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.code, 'batch-exists');
  assert.equal((await read('/api/dashboard')).body.revision, 0);
});

test('实际构建资源的分包入口、响应类型和字节长度相符', async t => {
  const { origin, manifest, dist } = await fixture(t);
  assert.notEqual(manifest.default, manifest.full);
  const defaultHTML = await (await fetch(origin)).text();
  const fullHTML = await (await fetch(origin + '/?mode=full')).text();
  assert.ok(defaultHTML.includes(manifest.default));
  assert.ok(fullHTML.includes(manifest.full));
  assert.ok(defaultHTML.includes('合成'));
  const entry = manifest.chunks.find(chunk => chunk.file === manifest.default);
  assert.ok(entry.dynamic.length >= 4);
  const full = manifest.chunks.find(chunk => chunk.file === manifest.full);
  assert.equal(full.dynamic.length, 0);
  assert.ok(entry.bytes < full.bytes / 2);
  for (const row of manifest.chunks) {
    const response = await fetch(origin + '/assets/' + row.file);
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /javascript/);
    assert.match(response.headers.get('cache-control'), /immutable/);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, row.bytes);
    assert.deepEqual(body, await readFile(join(dist, row.file)));
  }
  const css = await fetch(origin + '/assets/' + manifest.css);
  assert.equal(css.status, 200);
  assert.match(css.headers.get('content-type'), /text\/css/);
  const missing = await fetch(origin + '/assets/unknown.js');
  assert.equal(missing.status, 404);
});

test('扫码查询 HTTP 入口区分报告版本用途并返回批次出货余额', async t => {
  const { read, post } = await fixture(t, populated);
  const lot = await read('/api/lookup?mode=lot&q=CT-20');
  assert.equal(lot.status, 200);
  assert.equal(lot.body.rowCount, 8);
  assert.ok(lot.body.rows.length <= 20);
  const metals = lot.body.series.find(series => series.code === 'metals');
  const v1 = metals.history.find(row => row.revision === 1);
  const v2 = metals.history.find(row => row.revision === 2);
  assert.equal(v1.formal, true);
  assert.equal(v2.formal, false);
  const doc = await read('/api/lookup?mode=document&q=' + encodeURIComponent(metals.document));
  assert.equal(doc.status, 200);
  assert.equal(doc.body.series.length, 1);
  for (const row of doc.body.rows) {
    assert.equal(typeof row.shipped, 'number');
    assert.equal(typeof row.available, 'number');
  }
  const missing = await read('/api/lookup?mode=lot&q=NO-SUCH');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.code, 'lookup');
  const badMode = await read('/api/lookup?mode=evil&q=CT-20');
  assert.equal(badMode.status, 400);
  assert.equal(badMode.body.code, 'lookup-mode');

  const target = lot.body.rows.find(row => row.available > 0);
  const baselineReply = await read('/api/lookup?mode=lot&q=CT-20&batch=' + encodeURIComponent(target.batch));
  assert.equal(baselineReply.status, 200);
  assert.equal(baselineReply.body.batch.id, target.batch);
  const baselineQuery = encodeURIComponent(JSON.stringify(baselineReply.body));
  const before = await read('/api/lookup?mode=lot&q=CT-20&batch=' +
    encodeURIComponent(target.batch) + '&baseline=' + baselineQuery);
  assert.deepEqual(before.body.drift, []);
  const stock = (await read('/api/batches/' + target.batch + '/stock')).body;
  await post('/api/batches/' + target.batch + '/ship', {
    actor: 'lin', request: 'http-drift', reference: 'OUT-HTTP-DRIFT',
    destination: '模拟门店', quantity: 5, expectedRemaining: stock.remaining,
    decision: stock.decision, fingerprint: stock.fingerprint,
  });
  const after = await read('/api/lookup?mode=lot&q=CT-20&batch=' +
    encodeURIComponent(target.batch) + '&baseline=' + baselineQuery);
  assert.ok(after.body.drift.some(change => change.kind === 'shipped'));
  const tampered = await read('/api/lookup?mode=lot&q=CT-20&batch=' +
    encodeURIComponent(target.batch) + '&baseline=' + encodeURIComponent('{"mode":"lot"}'));
  assert.equal(tampered.status, 400);
  assert.equal(tampered.body.code, 'baseline');
  const unknownSelection = await read('/api/lookup?mode=lot&q=CT-20&batch=G-999');
  assert.equal(unknownSelection.status, 404);
  assert.equal(unknownSelection.body.code, 'lookup-selection');
});
