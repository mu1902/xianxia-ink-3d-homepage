import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = 'https://overseas-otter-d1gbix3wgff6ec230-1253520898.tcloudbaseapp.com/'
  + '?stage=open&h=10.2&w=clear&season=winter&audio=0';
const OUT = 'C:\\Users\\Fund\\WorkBuddy\\2026-11-24-10-57-24\\p1\\';

const logs = [];
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--no-sandbox', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('console', m => { if (m.type() === 'error') logs.push('[console] ' + m.text()); });
page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
page.on('requestfailed', r => logs.push('[reqfail] ' + r.url() + ' ' + r.failure()?.errorText));

// 库里预置的 30 分钟测试 token：只用于验证站主删除链路，验完即清
await page.evaluateOnNewDocument(() => {
  try {
    sessionStorage.setItem('xianxia.owner', JSON.stringify({
      t: 'v45_online_test_token', e: Math.floor(Date.now() / 1000) + 1800,
    }));
  } catch {}
});

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 60000 });
await page.waitForFunction(() => window.__P1 && window.__P1.state.stage === 'open', { timeout: 90000 });
await new Promise(r => setTimeout(r, 2500));

const boot = await page.evaluate(() => ({
  stage: window.__P1.state.stage,
  loadingDone: document.getElementById('loading')?.classList.contains('done'),
  mode: window.__P1.features.dataMode(),
  hasAuthFx: typeof window.__P1.authFx === 'function',
  owner: window.__P1.owner.isOwner(),
}));

// 1) 认证动效在线可用
await page.evaluate(() => window.dispatchEvent(new CustomEvent('xianxia:owner', { detail: { owner: true } })));
const fx = await page.evaluate(() => {
  const r = document.getElementById('authfx');
  const w = r?.querySelector('.fx-word');
  return {
    has: !!r, on: !!r?.classList.contains('on'),
    waves: r?.querySelectorAll('.fx-waves i').length || 0,
    noSeal: !r?.querySelector('.fx-seal'),
    word: (w?.textContent || '').replace(/\s/g, ''),
  };
});
await new Promise(r => setTimeout(r, 3400));

// 2) 听涛亭：必填题名 + 云端 POST 取回 id + 站主删除
await page.evaluate(() => window.__P1.debug.chamber('board'));
await new Promise(r => setTimeout(r, 1200));
const before = await page.evaluate(() => window.__P1.features.loadMessages().then(r => r.items.length));
const emptyName = await page.evaluate(() => {
  document.getElementById('cMsgName').value = '';
  document.getElementById('cMsg').value = '线上测试甲';
  document.getElementById('cPost').click();
  return document.getElementById('toast').textContent;
});
await new Promise(r => setTimeout(r, 400));
const posted = await page.evaluate(async () => {
  document.getElementById('cMsgName').value = 'v45验证';
  document.getElementById('cMsg').value = '线上链路验证';
  document.getElementById('cPost').click();
  await new Promise(r => setTimeout(r, 1400));
  const items = await window.__P1.features.loadMessages();
  const hit = items.items.find(x => x.body === '线上链路验证');
  return {
    cloudCount: items.items.length,
    hit: hit ? { id: hit.id, numericId: Number.isFinite(Number(hit.id)), name: hit.name } : null,
    listHasDel: !!document.querySelector('#cList .it .del'),
  };
});
await page.screenshot({ path: OUT + '_v45_online_board.png' });

const deleted = await page.evaluate(async () => {
  const rows = [...document.querySelectorAll('#cList .it')];
  const idx = rows.findIndex(x => x.textContent.includes('线上链路验证'));
  const b = rows[idx]?.querySelector('.del');
  if (!b) return { found: false };
  b.click();
  const armed = b.textContent.trim() === '确 认';
  document.querySelector('#cList .it .del')?.click();
  await new Promise(r => setTimeout(r, 1400));
  const items = await window.__P1.features.loadMessages();
  return { armed, found: true, stillThere: items.items.some(x => x.body === '线上链路验证') };
});

// 3) 洞府：签到 → 云端 id → 站主抹名
await page.evaluate(() => window.__P1.debug.leave());
await page.evaluate(() => window.__P1.debug.chamber('sign'));
await new Promise(r => setTimeout(r, 700));
const signed = await page.evaluate(async () => {
  document.getElementById('cName').value = 'v45签到验证';
  document.getElementById('cSign').click();
  await new Promise(r => setTimeout(r, 2200));
  const rows = [...document.querySelectorAll('#cVList .it')];
  return { rows: rows.length, hasDel: !!rows[0]?.querySelector('.del') };
});
await page.screenshot({ path: OUT + '_v45_online_sign.png' });
const signDeleted = await page.evaluate(async () => {
  const b = document.querySelector('#cVList .it .del');
  if (!b) return { ok: false };
  b.click();
  const armed = b.textContent.trim() === '确 认';
  document.querySelector('#cVList .it .del')?.click();
  await new Promise(r => setTimeout(r, 2600));
  return { armed, rows: document.querySelectorAll('#cVList .it').length };
});

console.log(JSON.stringify({ boot, fx, before, emptyName, posted, deleted, signed, signDeleted,
  errors: logs.filter(l => l.startsWith('[pageerror]') || l.startsWith('[reqfail]')) }, null, 2));
await browser.close();
