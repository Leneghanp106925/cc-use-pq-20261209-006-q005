import { mkdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { ensure, identifier } from '../quality/catalog.js';
import { locateReport } from '../quality/reports.js';

export function empty() {
  return { schema: 1, revision: 0, batches: {}, reports: {}, receipts: {} };
}

export function validateSnapshot(data) {
  ensure(data && data.schema === 1 && Number.isSafeInteger(data.revision) && data.revision >= 0,
    'snapshot', '档案版本不合法', 500);
  ensure(data.batches && data.reports && data.receipts, 'snapshot', '档案缺少栏目', 500);
  const shipmentIds = new Set();
  for (const [id, batch] of Object.entries(data.batches)) {
    ensure(batch.id === id && Number.isSafeInteger(batch.quantity) && batch.quantity > 0,
      'snapshot', '成衣批档案无效', 500);
    let number = 0;
    for (const decision of batch.decisions) {
      ensure(decision.version === ++number, 'snapshot', '处置单次序不合法', 500);
      for (const item of decision.requirements) {
        if (item.reference) locateReport(data, item.reference);
      }
    }
    let dispatched = 0;
    for (const shipment of batch.movements) {
      ensure(!shipmentIds.has(shipment.reference), 'snapshot', '交接单重复', 500);
      shipmentIds.add(shipment.reference);
      const decision = batch.decisions.find(item => item.version === shipment.decision);
      ensure(decision?.outcome === 'released' && decision.fingerprint === shipment.fingerprint,
        'snapshot', '交接单缺少原放行依据', 500);
      ensure(Number.isSafeInteger(shipment.quantity) && shipment.quantity > 0,
        'snapshot', '出货量无效', 500);
      dispatched += shipment.quantity;
    }
    ensure(dispatched <= batch.quantity, 'snapshot', '出货超量', 500);
  }
  for (const rows of Object.values(data.reports)) {
    ensure(Array.isArray(rows) && rows.length > 0, 'snapshot', '报告历史为空', 500);
    for (let i = 1; i < rows.length; i++) {
      ensure(rows[i - 1].revision < rows[i].revision, 'snapshot', '报告历史顺序不合法', 500);
    }
  }
  for (const entry of Object.values(data.receipts)) {
    ensure(entry.revision <= data.revision && Number.isSafeInteger(entry.revision),
      'snapshot', '办理回执无效', 500);
  }
}

export function saveSnapshot(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = path + '.' + randomUUID() + '.tmp';
  try {
    writeFileSync(temporary, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temporary, path);
  } catch (error) {
    rmSync(temporary, { force: true });
    throw error;
  }
}

function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, canonical(value[key])]));
}

export class Register {
  #state;
  constructor(path, initial = empty, save = saveSnapshot) {
    this.path = path;
    this.save = save;
    try {
      this.#state = JSON.parse(readFileSync(path, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.#state = initial();
      validateSnapshot(this.#state);
      save(path, this.#state);
    }
    validateSnapshot(this.#state);
  }

  read(project) {
    return structuredClone(project(this.#state));
  }

  commit(actor, request, operation, fields, change) {
    const key = identifier(actor, '办理者') + '/' + identifier(request, '办理流水');
    const signature = JSON.stringify(canonical([operation, fields]));
    const previous = this.#state.receipts[key];
    if (previous) {
      ensure(previous.signature === signature, 'request-conflict', '该流水已对应另一项办理', 409);
      return structuredClone({ ...previous.result, revision: previous.revision, replayed: true });
    }
    const next = structuredClone(this.#state);
    const result = structuredClone(change(next));
    next.revision++;
    next.receipts[key] = { signature, revision: next.revision, result };
    validateSnapshot(next);
    this.save(this.path, next);
    this.#state = next;
    return structuredClone({ ...result, revision: next.revision, replayed: false });
  }
}
