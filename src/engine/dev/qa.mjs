// node qa.mjs <script.mjs> : shared browser harness
import { chromium } from 'playwright-core';
export async function open({ w = 1920, h = 1080, dpr = 1.25, hash = '', url = 'http://localhost:5181/src/engine/dev/index.html', reduced = false, touch = false } = {}) {
  const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dpr, reducedMotion: reduced ? 'reduce' : 'no-preference', hasTouch: touch });
  const page = await ctx.newPage();
  const logs = [];
  page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) logs.push(m.type() + ': ' + m.text().slice(0, 600)); });
  page.on('pageerror', (e) => logs.push('PAGEERROR ' + e.stack?.slice(0, 800)));
  await page.goto(url + hash);
  await page.evaluate(() => { window.__lp = []; const f = () => { const s = window.__sandbox?.getState().store; if (s) { const v = +s.loadProgress.toFixed(2); if (window.__lp.at(-1) !== v) window.__lp.push(v); } if (!s?.ready) requestAnimationFrame(f); }; f(); });
  const ready = await page.waitForFunction(() => window.__sandbox?.getState().ready, null, { timeout: 30000 }).then(() => true, () => false);
  const state = () => page.evaluate(() => window.__sandbox.getState());
  const shot = (n) => page.screenshot({ path: `e:/space sandbox/.qa/engine/${n}.png` });
  const cam = (...a) => page.evaluate((a) => window.__sandbox.setCamera(...a), a);
  const set = (p) => page.evaluate((p) => window.__sandbox.setStore(p), p);
  const wait = (ms) => page.waitForTimeout(ms);
  return { browser, page, logs, ready, state, shot, cam, set, wait };
}
