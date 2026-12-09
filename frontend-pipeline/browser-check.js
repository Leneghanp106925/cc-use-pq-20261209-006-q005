import assert from 'node:assert/strict';
import { mkdtemp, rm, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { openDesk } from '../launch.js';
import { browserProcess, instrument } from './measure.js';
import { bundle } from './bundle.js';
import { populated } from '../plant/demo-large.js';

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

async function lookupJourney(browser, mode, folder, dist) {
  const station = await openDesk({ port: 0, file: join(folder, 'lookup-' + mode + '.json'), dist,
    clock: () => '2026-12-09T05:00:00.000Z', initial: populated });
  const monitor = await instrument(browser);
  const { page, ready, measure } = monitor;
  const phases = {};
  try {
    await page.goto(station.origin + '/?mode=' + mode);
    await ready('queue');
    phases.queue = await measure();
    assert.equal(await page.locator('tbody tr').count(), 48);
    if (mode === 'default') {
      assert.ok(phases.queue.scriptBytes <= 14 * 1024,
        '冷缓存默认入口脚本传输不得超过 14 KiB，实际 ' + phases.queue.scriptBytes);
    }
    assert.equal(phases.queue.viewportOverflow, false);

    // 扫码查询：来料批号，首屏结果行最多 20。
    await page.getByRole('textbox', { name: '报告号或来料批号' }).fill('CT-20');
    await page.getByRole('button', { name: '查询出货与待核验' }).click();
    await ready('lookup');
    phases.lookup = await measure();
    assert.equal(phases.lookup.viewportOverflow, false);
    const resultRows = page.locator('.panel table tbody tr');
    assert.ok(await resultRows.count() <= 20, '首屏结果行最多 20 行');
    assert.ok(await resultRows.count() >= 2);
    await page.getByText('LAB-CT-20-metals').first().waitFor();
    const identity = await page.evaluate(() => {
      const text = document.querySelector('#desk').textContent;
      return {
        formal: text.includes('正式处置 v1'),
        archived: text.includes('仅新版前存档'),
        current: text.includes('当前版'),
        shipped: text.includes('合计已出库（件）'),
      };
    });
    assert.deepEqual(identity, { formal: true, archived: true, current: true, shipped: true });

    // 切换查询条件：旧响应不能覆盖新结果（令牌竞态）。
    await page.route('**/api/lookup**', async route => {
      const url = new URL(route.request().url());
      if (url.searchParams.get('q') === 'CT-20') {
        await new Promise(resolve => setTimeout(resolve, 600));
      }
      route.continue();
    });
    await page.getByRole('textbox', { name: '报告号或来料批号' }).fill('CT-20');
    await page.getByRole('button', { name: '重新查询' }).click();
    await page.getByRole('textbox', { name: '报告号或来料批号' }).fill('CT-24');
    await page.getByRole('button', { name: '重新查询' }).click();
    await page.getByRole('heading', { name: '扫码查询 · CT-24' }).waitFor();
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(await page.getByRole('heading', { name: '扫码查询 · CT-24' }).count(), 1);
    assert.equal(await page.getByRole('heading', { name: '扫码查询 · CT-20' }).count(), 0);
    await page.unroute('**/api/lookup**');

    // 报告号模式同样可查。
    await page.getByRole('combobox', { name: '查询条件' }).selectOption('document');
    await page.getByRole('textbox', { name: '报告号或来料批号' }).fill('LAB-CT-20-metals');
    await page.getByRole('button', { name: '重新查询' }).click();
    await ready('lookup');
    await page.getByRole('heading', { name: '扫码查询 · LAB-CT-20-metals' }).waitFor();
    assert.ok(await resultRows.count() >= 2);

    // 回到来料批号，选批次进入库存。
    await page.getByRole('combobox', { name: '查询条件' }).selectOption('lot');
    await page.getByRole('textbox', { name: '报告号或来料批号' }).fill('CT-20');
    await page.getByRole('button', { name: '重新查询' }).click();
    await ready('lookup');
    const pick = await page.evaluate(async () => {
      const rows = await (await fetch('/api/lookup?mode=lot&q=CT-20')).json();
      const target = rows.rows.find(item => item.available > 0);
      return { batch: target.batch, available: target.available, shipped: target.shipped };
    });
    assert.ok(pick.available > 0);
    await page.getByRole('link', { name: pick.batch, exact: true }).first().click();
    await ready('inspection');
    phases.afterNavigate = await measure();
    await page.getByRole('link', { name: '返回扫码查询（含版本核对）' }).waitFor();
    await page.getByRole('link', { name: '库存', exact: true }).click();
    await ready('stock');

    // 另一会话出货 5 件。
    const stock = await (await fetch(station.origin + '/api/batches/' + pick.batch + '/stock')).json();
    const shipment = await fetch(station.origin + '/api/batches/' + pick.batch + '/ship', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actor: 'lin', request: 'acceptance-drift',
        reference: 'OUT-ACCEPTANCE', destination: '模拟验收门店', quantity: 5,
        expectedRemaining: stock.remaining, decision: stock.decision,
        fingerprint: stock.fingerprint }),
    });
    assert.equal(shipment.status, 200);

    // 返回查询：仍能找到所选版本与批次，并显示事实变化。
    await page.getByRole('link', { name: '返回扫码查询（含版本核对）' }).click();
    await ready('lookup');
    await page.getByRole('heading', { name: '返回核对：选择依据已变化' }).waitFor();
    const driftText = await page.locator('.drift').textContent();
    assert.ok(driftText.includes('已出库件数变化'));
    assert.ok(driftText.includes(pick.batch));
    phases.return = await measure();
    const backUrl = new URL(page.url());
    assert.equal(backUrl.searchParams.get('q'), 'CT-20');
    assert.equal(backUrl.searchParams.get('batch'), pick.batch);

    // 实验室再更正报告：再次返回可见版次变化。
    const series = await (await fetch(station.origin + '/api/lookup?mode=lot&q=CT-20')).json();
    const softener = series.series.find(item => item.code === 'softener');
    const correction = await fetch(station.origin + '/api/reports', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actor: 'wei', request: 'acceptance-correction',
        target: 'material', lot: 'CT-20', code: 'softener', method: 'SIM-PL', unit: '%',
        value: 0.07, revision: softener.current + 1, document: softener.document,
        laboratory: '合成实验室', tested: '2026-12-09', note: '验收模拟更正' }),
    });
    assert.equal(correction.status, 200);
    await page.reload();
    await ready('lookup');
    const driftAgain = await page.locator('.drift').textContent();
    assert.ok(driftAgain.includes('报告最新版次变化'));
    assert.equal(monitor.errors.length, 0);
    return { mode, phases, pick };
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
  const lookupSplit = await lookupJourney(browser, 'default', temp, dist);
  const lookupFull = await lookupJourney(browser, 'full', temp, dist);
  assert.deepEqual(lookupSplit.pick, lookupFull.pick);
  for (const run of [lookupSplit, lookupFull]) {
    for (const phase of Object.values(run.phases)) {
      assert.equal(phase.viewportOverflow, false);
      assert.ok(phase.scriptBytes > 0);
    }
  }
  assert.ok(lookupSplit.phases.queue.scriptBytes <= 14 * 1024,
    '默认入口至首批查询结果脚本传输最多 14 KiB，实际 ' + lookupSplit.phases.queue.scriptBytes);
  assert.ok(lookupSplit.phases.lookup.scriptBytes > lookupSplit.phases.queue.scriptBytes,
    '查询视图按需加载额外脚本');
  assert.ok(lookupSplit.phases.queue.scriptBytes < lookupFull.phases.queue.scriptBytes * 0.6,
    '分包入口脚本须显著少于整包入口');
  console.log(JSON.stringify({ browser: browser.version(), viewport: 400,
    downloadBytesPerSec: 81920, split: split.phases, full: full.phases,
    lookupSplit: lookupSplit.phases, lookupFull: lookupFull.phases,
    lookupPick: lookupSplit.pick,
    reductions: 1 - split.phases.queue.scriptBytes / full.phases.queue.scriptBytes,
    outcome: { releasedOriginal: split.result.certificate.outcome,
      current: split.result.current, trace: split.result.trace, equivalent: true },
  }, null, 2));
} finally {
  if (browser) await browser.close();
  await rm(temp, { recursive: true, force: true });
}
