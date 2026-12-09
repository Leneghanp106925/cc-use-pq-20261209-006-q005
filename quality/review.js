import { createHash } from 'node:crypto';
import { obligations, getCheck, ensure, amount, text } from './catalog.js';
import { currentReport, locateReport, reportReference, resultOf } from './reports.js';

export function inspectEvidence(data, batch) {
  const requirements = obligations(batch);
  const items = requirements.map(need => {
    const report = currentReport(data, need);
    const result = report ? resultOf(report) : 'missing';
    return { ...need, title: getCheck(need.code).title,
      result, report: report ? structuredClone(report) : null };
  });
  const failed = items.filter(item => item.result === 'failed');
  const missing = items.filter(item => item.result === 'missing');
  const fingerprint = createHash('sha256').update(JSON.stringify(items.map(item => ({
    role: item.role, target: item.target, lot: item.lot, code: item.code,
    report: reportReference(item.report),
  })))).digest('hex');
  return {
    batch: batch.id, fingerprint, items,
    failed: failed.length, missing: missing.length,
    result: failed.length ? 'failed' : missing.length ? 'incomplete' : 'passed',
  };
}

export function lastDecision(batch) {
  return batch.decisions.at(-1) ?? null;
}

export function releaseStatus(data, batch, inspection = inspectEvidence(data, batch)) {
  const decision = lastDecision(batch);
  if (!decision) return { status: 'unreviewed', decision, eligible: false };
  if (decision.outcome === 'held') {
    return { status: 'held', decision, eligible: false };
  }
  if (decision.fingerprint !== inspection.fingerprint) {
    return { status: 'recheck', decision, eligible: false };
  }
  return { status: 'released', decision, eligible: inspection.result === 'passed' };
}

export function registerDecision(data, batch, fields, time) {
  const expectedVersion = amount(fields.expectedVersion, '当前处置单编号', 0, 10000);
  const latest = lastDecision(batch);
  ensure((latest?.version ?? 0) === expectedVersion, 'decision-changed', '处置单已有新版', 409);
  const inspection = inspectEvidence(data, batch);
  ensure(fields.fingerprint === inspection.fingerprint, 'evidence-changed',
    '检测报告已变动，请重新查看', 409, { fingerprint: inspection.fingerprint });
  ensure(['released', 'held'].includes(fields.outcome), 'outcome', '处置类别不合法');
  const note = text(fields.note, '处置说明', 240);
  if (fields.outcome === 'released') {
    ensure(inspection.result === 'passed', 'not-passed', '仍有未完成或不合格项目，不能签发放行',
      409, { failed: inspection.failed, missing: inspection.missing });
  }
  ensure(!latest || latest.fingerprint !== inspection.fingerprint || latest.outcome !== fields.outcome,
    'same-decision', '该批相同依据已有正式处置', 409);
  const decision = {
    version: expectedVersion + 1, outcome: fields.outcome, actor: fields.actor,
    timestamp: time, note, fingerprint: inspection.fingerprint,
    style: batch.style, quantity: batch.quantity, parts: structuredClone(batch.parts),
    requirements: inspection.items.map(({ role, target, lot, code, result, report }) => ({
      role, target, lot, code, result, reference: reportReference(report),
    })),
  };
  batch.decisions.push(decision);
  return decision;
}

export function certificate(data, batch, version) {
  const decision = batch.decisions.find(item => item.version === version);
  ensure(decision, 'certificate', '处置凭证不存在', 404);
  const evidence = decision.requirements.map(item => ({
    ...item, report: item.reference ? locateReport(data, item.reference) : null,
  }));
  return { batch: batch.id, manufactured: batch.manufactured, ...decision, evidence };
}

export function compareDecision(data, batch, before, after) {
  const left = certificate(data, batch, before);
  const right = certificate(data, batch, after);
  const key = item => [item.role, item.target, item.lot, item.code].join('/');
  const changes = [];
  for (const current of right.evidence) {
    const old = left.evidence.find(item => key(item) === key(current));
    if (JSON.stringify(old.reference) !== JSON.stringify(current.reference) || old.result !== current.result) {
      changes.push({
        role: current.role, lot: current.lot, code: current.code,
        earlier: old.report?.revision ?? null, later: current.report?.revision ?? null,
        priorResult: old.result, nextResult: current.result,
        earlierValue: old.report?.value ?? null, laterValue: current.report?.value ?? null,
      });
    }
  }
  return { batch: batch.id, before, after, previous: left.outcome, current: right.outcome, changes };
}
