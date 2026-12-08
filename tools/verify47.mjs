/*
 * §47 视觉回归：神树「向上枝」四视角 + 认证动效「透明音波」。
 *   node tools/verify47.mjs            本地 8124
 *   node tools/verify47.mjs --online   线上 CloudBase
 * 纯只读：不写数据库、不派发真实密码校验、不改场景状态（只调自由相机）。
 */
import puppeteer from 'puppeteer-core';

const ONLINE = process.argv.includes('--online');
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const LOCAL = 'http://127.0.0.1:8124/p1/index.html?stage=open&h=10.2&w=clear&season=winter&audio=0';
const REMOTE = 'https://overseas-otter-d1gbix3wgff6ec230-1253520898.tcloudbaseapp.com/'
  + '?stage=open&h=10.2&w=clear&season=winter&audio=0';
const BASE = ONLINE ? REMOTE : LOCAL;
const OUT = 'C:\\Users\\Fund\\WorkBuddy\\2026-11-24-10-57-24\\p1\\';
const TAG = ONLINE ? 'online' : 'local';

const logs = [];
const browser = await puppeteer.launch({
  executablePath: CHROME,
  headless: 'new',
  args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--no-sandbox', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('console', m => { if (/error/i.test(m.type())) logs.push(`[console] ${m.text()}`); });
page.on('pageerror', e => logs.push(`[pageerror] ${e.message}`));
page.on('requestfailed', r => logs.push(`[reqfail] ${r.url()} ${r.failure()?.errorText}`));

await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 45000 });
await page.waitForFunction(() => window.__P1 && window.__P1.state.stage === 'open', { timeout: 60000 });
await new Promise(r => setTimeout(r, 2600));

/* 自由相机：以冠心为轴绕 Y 转，可指定高度（负值 = 从下仰视树冠）。 */
const setView = async (angleDeg, dist = 430, height = 110) => {
  await page.evaluate(({ angleDeg, dist, height }) => {
    const P = window.__P1;
    const t = P.vista.summit.crown;
    const base = P.PATH.place(1, 0);
    const eyeY = P.PATH.y + P.nav.eyeH;
    const a = angleDeg * Math.PI / 180;
    const cx = t.x + Math.cos(a) * dist;
    const cyy = t.y + height;
    const cz = t.z + Math.sin(a) * dist;
    P.nav.freeOffset.set(cx - base.x, cyy - eyeY, cz - base.z);
    P.nav.followYaw = 0;
    P.nav.yaw = Math.atan2(-(t.x - cx), -(t.z - cz));
    P.nav.pitch = Math.atan2(t.y - cyy, Math.hypot(t.x - cx, t.z - cz));
    P.camera.fov = 50;
    P.camera.updateProjectionMatrix();
    P.nav.summitView = true;
  }, { angleDeg, dist, height });
  await new Promise(r => setTimeout(r, 850));
};

/* 1) 认证动效：放在默认（干净）机位先拍，免得后面仰视机位的法阵光条抢画面。
 *    触发 + 读 computed + 冻结全部塞进同一次 evaluate：本机 swiftshader 下
 *    一次 evaluate 往返可能要几秒，分两步会撞上 authfx 的 3.2s 清理 timer。 */
const fxState = await page.evaluate(() => {
  window.__P1.authFx();
  const r = document.getElementById('authfx');
  const ws = [...r.querySelectorAll('.fx-waves i')];
  const w = r.querySelector('.fx-word');
  const first = ws[0] ? getComputedStyle(ws[0]) : null;
  const state = {
    on: r.classList.contains('on'),
    waves: ws.length,
    noSeal: !r.querySelector('.fx-seal'),
    word: (w?.textContent || '').replace(/\s/g, ''),
    anim: first?.animationName,
    delays: ws.map(x => getComputedStyle(x).animationDelay),
    border: first?.borderTopColor,
  };
  // 冻结在「九圈音波同时铺开」的一帧：实时逐圈动画太快，截图容易错过
  r.style.opacity = '1';
  ws.forEach((x, i) => {
    x.style.animation = 'none';
    x.style.opacity = String(Math.max(0.14, 0.72 - i * 0.045));
    x.style.transform = `scale(${(0.85 + i * 0.62).toFixed(2)})`;
  });
  const rings = r.querySelectorAll('.fx-rings i');
  rings.forEach((x, i) => {
    x.style.animation = 'none';
    x.style.opacity = String(0.48 - i * 0.12);
    x.style.transform = `scale(${(1 + i * 0.5).toFixed(2)})`;
  });
  w.style.animation = 'none'; w.style.opacity = '.9'; w.style.transform = 'translate(-50%,0)';
  const f = r.querySelector('.fx-flash');
  f.style.animation = 'none'; f.style.opacity = '.28';
  const s = r.querySelector('.fx-sword');
  s.style.animation = 'none'; s.style.opacity = '.22';
  return state;
});
await page.screenshot({ path: `${OUT}_v47_${TAG}_authfx.png` });

// 2) 清场：抹掉冻结时写的内联样式，后面的树形截图才不会带着 9 个环
await page.evaluate(() => {
  const r = document.getElementById('authfx');
  r.classList.remove('on');
  r.style.cssText = '';
  r.querySelectorAll('.fx-waves i, .fx-rings i, .fx-word, .fx-flash, .fx-sword')
    .forEach(x => x.removeAttribute('style'));
});
await new Promise(r => setTimeout(r, 200));

// 3) 四视角看「向上枝」是否立得住、四周华盖是否还在
await page.screenshot({ path: `${OUT}_v47_${TAG}_tree_front.png` });
await setView(0);
await page.screenshot({ path: `${OUT}_v47_${TAG}_tree_side.png` });
await setView(180);
await page.screenshot({ path: `${OUT}_v47_${TAG}_tree_back.png` });
await setView(35, 400, -70);   // 仰视：最能看出冲天枝有没有冲出冠顶
await page.screenshot({ path: `${OUT}_v47_${TAG}_tree_low.png` });

const hardErr = logs.filter(x => /\[pageerror\]|\[reqfail\]|\[console\]/.test(x));
const checks = {
  '动效已播放': fxState.on,
  '9 圈透明音波': fxState.waves === 9,
  '音波动画已挂载': fxState.anim === 'fxWave',
  '三响节奏（0/.42/.86 各 3 圈）':
    fxState.delays.length === 9 && fxState.delays[0] === '0s'
    && fxState.delays[3] === '0.42s' && fxState.delays[6] === '0.86s',
  '已无朱印「主」': fxState.noSeal && !fxState.word.includes('主'),
  '提示文案不含主': fxState.word === '山门已开',
  '无 pageerror / 资源失败': hardErr.length === 0,
};
console.log(JSON.stringify({ target: TAG, fxState, checks, logs: hardErr.slice(0, 6) }, null, 2));
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
console.log(failed.length ? `FAIL(${TAG}): ${failed.join(' / ')}` : `PASS(${TAG}): 7/7`);
await browser.close();
