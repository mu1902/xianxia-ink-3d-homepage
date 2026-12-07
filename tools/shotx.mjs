import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.argv[2];
const OUT = process.argv[3];
const WAIT = parseInt(process.argv[4] || '6000', 10);
const EVAL = process.argv[5] || '';
const POST = parseInt(process.argv[6] || '900', 10);   // EVAL 之后等待（全流程要跑十几秒）
const EVAL2 = process.argv[7] || '';                   // 等待后再次读取（验证最终状态）

const logs = [];
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
         '--hide-scrollbars', '--no-sandbox', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error' || m.type() === 'warn') logs.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', e => logs.push(`[pageerror] ${e.message} ${e.stack || ''}`));

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
await new Promise(r => setTimeout(r, WAIT));

if (EVAL) {
  try {
    const r = await page.evaluate(src => new Function(`return (${src})`)(), EVAL);
    console.log('EVAL', JSON.stringify(r, null, 2));
  } catch (e) {
    console.log('EVAL_ERROR', e.message);
  }
  await new Promise(r => setTimeout(r, POST));

  if (EVAL2) {
    try {
      const r2 = await page.evaluate(src => new Function(`return (${src})`)(), EVAL2);
      console.log('EVAL2', JSON.stringify(r2, null, 2));
    } catch (e) {
      console.log('EVAL2_ERROR', e.message);
    }
  }
}

await page.screenshot({ path: OUT });
console.log('LOGS', logs.slice(0, 25).join('\n') || '(none)');
await browser.close();
