import { open } from './qa.mjs';
const q = await open(); const { page } = q; await q.wait(5000);
await page.evaluate(() => window.__sandbox.setAdaptive(false));
const med = (a) => a.sort((x, y) => x - y)[a.length >> 1];
const m = async (label) => {
  const g = await page.evaluate(() => window.__sandbox.measureGpu(50)); const s = await q.state();
  const ft = await page.evaluate(async () => { const f = []; let l = 0; for (let i = 0; i < 80; i++) { const t = await new Promise(requestAnimationFrame); if (l) f.push(t - l); l = t; } return f; });
  console.log(`${label}: gpu ${med(g).toFixed(1)} ms, cpu ${s.cpuMs.toFixed(1)}, rAF median ${med(ft).toFixed(1)}, size ${s.size}, calls ${s.drawCalls}`);
};
const extra = process.argv[2] === 'q' ? ['low', 'high'] : [];
await m('opening');
for (const u of extra) { await q.set({ quality: u }); await q.wait(700); await m('opening ' + u); } await q.set({ quality: 'medium' });
await page.evaluate(() => window.__sandbox.overview()); await q.wait(6000); await m('overview');
for (const [id, alt] of [['earth', 40000], ['earth', 1000], ['jupiter', 440000], ['saturn', 4e5], ['sun', 4.4e6], ['moon', 200]]) { await q.cam(id, alt); await q.wait(1800); await m(id + ' ' + alt); }
await q.browser.close();
