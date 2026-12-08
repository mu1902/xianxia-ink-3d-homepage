import puppeteer from 'puppeteer-core';

const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE = 'http://127.0.0.1:8124/p1/index.html?stage=open&h=10.2&w=clear&season=winter&audio=0';
const OUT = 'C:\\Users\\Fund\\WorkBuddy\\2026-11-24-10-57-24\\p1\\';

const logs = [];
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--no-sandbox', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});

const page = await browser.newPage();
page.on('console', m => logs.push(`[${m.type()}] ${m.text()}`));
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
page.on('requestfailed', r => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));

// 伪造站主 token（本地无云端时 isOwner 只认 sessionStorage）
await page.evaluateOnNewDocument(() => {
  try {
    sessionStorage.setItem('xianxia.owner', JSON.stringify({ t: 'localtest', e: Math.floor(Date.now() / 1000) + 3600 }));
  } catch {}
});

await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 30000 });
await page.waitForFunction(() => window.__P1 && window.__P1.state.stage === 'open', { timeout: 40000 });
await new Promise(r => setTimeout(r, 2500));

const setView = async (angleDeg, dist = 430, height = 110) => {
  await page.evaluate(({ angleDeg, dist, height }) => {
    const P = window.__P1;
    const t = P.vista.summit.crown;
    const base = P.PATH.place(1, 0);
    const eyeY = P.PATH.y + P.nav.eyeH;
    const a = angleDeg * Math.PI / 180;
    const cx = t.x + Math.cos(a) * dist;
    const cy = t.y + height;
    const cz = t.z + Math.sin(a) * dist;
    P.nav.freeOffset.set(cx - base.x, cy - eyeY, cz - base.z);
    P.nav.followYaw = 0;
    P.nav.yaw = Math.atan2(-(t.x - cx), -(t.z - cz));
    P.nav.pitch = Math.atan2(t.y - cy, Math.hypot(t.x - cx, t.z - cz));
    P.camera.fov = 50;
    P.camera.updateProjectionMatrix();
    P.nav.summitView = true;
  }, { angleDeg, dist, height });
  await new Promise(r => setTimeout(r, 900));
};

// 1) 正面（默认机位）
await page.screenshot({ path: OUT + '_v45_tree_front.png' });
// 2) 侧面 +x
await setView(0);
await page.screenshot({ path: OUT + '_v45_tree_side.png' });
// 3) 另一侧 -x
await setView(180);
await page.screenshot({ path: OUT + '_v45_tree_back.png' });

// 4) 认证动效：直接派发 owner 事件（会同时触发 authFx 与案头痛绘）
await page.evaluate(() => {
  window.dispatchEvent(new CustomEvent('xianxia:owner', { detail: { owner: true } }));
});
await new Promise(r => setTimeout(r, 780));   // §47 音波荡开的瞬间
const fxOn = await page.evaluate(() => {
  const r = document.getElementById('authfx');
  const w = r?.querySelector('.fx-word');
  return {
    has: !!r, on: r?.classList.contains('on'),
    waves: r?.querySelectorAll('.fx-waves i').length || 0,
    noSeal: !r?.querySelector('.fx-seal'),
    word: (w?.textContent || '').replace(/\s/g, ''),
  };
});
await page.screenshot({ path: OUT + '_v45_authfx.png' });
await new Promise(r => setTimeout(r, 1500));

// 5) 听涛亭：留言必填题名 + 站主删除
await page.evaluate(() => window.__P1.debug.chamber('board'));
await new Promise(r => setTimeout(r, 700));

const boardStart = await page.evaluate(() => document.querySelectorAll('#cList .it').length);
// 名字留空提交
const emptyName = await page.evaluate(() => {
  document.getElementById('cMsgName').value = '';
  document.getElementById('cMsg').value = '测 试 留 言 甲';
  document.getElementById('cPost').click();
  return { toast: document.getElementById('toast').textContent, count: document.querySelectorAll('#cList .it').length };
});
await new Promise(r => setTimeout(r, 500));
// 填名提交
const withName = await page.evaluate(async () => {
  document.getElementById('cMsgName').value = '山中客';
  document.getElementById('cMsg').value = '测 试 留 言 乙';
  document.getElementById('cPost').click();
  await new Promise(r => setTimeout(r, 700));
  const items = [...document.querySelectorAll('#cList .it')];
  return { count: items.length, first: items[0]?.textContent?.slice(0, 40), hasDel: !!items[0]?.querySelector('.del') };
});
await page.screenshot({ path: OUT + '_v45_board_owner.png' });

// 删除：点一次 → 确认态；再点 → 真删
const delAsk = await page.evaluate(() => {
  const b = document.querySelector('#cList .it .del');
  b.click();
  return { text: b.textContent, ask: b.classList.contains('ask') };
});
const delDone = await page.evaluate(async () => {
  document.querySelector('#cList .it .del').click();
  await new Promise(r => setTimeout(r, 700));
  return { count: document.querySelectorAll('#cList .it').length, toast: document.getElementById('toast').textContent };
});

// 6) 洞府：签到 + 站主抹名（先出山，enterChamber 在室内会被挡）
await page.evaluate(() => window.__P1.debug.leave());
await page.evaluate(() => window.__P1.debug.chamber('sign'));
await new Promise(r => setTimeout(r, 500));
const signInfo = await page.evaluate(async () => {
  document.getElementById('cName').value = '验 证 客';
  document.getElementById('cSign').click();
  await new Promise(r => setTimeout(r, 700));
  const rows = [...document.querySelectorAll('#cVList .it')];
  return { rows: rows.length, first: rows[0]?.textContent || '', hasDel: !!rows[0]?.querySelector('.del') };
});
await page.screenshot({ path: OUT + '_v45_sign_owner.png' });
const signDel = await page.evaluate(async () => {
  const b = document.querySelector('#cVList .it .del');
  if (!b) return { ok: false };
  b.click();
  const armed = b.textContent.trim() === '确 认';
  document.querySelector('#cVList .it .del')?.click();
  await new Promise(r => setTimeout(r, 700));
  return { armed, rows: document.querySelectorAll('#cVList .it').length };
});

const tail = logs.filter(l => l.startsWith('[pageerror]') || l.startsWith('[reqfail]'));
console.log(JSON.stringify({
  fxOn, boardStart, emptyName, withName, delAsk, delDone, signInfo, signDel,
  errors: tail,
}, null, 2));

await browser.close();
