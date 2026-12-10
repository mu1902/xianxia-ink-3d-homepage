/*
 * §51 · 并行 plan b 验证：画质增强不改功能、两档可切、无运行时错误。
 *   node tools/verify51.mjs            本地 8124 /planb/
 *   node tools/verify51.mjs --online   线上 /planb/
 *
 * 只读：不写数据库、不发真实密码校验、不改场景状态。
 * 用 deviceScaleFactor=1 跑功能（swiftshader 下高 DPI 太慢），
 * 另用 deviceScaleFactor=2 拍一组画质对比图。
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const ONLINE = process.argv.includes('--online');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = ONLINE
  ? 'https://overseas-otter-d1gbix3wgff6ec230-1253520898.tcloudbaseapp.com/planb/'
  : 'http://127.0.0.1:8124/planb/';
const OUT = 'C:\\Users\\Fund\\WorkBuddy\\2026-11-24-10-57-24\\p1\\';
const TAG = ONLINE ? 'online' : 'local';
const Q = 'stage=open&h=10.2&w=clear&season=winter&audio=0';

const QUICK = process.argv.includes('--quick');
const CASES = [
  { name: 'p1_std',   url: BASE + 'p1/index.html?' + Q + '&q=std',   dpr: 1, w: 900,  h: 520, stage: 'P1' },
  { name: 'p1_high',   url: BASE + 'p1/index.html?' + Q + '&q=high',   dpr: 1, w: 900,  h: 520, stage: 'P1' },
  { name: 'p1_ultra', url: BASE + 'p1/index.html?' + Q + '&q=ultra', dpr: 1, w: 900,  h: 520, stage: 'P1' },
  { name: 'p0_ultra', url: BASE + 'p0/index.html?' + Q + '&q=ultra', dpr: 1, w: 900,  h: 520, stage: 'P0' },
  { name: 'p1_hidpi', url: BASE + 'p1/index.html?' + Q + '&q=ultra', dpr: 2, w: 1280, h: 720, stage: 'P1' },
  { name: 'p0_hidpi', url: BASE + 'p0/index.html?' + Q + '&q=ultra', dpr: 2, w: 1280, h: 720, stage: 'P0' },
].filter(c => !QUICK || !c.name.includes('hidpi'));

const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--no-sandbox', '--window-size=1600,900'],
});

const report = [];
for (const c of CASES) {
  const logs = [];
  const page = await browser.newPage();
  await page.setViewport({ width: c.w, height: c.h, deviceScaleFactor: c.dpr });
  page.on('console', m => { if (/error/i.test(m.type())) logs.push('[console] ' + m.text().slice(0, 300)); });
  page.on('pageerror', e => logs.push('[pageerror] ' + e.message.slice(0, 300)));
  page.on('requestfailed', r => logs.push('[reqfail] ' + r.url().slice(0, 140)));

  let ok = true, info = {};
  try {
    await page.goto(c.url, { waitUntil: 'domcontentloaded', timeout: 60000 });
    const handle = c.stage === 'P1' ? 'window.__P1' : 'window.__P0';
    const ready = c.stage === 'P1'
      ? `${handle} && ${handle}.state && ${handle}.state.stage === 'open'`
      : `${handle} && document.querySelector('#loading')?.classList.contains('done')`;
    await page.waitForFunction(ready, { timeout: 150000 });
    await new Promise(r => setTimeout(r, 1800));
    info = await page.evaluate((stage) => {
      const cv = document.querySelector('canvas');
      const W = cv ? cv.width : 0, H = cv ? cv.height : 0;
      const obj = stage === 'P1' ? window.__P1 : window.__P0;
      return {
        canvas: [W, H],
        pixelRatio: +(W / window.innerWidth).toFixed(2),
        stage: stage === 'P1' ? obj.state.stage : 'loading.done',
        tris: stage === 'P1'
          ? (obj.vista?.triangles || 0) + (obj.grove?.triangles || 0)
          : (obj.vista?.triangles || 0),
        fps: (document.querySelector('#stat')?.textContent || '').trim(),
        loading: (document.querySelector('#loading')?.className || ''),
      };
    }, c.stage);
    const shot = OUT + `_v51_${TAG}_${c.name}.png`;
    await page.screenshot({ path: shot });
    info.shot = shot.split('\\').pop();
  } catch (e) {
    ok = false;
    logs.push('[timeout] ' + e.message.slice(0, 200));
  }
  const clean = logs.filter(x => !/favicon/i.test(x));
  report.push({ case: c.name, ok, info, errors: clean, pass: ok && clean.length === 0 });
  console.log(`${c.name.padEnd(10)} ${report.at(-1).pass ? 'PASS' : 'FAIL'}  ${JSON.stringify(info)}`);
  if (clean.length) console.log('   ', clean.slice(0, 4).join(' | '));
  await page.close();
}

await browser.close();
fs.writeFileSync(OUT + `_v51_${TAG}_report.json`, JSON.stringify(report, null, 2));
const p = report.filter(r => r.pass).length;
console.log(`\n=== ${TAG} 共 ${report.length} 项 · 通过 ${p} · 失败 ${report.length - p} ===`);
if (p !== report.length) process.exitCode = 1;
