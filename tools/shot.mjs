import puppeteer from 'puppeteer-core';
import fs from 'node:fs';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = process.argv[2] || 'http://127.0.0.1:8123/p0/index.html';
const OUT = process.argv[3] || 'C:\\Users\\Fund\\WorkBuddy\\2026-11-24-10-57-24\\p0\\shot.png';
const WAIT = parseInt(process.argv[4] || '5000', 10);

const logs = [];
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: [
    '--disable-gpu',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--hide-scrollbars',
    '--no-sandbox',
    '--window-size=1600,900',
  ],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});

const page = await browser.newPage();
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
page.on('requestfailed', r => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
await new Promise(r => setTimeout(r, WAIT));

const info = await page.evaluate(() => {
  const c = document.querySelector('canvas');
  return {
    canvas: c ? `${c.width}x${c.height}` : 'none',
    stat: document.getElementById('stat')?.textContent || '',
    loadingHidden: document.getElementById('loading')?.classList.contains('done') ?? null,
  };
});

await page.screenshot({ path: OUT });
console.log('INFO', JSON.stringify(info, null, 2));
console.log('LOGS');
console.log(logs.slice(0, 40).join('\n') || '(none)');
await browser.close();
