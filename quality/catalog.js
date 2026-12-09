// Training rubric. No item or limit here is claimed to be a national standard.
export const checks = Object.freeze({
  metals: { title: '重金属示例', scope: 'material', method: 'SIM-MET', unit: 'mg/kg', upper: 10, digits: 2 },
  softener: { title: '增塑剂示例', scope: 'material', method: 'SIM-PL', unit: '%', upper: 0.1, digits: 3 },
  pull: { title: '附件拉力示例', scope: 'garment', method: 'SIM-PULL', unit: 'N', lower: 45, digits: 1 },
  shrink: { title: '洗后尺寸变化示例', scope: 'garment', method: 'SIM-WASH', unit: '%', lower: -3, upper: 3, digits: 1 },
  appearance: { title: '洗后外观示例', scope: 'garment', method: 'SIM-LOOK', unit: 'grade', lower: 3, upper: 5, digits: 0 },
});

export const styles = {
  romper: {
    title: '云棉连体衣', months: 12,
    components: [
      { role: 'shell', title: '衣身', checks: ['metals', 'softener'] },
      { role: 'fastener', title: '按扣', checks: ['metals'] },
    ],
    checks: ['pull', 'shrink', 'appearance'],
  },
  jacket: {
    title: '青芽外套', months: 30,
    components: [
      { role: 'shell', title: '面料', checks: ['metals', 'softener'] },
      { role: 'lining', title: '衬里', checks: ['metals', 'softener'] },
      { role: 'zip', title: '拉链', checks: ['metals', 'softener'] },
    ],
    checks: ['pull', 'shrink', 'appearance'],
  },
};

export const stations = {
  wei: { title: '魏工 · 检验员', duty: 'lab' },
  han: { title: '韩工 · 放行主管', duty: 'release' },
  lin: { title: '林工 · 仓储', duty: 'warehouse' },
};

export class DeskError extends Error {
  constructor(status, code, message, detail = undefined) {
    super(message);
    this.status = status;
    this.code = code;
    this.detail = detail;
  }
}

export function ensure(condition, code, message, status = 400, detail) {
  if (!condition) throw new DeskError(status, code, message, detail);
}

export function identifier(value, name) {
  ensure(typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,63}$/.test(value)
    && !Object.hasOwn(Object.prototype, value),
    'identifier', name + '编号不合法');
  return value;
}

export function text(value, name, maximum = 160) {
  ensure(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= maximum,
    'text', name + '须提供有效说明');
  return value.trim();
}

export function amount(value, name, min = 1, max = 100000) {
  ensure(typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max,
    'amount', name + '超出可用范围');
  return value;
}

export function role(actor, duty) {
  ensure(Object.hasOwn(stations, actor) && stations[actor].duty === duty,
    'role', '该岗位不能办理本项业务', 403);
}

export function getStyle(id) {
  ensure(Object.hasOwn(styles, id), 'style', '款式不存在', 404);
  return styles[id];
}

export function getCheck(code) {
  ensure(Object.hasOwn(checks, code), 'check', '检验项目不存在', 404);
  return checks[code];
}

export function date(value) {
  ensure(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value),
    'date', '日期须为 YYYY-MM-DD');
  const stamp = new Date(value + 'T00:00:00Z');
  ensure(!isNaN(+stamp) && stamp.toISOString().slice(0, 10) === value,
    'date', '日期不存在');
  return value;
}

export function registerBatch(data, fields) {
  const id = identifier(fields.id, '成衣批');
  ensure(!data.batches[id], 'batch-exists', '成衣批已登记', 409);
  const style = getStyle(fields.style);
  ensure(Array.isArray(fields.parts) && fields.parts.length === style.components.length,
    'parts', '物料清单不完整');
  const seen = new Set();
  const parts = fields.parts.map(part => {
    ensure(part && typeof part === 'object', 'part', '物料资料无效');
    const required = style.components.find(item => item.role === part.role);
    ensure(required && !seen.has(part.role), 'part-role', '部件类别重复或未知');
    seen.add(part.role);
    const lot = identifier(part.lot, '物料');
    return { role: part.role, lot, supplier: text(part.supplier, '供货方', 72) };
  });
  for (const part of parts) {
    for (const batch of Object.values(data.batches)) {
      for (const existing of batch.parts) {
        if (existing.lot === part.lot) {
          ensure(existing.supplier === part.supplier, 'supplier', '同一物料批号的供货方不一致', 409);
        }
      }
    }
  }
  const batch = { id, style: fields.style, manufactured: date(fields.manufactured),
    quantity: amount(fields.quantity, '成衣数量'), parts, decisions: [], movements: [] };
  data.batches[id] = batch;
  return batch;
}

export function findBatch(data, id) {
  identifier(id, '成衣批');
  ensure(Object.hasOwn(data.batches, id), 'batch', '成衣批不存在', 404);
  return data.batches[id];
}

export function obligations(batch) {
  const style = getStyle(batch.style);
  const requirements = [];
  for (const part of batch.parts) {
    const specification = style.components.find(item => item.role === part.role);
    for (const code of specification.checks) {
      requirements.push({ target: 'material', lot: part.lot, role: part.role, code });
    }
  }
  for (const code of style.checks) {
    requirements.push({ target: 'garment', lot: batch.id, role: 'finished', code });
  }
  return requirements;
}
