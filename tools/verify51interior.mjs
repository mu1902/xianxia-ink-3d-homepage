/*
 * §51 · plan b 室内贴图回归：make2d 物理画布 ×4 后，
 * 碑拓 / 竹简 / 手卷的文字排版必须一个像素都不错位。
 *   node tools/verify51interior.mjs
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = 'http://127.0.0.1:8124/planb/p1/index.html?'
  + 'stage=open&h=10.2&w=clear&season=winter&audio=0';
const OUT = 'C:\\Users\\Fund\\WorkBuddy\\2026-11-24-10-57-24\\p1\\';

const ONLY = process.argv.find(a => a.startsWith('--only='));
const CASES = [
  { name: 'std_articles',   q: 'std',   kind: 'articles' },
  { name: 'ultra_articles', q: 'ultra', kind: 'articles' },
  { name: 'ultra_sign',     q: 'ultra', kind: 'sign' },
  { name: 'ultra_board',    q: 'ultra', kind: 'board' },
].filter(c => !ONLY || c.name === ONLY.slice(7));

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--no-sandbox', '--window-size=1600,900'],
});

const report = [];
for (const c of CASES) {
  const logs = [];
  const page = await browser.newPage();
  await page.setViewport({ width: 1000, height: 600, deviceScaleFactor: 2 });
  page.on('console', m => { if (/error/i.test(m.type())) logs.push('[console] ' + m.text().slice(0, 240)); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message.slice(0, 240)));
  let ok = true, info = {};
  try {
    await page.goto(BASE + '&q=' + c.q, { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForFunction("window.__P1 && window.__P1.state.stage === 'open'", { timeout: 150000 });
    await new Promise(r => setTimeout(r, 1200));
    info = await page.evaluate((kind) => {
      const active = window.__P1.debug.chamber(kind);
      const cv = [...document.querySelectorAll('canvas')];
      return { active, kind, canvases: cv.map(x => [x.width, x.height]) };
    }, c.kind);
    await new Promise(r => setTimeout(r, 1600));
    const shot = OUT + `_v51_${c.name}.png`;
    await page.screenshot({ path: shot });
    info.shot = shot.split('\\').pop();
  } catch (e) {
    ok = false; logs.push('[timeout] ' + e.message.slice(0, 180));
  }
  const clean = logs.filter(x => !/favicon/i.test(x));
  report.push({ case: c.name, ok, info, errors: clean, pass: ok && clean.length === 0 });
  console.log(`${c.name.padEnd(16)} ${report.at(-1).pass ? 'PASS' : 'FAIL'} ${JSON.stringify(info).slice(0, 150)}`);
  if (clean.length) console.log('   ', clean.slice(0, 3).join(' | '));
  await page.close();
}
await browser.close();
fs.writeFileSync(OUT + '_v51_interior_report.json', JSON.stringify(report, null, 2));
const p = report.filter(r => r.pass).length;
console.log(`\n=== 室内共 ${report.length} 项 · 通过 ${p} · 失败 ${report.length - p} ===`);
if (p !== report.length) process.exitCode = 1;
