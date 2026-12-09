import { ensure, identifier, getStyle } from '../quality/catalog.js';
import { reportKey, resultOf } from '../quality/reports.js';
import { inspectEvidence, releaseStatus } from '../quality/review.js';
import { inventorySnapshot, stock } from './warehouse.js';

export const LOOKUP_ROW_LIMIT = 20;

function revisionUse(data, key) {
  const rows = data.reports[key] ?? [];
  const used = new Map();
  for (const batch of Object.values(data.batches)) {
    for (const decision of batch.decisions) {
      for (const requirement of decision.requirements) {
        const reference = requirement.reference;
        if (reference && reportKey(reference.target, reference.lot, reference.code) === key) {
          const earlier = used.get(reference.revision);
          used.set(reference.revision, {
            decision: Math.min(earlier?.decision ?? Infinity, decision.version),
            outcome: earlier?.outcome === 'released' || decision.outcome === 'released'
              ? 'released' : decision.outcome,
          });
        }
      }
    }
  }
  const activeRevision = rows.at(-1)?.revision ?? null;
  return rows.map(row => {
    const formal = used.get(row.revision);
    return {
      target: row.target, lot: row.lot, code: row.code,
      document: row.document, revision: row.revision, value: row.value,
      unit: row.unit, method: row.method, laboratory: row.laboratory,
      tested: row.tested, note: row.note, result: resultOf(row),
      active: row.revision === activeRevision,
      activeRevision,
      formal: Boolean(formal),
      formalOutcome: formal?.outcome ?? null,
      firstDecision: formal?.decision ?? null,
    };
  }).reverse();
}

function batchRow(data, batch, seriesKeys) {
  const inspection = inspectEvidence(data, batch);
  const release = releaseStatus(data, batch, inspection);
  const quantities = stock(batch);
  const references = [];
  for (const decision of batch.decisions) {
    for (const requirement of decision.requirements) {
      const reference = requirement.reference;
      if (reference && seriesKeys.has(reportKey(reference.target, reference.lot, reference.code))) {
        references.push({
          decision: decision.version, outcome: decision.outcome,
          code: reference.code, lot: reference.lot,
          document: reference.document, revision: reference.revision,
        });
      }
    }
  }
  const inventory = inventorySnapshot(data, batch);
  return {
    batch: batch.id, style: getStyle(batch.style).title,
    manufactured: batch.manufactured,
    release: release.status, decision: release.decision?.version ?? 0,
    initial: quantities.initial, shipped: quantities.shipped,
    remaining: quantities.remaining, available: inventory.available,
    fingerprint: inspection.fingerprint,
    references: references.sort((a, b) =>
      a.decision - b.decision || a.code.localeCompare(b.code)),
  };
}

function summarize(rows) {
  const totals = { initial: 0, shipped: 0, remaining: 0, available: 0 };
  for (const row of rows) {
    totals.initial += row.initial;
    totals.shipped += row.shipped;
    totals.remaining += row.remaining;
    totals.available += row.available;
  }
  return totals;
}

function buildAnswer(data, mode, term, seriesKeys, reports) {
  const affected = new Set();
  for (const key of seriesKeys) {
    const [target, lot] = key.split('/');
    for (const batch of Object.values(data.batches)) {
      const linked = target === 'garment'
        ? batch.id === lot
        : mode === 'lot'
          ? batch.parts.some(part => part.lot === lot)
          : batch.parts.some(part => part.lot === lot) ||
            batch.decisions.some(decision => decision.requirements
              .some(requirement => requirement.reference &&
                reportKey(requirement.reference.target, requirement.reference.lot,
                  requirement.reference.code) === key));
      if (linked) affected.add(batch.id);
    }
  }
  const rows = [...affected].sort().map(id => batchRow(data, data.batches[id], seriesKeys));
  const visible = rows.slice(0, LOOKUP_ROW_LIMIT);
  const revisions = reports.flatMap(series => series.history.map(row => row.revision));
  return {
    mode, term, revision: data.revision,
    series: reports,
    rowCount: rows.length,
    shown: visible.length,
    truncated: rows.length > visible.length,
    rows: visible,
    totals: summarize(rows),
    currentRevision: revisions.length ? Math.max(...revisions) : null,
  };
}

export function lookupReport(data, term) {
  const document = identifier(term, '报告号');
  const matching = Object.entries(data.reports)
    .filter(([, rows]) => rows.some(row => row.document === document));
  ensure(matching.length, 'lookup', '没有登记该报告号', 404);
  const seriesKeys = new Set();
  const reports = [];
  for (const [key, rows] of matching) {
    seriesKeys.add(key);
    const [target, lot, code] = key.split('/');
    reports.push({ target, lot, code, document,
      current: rows.at(-1).revision, history: revisionUse(data, key) });
  }
  reports.sort((a, b) => a.lot.localeCompare(b.lot) || a.code.localeCompare(b.code));
  return buildAnswer(data, 'document', document, seriesKeys, reports);
}

export function lookupLot(data, term) {
  const lot = identifier(term, '物料批号');
  const keys = Object.keys(data.reports).filter(key => key.startsWith('material/' + lot + '/'));
  ensure(keys.length, 'lookup', '没有该来料批号的检验报告', 404);
  const seriesKeys = new Set(keys);
  const reports = keys.sort().map(key => {
    const [, , code] = key.split('/');
    const rows = data.reports[key];
    return { target: 'material', lot, code, document: rows.at(-1).document,
      current: rows.at(-1).revision, history: revisionUse(data, key) };
  });
  return buildAnswer(data, 'lot', lot, seriesKeys, reports);
}

export function lookup(data, mode, term) {
  ensure(['document', 'lot'].includes(mode), 'lookup-mode', '查询方式无效');
  ensure(typeof term === 'string' && term.trim().length > 0, 'lookup-term', '请输入查询编号');
  return mode === 'document' ? lookupReport(data, term) : lookupLot(data, term);
}

export function lookupBaseline(data, mode, term, batchId) {
  const answer = lookup(data, mode, term);
  const row = answer.rows.find(item => item.batch === batchId);
  ensure(row, 'lookup-selection', '所选批次不在本次查询范围内', 404);
  const selected = answer.series.map(series => ({
    code: series.code, lot: series.lot, document: series.document,
    current: series.current,
    history: series.history.map(item => ({ revision: item.revision, formal: item.formal,
      formalOutcome: item.formalOutcome, firstDecision: item.firstDecision,
      active: item.active, result: item.result })),
  }));
  return {
    mode, term, revision: answer.revision,
    batch: { id: row.batch, release: row.release, decision: row.decision,
      shipped: row.shipped, remaining: row.remaining, available: row.available,
      fingerprint: row.fingerprint },
    series: selected,
  };
}

export function describeDrift(before, after) {
  const changes = [];
  const batchAfter = after.rows.find(item => item.batch === before.batch.id);
  if (!batchAfter) {
    changes.push({ kind: 'batch-gone', message: '批次 ' + before.batch.id + ' 已不在查询范围' });
    return changes;
  }
  for (const name of ['shipped', 'remaining', 'available']) {
    if (before.batch[name] !== batchAfter[name]) {
      changes.push({ kind: name, batch: before.batch.id,
        from: before.batch[name], to: batchAfter[name] });
    }
  }
  if (before.batch.release !== batchAfter.release) {
    changes.push({ kind: 'release', batch: before.batch.id,
      from: before.batch.release, to: batchAfter.release });
  }
  if (before.batch.decision !== batchAfter.decision) {
    changes.push({ kind: 'decision', batch: before.batch.id,
      from: before.batch.decision, to: batchAfter.decision });
  }
  if (before.batch.fingerprint !== batchAfter.fingerprint) {
    changes.push({ kind: 'fingerprint', batch: before.batch.id,
      from: before.batch.fingerprint.slice(0, 10), to: batchAfter.fingerprint.slice(0, 10) });
  }
  for (const previous of before.series) {
    const current = after.series.find(series => series.code === previous.code
      && series.lot === previous.lot);
    if (!current) {
      changes.push({ kind: 'series-gone', lot: previous.lot, code: previous.code });
      continue;
    }
    if (previous.current !== current.current) {
      changes.push({ kind: 'report-revision', lot: previous.lot, code: previous.code,
        document: current.document, from: previous.current, to: current.current });
    }
    const oldFormal = new Map(previous.history.map(item => [item.revision, item.formal]));
    for (const item of current.history) {
      if (oldFormal.get(item.revision) === false && item.formal) {
        changes.push({ kind: 'formal-added', lot: previous.lot, code: previous.code,
          revision: item.revision, decision: item.firstDecision });
      }
    }
  }
  return changes;
}
