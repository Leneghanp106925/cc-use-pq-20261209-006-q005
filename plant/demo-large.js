import { checks, registerBatch, obligations } from '../quality/catalog.js';
import { normalizeReport, receiveReport } from '../quality/reports.js';
import { inspectEvidence, releaseStatus, registerDecision } from '../quality/review.js';
import { dispatch } from './warehouse.js';
import { empty } from './store.js';

const suppliers = ['云棉织造', '星河配件', '青穗纺织', '晨岚面料', '禾木辅料'];

function passingValue(code, revision) {
  const spec = checks[code];
  if (spec.lower !== undefined && spec.upper !== undefined) {
    return code === 'shrink' ? 0.8 + revision * 0.1 : spec.lower + 1;
  }
  if (spec.lower !== undefined) return spec.lower + 2;
  return Math.max(0, spec.upper - 2 - revision * 0.2);
}

function makeRequirementReport(requirement, revision, value) {
  const spec = checks[requirement.code];
  return {
    target: requirement.target, lot: requirement.lot, code: requirement.code,
    method: spec.method, unit: spec.unit, value, revision,
    document: 'LAB-' + requirement.lot + '-' + requirement.code,
    laboratory: '合成实验室', tested: '2026-12-0' + (1 + (revision % 8)),
    note: revision === 1 ? '模拟检验数据' : '模拟更正报告',
  };
}

function submit(data, requirement, revision, value) {
  return receiveReport(data, normalizeReport(data,
    makeRequirementReport(requirement, revision, value)));
}

// 48 个合法成衣批：物料批在相邻成衣批间共享，报告含多版、正式处置与出货。
export function populated() {
  const data = empty();
  const styles = ['romper', 'jacket'];
  const materialIndex = new Map();
  const lotSuppliers = new Map();
  const materialLot = (role, index) => {
    const key = role + ':' + (Math.floor(index / 4) % 9);
    if (!materialIndex.has(key)) {
      const prefix = { shell: 'CT', fastener: 'SN', lining: 'LI', zip: 'ZP' }[role];
      const number = 20 + materialIndex.size;
      const lot = prefix + '-' + String(number).padStart(2, '0');
      materialIndex.set(key, lot);
      lotSuppliers.set(lot, suppliers[number % suppliers.length]);
    }
    return materialIndex.get(key);
  };

  for (let index = 0; index < 48; index++) {
    const style = styles[index % 2];
    const id = 'G-' + String(301 + index);
    const parts = (style === 'romper'
      ? [['shell', 'shell'], ['fastener', 'fastener']]
      : [['shell', 'shell'], ['lining', 'lining'], ['zip', 'zip']])
      .map(([role]) => {
        const lot = materialLot(role, index);
        return { role, lot, supplier: lotSuppliers.get(lot) };
      });
    registerBatch(data, {
      id, style, manufactured: '2026-12-' + String(1 + (index % 8)).padStart(2, '0'),
      quantity: 50 + (index % 6) * 10, parts,
    });
  }

  const series = new Set();
  for (const batch of Object.values(data.batches)) {
    for (const requirement of obligations(batch)) {
      const key = [requirement.target, requirement.lot, requirement.code].join('/');
      if (series.has(key)) continue;
      series.add(key);
      submit(data, requirement, 1, passingValue(requirement.code, 1));
    }
  }

  const decide = (id, outcome, note, revision) => {
    const batch = data.batches[id];
    const inspection = inspectEvidence(data, batch);
    return registerDecision(data, batch, {
      actor: 'han', request: 'decision-' + id + '-r' + revision,
      expectedVersion: batch.decisions.length, fingerprint: inspection.fingerprint,
      outcome, note,
    }, '2026-12-09T03:0' + (revision % 10) + ':30.000Z');
  };
  const ship = (id, quantity, tag) => {
    const batch = data.batches[id];
    const inspection = inspectEvidence(data, batch);
    const release = releaseStatus(data, batch, inspection);
    dispatch(data, batch, {
      actor: 'lin', request: 'ship-' + id + '-' + tag,
      reference: 'OUT-' + id + '-' + tag, destination: '模拟门店 ' + (1 + (id.charCodeAt(4) % 5)),
      quantity, expectedRemaining: batch.quantity -
        batch.movements.reduce((sum, move) => sum + move.quantity, 0),
      decision: release.decision.version, fingerprint: inspection.fingerprint,
    }, '2026-12-09T04:00:00.000Z');
  };

  const ids = Object.keys(data.batches);
  // 场景 A：旧版报告曾用于正式放行（冻结在凭证中），新版仅当前可用、触发复核。
  const revisedTarget = data.batches[ids[0]].parts[0].lot;
  const revisedRequirement = obligations(data.batches[ids[0]])
    .find(item => item.lot === revisedTarget && item.code === 'metals');
  const revisedUsers = ids.filter(candidate =>
    data.batches[candidate].parts.some(part => part.lot === revisedTarget));
  for (const id of revisedUsers) decide(id, 'released', '旧版证据正式放行', 1);
  submit(data, revisedRequirement, 2, 11.5);

  // 场景 B：部分批次重新放行并已有出货；其余保留待重新核验或暂扣。
  submit(data, revisedRequirement, 3, passingValue('metals', 3));
  decide(ids[0], 'released', '更正后重新放行', 2);
  ship(ids[0], 20, 'a');
  ship(ids[0], 15, 'b');
  decide(revisedUsers[1], 'held', '等待实验室复核', 2);

  // 场景 C：其余批次覆盖已放行、暂扣、未处置三类仓储状态。
  for (let index = 2; index < ids.length; index++) {
    const id = ids[index];
    if (revisedUsers.includes(id)) continue;
    if (index % 5 === 0) decide(id, 'held', '主管暂扣演示', 1);
    else if (index % 2 === 0) {
      decide(id, 'released', '正式放行演示', 1);
      if (index % 4 === 0) ship(id, 10, 'a');
    }
  }

  // 场景 D：另一来料批拥有两版报告，两版均已被正式处置引用。
  const secondLot = data.batches[ids[6]].parts[0].lot;
  if (secondLot !== revisedTarget) {
    const need = obligations(data.batches[ids[6]])
      .find(item => item.lot === secondLot && item.code === 'softener');
    const secondUsers = ids.filter(candidate =>
      data.batches[candidate].parts.some(part => part.lot === secondLot));
    const fresh = secondUsers.find(id => data.batches[id].decisions.length === 0) ?? secondUsers[0];
    decide(fresh, 'released', '首版即放行', 1);
    submit(data, need, 2, 0.04);
    decide(fresh, 'released', '新版再次放行', 2);
  }
  return data;
}
