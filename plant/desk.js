import { stations, styles, checks, role, findBatch, registerBatch } from '../quality/catalog.js';
import { normalizeReport, receiveReport, reportHistory, affectedBatches } from '../quality/reports.js';
import { inspectEvidence, releaseStatus, registerDecision, certificate, compareDecision } from '../quality/review.js';
import { qualityLabel } from '../quality/summary.js';
import { dispatch, inventorySnapshot } from './warehouse.js';
import { dashboard, lotTrace } from './trace.js';
import { lookup, lookupBaseline, describeDrift } from './lookup.js';

export class Desk {
  constructor(register, clock = () => new Date().toISOString()) {
    this.register = register;
    this.clock = clock;
  }

  catalog() {
    return structuredClone({ stations, styles, checks });
  }

  dashboard() {
    return this.register.read(dashboard);
  }

  registerBatch(body) {
    role(body.actor, 'warehouse');
    return this.register.commit(body.actor, body.request, 'register-batch', body, data => {
      const batch = registerBatch(data, body);
      return { batch: batch.id, quantity: batch.quantity };
    });
  }

  submitReport(body) {
    role(body.actor, 'lab');
    return this.register.commit(body.actor, body.request, 'submit-report', body, data => {
      const report = normalizeReport(data, body);
      const receipt = receiveReport(data, report);
      const affected = affectedBatches(data, report.target, report.lot).map(batch => ({
        batch: batch.id, release: releaseStatus(data, batch).status,
      }));
      return { ...receipt, affected };
    });
  }

  reports(target, lot, code) {
    return this.register.read(data => reportHistory(data, target, lot, code));
  }

  inspection(id) {
    return this.register.read(data => {
      const batch = findBatch(data, id);
      const inspection = inspectEvidence(data, batch);
      return { batch, inspection, quality: qualityLabel(batch, inspection), release: releaseStatus(data, batch, inspection),
        inventory: inventorySnapshot(data, batch) };
    });
  }

  decide(id, body) {
    role(body.actor, 'release');
    return this.register.commit(body.actor, body.request, 'decision', { id, body }, data => {
      const batch = findBatch(data, id);
      const decision = registerDecision(data, batch, body, this.clock());
      return { id, decision, inventory: inventorySnapshot(data, batch) };
    });
  }

  certificate(id, version) {
    return this.register.read(data => certificate(data, findBatch(data, id), version));
  }

  compare(id, before, after) {
    return this.register.read(data => compareDecision(data, findBatch(data, id), before, after));
  }

  inventory(id) {
    return this.register.read(data => inventorySnapshot(data, findBatch(data, id)));
  }

  ship(id, body) {
    role(body.actor, 'warehouse');
    return this.register.commit(body.actor, body.request, 'shipment', { id, body },
      data => dispatch(data, findBatch(data, id), body, this.clock()));
  }

  trace(lot) {
    return this.register.read(data => lotTrace(data, lot));
  }

  lookup(mode, term) {
    return this.register.read(data => lookup(data, mode, term));
  }

  lookupBaseline(mode, term, batchId) {
    return this.register.read(data => lookupBaseline(data, mode, term, batchId));
  }

  lookupSelection(mode, term, baseline) {
    return this.register.read(data => {
      const current = lookup(data, mode, term);
      return { baseline, current, drift: describeDrift(baseline, current) };
    });
  }
}
