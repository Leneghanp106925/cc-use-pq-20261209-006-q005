import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDesk } from '../launch.js';
import { browserProcess, instrument } from './measure.js';
import { bundle } from './bundle.js';

async function journey(browser, mode, folder, dist) {
  const station = await openDesk({ port: 0, file: join(folder, mode + '.json'), dist,
    clock: () => '2026-12-09T02:00:00.000Z' });
  const monitor = await instrument(browser);
  const { page, ready, measure } = monitor;
  const phases = {};
  try {
    await page.goto(station.origin + '/?mode=' + mode);
    await ready('queue');
    assert.equal(await page.locator('tbody tr').count(), 3);
    phases.queue = await measure();
    assert.equal(phases.queue.viewportOverflow, false);
    await page.getByRole('link', { name: 'G-101', exact: true }).click();
    await ready('inspection');
    phases.inspection = await measure();
    assert.equal(await page.locator('.summary .passed').count(), 1);
    await page.getByRole('textbox', { name: '处置说明' }).fill('初检合格');
    await page.getByRole('button', { name: '签发处置单' }).click();
    await page.getByText('v1', { exact: true }).waitFor();
    await ready('inspection');
    await page.getByRole('link', { name: '库存', exact: true }).click();
    await ready('stock');
    await page.getByRole('textbox', { name: '交接单' }).fill('SH-01');
    await page.getByRole('textbox', { name: '交接方' }).fill('模拟验收门店');
    await page.getByRole('spinbutton', { name: '出库数量' }).fill('20');
    await page.getByRole('button', { name: '确认出库' }).click();
    await page.getByText('SH-01', { exact: true }).waitFor();
    await ready('stock');
    phases.stock = await measure();
    await page.getByRole('link', { name: '返回检验' }).click();
    await ready('inspection');
    const materialRow = page.locator('tbody tr').filter({ hasText: 'CT-21' }).filter({ hasText: '重金属' });
    await materialRow.getByRole('link', { name: '收录更正' }).click();
    await ready('report');
    await page.getByRole('spinbutton', { name: '实测值' }).fill('11');
    await page.getByRole('textbox', { name: '检验说明' }).fill('模拟更正超演示限值');
    await page.getByRole('button', { name: '收录报告' }).click();
    await page.getByText(/已收录 · 涉及/).waitFor();
    await page.getByRole('link', { name: '返回检验' }).click();
    await ready('inspection');
    assert.equal(await page.locator('.summary .recheck').count(), 1);
    assert.equal(await page.locator('.summary .failed').count(), 1);
    await page.getByRole('textbox', { name: '处置说明' }).fill('更正后暂扣');
    await page.getByRole('button', { name: '签发处置单' }).click();
    await page.getByText('v2', { exact: true }).waitFor();
    await ready('inspection');
    await page.getByRole('button', { name: '对照最新两版' }).click();
    await page.getByRole('heading', { name: '处置 v1 → v2' }).waitFor();
    phases.history = await measure();
    await page.getByRole('link', { name: '返回总览' }).click();
    await ready('queue');
    await page.getByRole('textbox', { name: '物料批号' }).fill('CT-21');
    await page.getByRole('button', { name: '追查' }).click();
    await ready('trace');
    await page.getByText('SH-01', { exact: true }).waitFor();
    phases.trace = await measure();
    const result = await page.evaluate(async () => {
      const read = async path => (await fetch(path)).json();
      const [first, current, trace, dashboard] = await Promise.all([
        read('/api/batches/G-101/certificate?version=1'),
        read('/api/batches/G-101'), read('/api/trace/CT-21'), read('/api/dashboard'),
      ]);
      return {
        certificate: first, current: current.release.status, available: current.inventory.available,
        trace: trace.totals, dashboard,
      };
    });
    assert.equal(result.certificate.outcome, 'released');
    assert.equal(result.current, 'held');
    assert.equal(result.available, 0);
    assert.equal(result.trace.shipped, 20);
    assert.equal(result.trace.remaining, 180);
    assert.equal(result.trace.available, 0);
    assert.equal(monitor.errors.length, 0);
    return { mode, phases, result };
  } finally {
    await monitor.context.close();
    await new Promise(resolve => station.service.close(resolve));
  }
}

const temp = await mkdtemp(join(tmpdir(), 'quality-chromium-'));
let browser;
try {
  const dist = join(temp, 'dist');
  const manifest = await bundle(dist);
  browser = await browserProcess();
  const split = await journey(browser, 'default', temp, dist);
  const full = await journey(browser, 'full', temp, dist);
  assert.deepEqual(split.result, full.result);
  assert.ok(split.phases.queue.scriptBytes < full.phases.queue.scriptBytes * 0.6,
    '首屏脚本须显著少于完整构建');
  assert.ok(split.phases.history.scriptBytes > split.phases.queue.scriptBytes,
    '实际查证时加载更多脚本');
  for (const run of [split, full]) {
    for (const phase of Object.values(run.phases)) {
      assert.equal(phase.viewportOverflow, false);
      assert.ok(phase.scriptBytes > 0);
    }
  }
  console.log(JSON.stringify({ browser: browser.version(), viewport: 400,
    downloadBytesPerSec: 81920, split: split.phases, full: full.phases,
    reductions: 1 - split.phases.queue.scriptBytes / full.phases.queue.scriptBytes,
    outcome: { releasedOriginal: split.result.certificate.outcome,
      current: split.result.current, trace: split.result.trace, equivalent: true },
  }, null, 2));
} finally {
  if (browser) await browser.close();
  await rm(temp, { recursive: true, force: true });
}
