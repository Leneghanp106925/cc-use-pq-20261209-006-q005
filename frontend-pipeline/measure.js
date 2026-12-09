import { chromium } from 'playwright-core';

export async function browserProcess() {
  const executablePath = process.env.CHROMIUM_EXECUTABLE || '/ms-playwright/chromium-1194/chrome-linux/chrome';
  return chromium.launch({ executablePath, headless: true, args: ['--no-sandbox'] });
}

export async function instrument(browser) {
  const context = await browser.newContext({ viewport: { width: 400, height: 820 },
    isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Network.enable');
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.emulateNetworkConditions', {
    offline: false, latency: 75, downloadThroughput: 80 * 1024, uploadThroughput: 30 * 1024,
  });
  await page.addInitScript(() => {
    window.qualityMetrics = { shifts: 0, longest: 0 };
    for (const [type, handle] of [
      ['layout-shift', entry => {
        if (!entry.hadRecentInput) window.qualityMetrics.shifts += entry.value;
      }],
      ['longtask', entry => {
        window.qualityMetrics.longest = Math.max(window.qualityMetrics.longest, entry.duration);
      }],
    ]) {
      if (PerformanceObserver.supportedEntryTypes.includes(type)) {
        new PerformanceObserver(list => list.getEntries().forEach(handle)).observe({ type, buffered: true });
      }
    }
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  async function ready(name) {
    await page.locator('#desk[data-ready="' + name + '"]:not([aria-busy])').waitFor();
    await page.evaluate(() => new Promise(requestAnimationFrame));
    if (errors.length) throw new Error(errors.join(' / '));
  }
  async function measure() {
    return page.evaluate(() => {
      const scripts = performance.getEntriesByType('resource').filter(entry =>
        new URL(entry.name).pathname.endsWith('.js')).map(entry => ({
        url: new URL(entry.name).pathname,
        bytes: entry.transferSize,
        body: entry.encodedBodySize,
        duration: Math.round(entry.duration),
      }));
      return {
        scriptBytes: scripts.reduce((sum, row) => sum + row.bytes, 0),
        scripts, layout: window.qualityMetrics.shifts,
        longest: window.qualityMetrics.longest,
        viewportOverflow: document.documentElement.scrollWidth > innerWidth,
        now: Math.round(performance.now()),
      };
    });
  }
  return { context, page, cdp, ready, measure, errors };
}
