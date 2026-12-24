// node src/visuals/dev/shoot.mjs name "body=earth&phase=60" [name query ...]
import { chromium } from 'playwright-core';
const jobs = process.argv.slice(2);
const size = (process.env.SIZE ?? '1280x720').split('x').map(Number);
const browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--use-angle=d3d11', '--enable-gpu'] });
let next = 0;
const worker = async () => {
  const page = await browser.newPage({ viewport: { width: size[0], height: size[1] }, deviceScaleFactor: 1 });
  let name = '';
  const seen = new Set();
  page.on('console', (m) => { if (m.type() !== 'debug' && !/vite/.test(m.text())) { const k = name + m.text().slice(0, 900); if (!seen.has(k)) { seen.add(k); console.log(`[${name}] ${m.type()}: ${m.text().slice(0, 900)}`); } } });
  page.on('pageerror', (e) => console.log(`[${name}] pageerror ${e.message}`));
  while (next < jobs.length) {
    const i = next; next += 2;
    name = jobs[i];
    const t = Date.now();
    await page.goto(`http://localhost:5182/src/visuals/dev/index.html?ui=0&still=1&${jobs[i + 1]}`);
    await page.waitForFunction('window.READY', null, { timeout: 45000 }).catch(() => console.log(`[${name}] not ready`));
    const b = await page.evaluate('window.BENCH');
    if (b) console.log(name, JSON.stringify(b));
    await page.screenshot({ path: `.qa/visuals/${name}.png` });
    console.log(name, Date.now() - t, 'ms');
  }
  await page.close();
};
await Promise.all(Array.from({ length: Number(process.env.JOBS ?? 2) }, worker));
await browser.close();
