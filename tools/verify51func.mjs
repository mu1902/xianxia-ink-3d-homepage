/*
 * §51 plan b 站主门禁「输入状态机」黑盒回归
 *
 * 用户确认的四条规格，逐条变成可断言的用例：
 *   ① 必须先点「镇 山 古 剑」弹出小笺，才启用按键监控
 *   ② 任意字符照常输入；第一个 # 开始收集，第二个 # 完成密码
 *   ③ 密码无效可重试，且必须重新输入一个 # 才开始
 *   ④ 关闭神剑菜单（含换建筑 / 半途关闭）后不再监控，残串作废
 *
 * 为避免污染线上数据库，把 /rpc/owner_check 打桩成假响应：
 *   pass === 'letmein' -> 解锁，其余 -> 静默失败。
 *   本地模式下再注入一个假的 CloudBase 配置，让 cloudConfig() 非空，
 *   否则 ownerCheck 会在「未配置云端」时直接短路、根本不发请求。
 *
 * 用法：node tools/verify46.mjs            （本地 8124）
 *       node tools/verify46.mjs --online   （线上 CloudBase）
 */
import puppeteer from 'puppeteer-core';

const ONLINE  = process.argv.includes('--online');
const CHROME  = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const URL = ONLINE
  ? 'https://overseas-otter-d1gbix3wgff6ec230-1253520898.tcloudbaseapp.com/'
    + '?stage=open&h=10.2&w=clear&season=winter&audio=0'
  : 'http://127.0.0.1:8124/planb/p1/index.html?stage=open&h=10.2&w=clear&season=winter&audio=0&q=std';

const logs = [];
const results = [];
const browser = await puppeteer.launch({
  executablePath: CHROME, headless: 'new',
  args: ['--disable-gpu', '--use-angle=swiftshader', '--enable-unsafe-swiftshader',
    '--hide-scrollbars', '--no-sandbox', '--window-size=1600,900'],
  defaultViewport: { width: 1600, height: 900, deviceScaleFactor: 1 },
});
const page = await browser.newPage();
page.on('pageerror', e => logs.push('[pageerror] ' + e.message));
page.on('requestfailed', r => logs.push('[reqfail] ' + r.url() + ' ' + r.failure()?.errorText));
page.on('console', m => { if (m.type() === 'error') logs.push('[console] ' + m.text()); });

// 只拦 owner_check；本地假后端 /stub/ 的其余请求回空数组，线上其余请求走真实网络
await page.evaluateOnNewDocument(() => {
  window.__rpc = [];
  const native = window.fetch.bind(window);
  window.fetch = (url, init) => {
    const u = String(url && url.url ? url.url : url);
    if (u.includes('/rpc/owner_check')) {
      let pass = '';
      try { pass = String(JSON.parse(init?.body || '{}').pass ?? ''); } catch { /* ignore */ }
      window.__rpc.push(pass);
      const ok = pass === 'letmein';
      const body = ok
        ? { ok: true, token: 'v46_stub_token', exp: Math.floor(Date.now() / 1000) + 3600 }
        : { ok: false };
      return Promise.resolve(new Response(JSON.stringify(body), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }));
    }
    if (u.includes('/stub/')) {
      return Promise.resolve(new Response('[]', {
        status: 200, headers: { 'Content-Type': 'application/json' },
      }));
    }
    return native(url, init);
  };
});

await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: ONLINE ? 60000 : 30000 });
await page.waitForFunction(() => window.__P1 && window.__P1.state.stage === 'open',
  { timeout: ONLINE ? 90000 : 40000 });
await new Promise(r => setTimeout(r, ONLINE ? 2500 : 1500));
if (!ONLINE) {
  await page.evaluate(() => {
    window.XIANXIA_CLOUDBASE = {
      envId: 'stub', accessKey: 'stub', region: 'ap-shanghai', dataApiBase: '/stub',
    };
  });
}

const T0 = Date.now();
const check = (name, ok, extra = '') => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  +${((Date.now() - T0) / 1000).toFixed(1)}s  ${name}${extra ? '   ' + extra : ''}`);
};
const rpcList  = () => page.evaluate(() => window.__rpc.slice());
const rpcCount = () => page.evaluate(() => window.__rpc.length);
const clearRpc = () => page.evaluate(() => { window.__rpc.length = 0; });
const isOwner  = () => page.evaluate(() => window.__P1.owner.isOwner());
const openSword = () => page.evaluate(() => window.__P1.debug.menu('about'));
const closeMenu = () => page.evaluate(() => window.__P1.closeBuildMenu());
/*
 * 用合成 KeyboardEvent 驱动：只往 window 派发按键，不碰 owner.js 内部状态，
 * 仍属黑盒（外部可观察的只有 /rpc/owner_check 请求）。
 * 本机 swiftshader 下 page.keyboard.type 每个字符要等一次渲染帧（约 4~5 秒），
 * 逐字符发一轮状态机要 8 分钟；合成事件毫秒级，末尾另留一段真实键盘回归。
 */
const type = async s => {
  await page.evaluate(str => {
    for (const ch of str) {
      window.dispatchEvent(new KeyboardEvent('keydown', {
        key: ch, bubbles: true, cancelable: true,
      }));
    }
  }, s);
  await new Promise(r => setTimeout(r, 120));
};
const pressBackspace = () => page.evaluate(() => {
  window.dispatchEvent(new KeyboardEvent('keydown', {
    key: 'Backspace', bubbles: true, cancelable: true,
  }));
});

// §44 踩坑：真实键盘前必须置前一次，否则按键会丢
await page.bringToFront();

const stage = await page.evaluate(() => window.__P1.state.stage);
check('入场状态机到 open', stage === 'open', `stage=${stage}`);

// ① 菜单未开：任意字符 + 一对 # 都不该被监控
await type('abc123#letmein#');
check('① 未点神剑时完全不监控密码输入', (await rpcCount()) === 0,
  `rpc=${await rpcCount()}`);

// ① 点神剑出现小笺
const opened = await openSword();
check('① 点神剑弹出「镇 山 古 剑」小笺', !!opened?.open && String(opened.name).includes('镇 山'),
  JSON.stringify(opened));

// ② 起始 # 之前的任意字符不记录；两个 # 之间才是密码
await clearRpc();
await type('xyz789#letmein#');
const l3 = await rpcList();
check('② 前缀任意字符被忽略，# 起始 / # 结束', l3.length === 1 && l3[0] === 'letmein',
  JSON.stringify(l3));
check('② 校验通过后解锁', await isOwner());

// ③ 错密码静默失败；不重新输入 # 就敲密码完全无效；重新输入 # 才能重试
await page.evaluate(() => window.__P1.owner.ownerClear());
await clearRpc();
await type('#wrong#');
const l4a = await rpcList();
check('③ 错密码只提交一次且不解锁', l4a.length === 1 && l4a[0] === 'wrong' && !(await isOwner()),
  JSON.stringify(l4a));
await type('letmein');                            // 故意不带 #，也不带结尾 #
const l4b = await rpcList();
check('③ 失败后不重新输入 # 就敲密码 → 不产生请求', l4b.length === 1, JSON.stringify(l4b));
await type('#letmein#');
const l4c = await rpcList();
check('③ 再次输入 # 后重试成功', l4c.length === 2 && l4c[1] === 'letmein' && await isOwner(),
  JSON.stringify(l4c));

// ④ 关闭菜单 → 不再监控
await closeMenu();
await clearRpc();
await type('#wrong#');
check('④ 关闭剑菜单后不再监控密码输入', (await rpcCount()) === 0, `rpc=${await rpcCount()}`);
check('④ 菜单确实已关闭', await page.evaluate(() => window.__P1.menuHot === null));

// ④ 半途收集中关菜单 → buf 作废，重开后必须重新按 #
await openSword();
await type('#half');                             // 正在收集，未收完
await closeMenu();
await openSword();
await clearRpc();
await type('wrong');                             // 没有起始 #，应被忽略
await type('#wrong#');                           // 完整重来
const l6 = await rpcList();
check('④ 半途关菜单后残串作废，必须重新 #', l6.length === 1 && l6[0] === 'wrong',
  JSON.stringify(l6));

// §51 plan b 补强：退格可修正打错的字
await page.evaluate(() => window.__P1.owner.ownerClear());
await openSword();
await clearRpc();
await type('#letmeiX');
await pressBackspace();
await type('n#');
const l7 = await rpcList();
check('退格可修正打错的字，提交 letmein', l7.length === 1 && l7[0] === 'letmein',
  JSON.stringify(l7));

// ④ §51 plan b 防御：剑菜单被别的建筑菜单直接顶替，也必须立刻停止监控
await openSword();
await page.evaluate(() => window.__P1.debug.menu('articles'));
await clearRpc();
await type('#wrong#');
check('④ 剑菜单被别的建筑顶替后立刻停止监控', (await rpcCount()) === 0,
  `rpc=${await rpcCount()}`);

// 边界：两个 # 之间没有字符时不提交，不消耗限流次数
await openSword();
await clearRpc();
await type('##');
check('空密码 ## 不提交校验（不消耗限流）', (await rpcCount()) === 0,
  `rpc=${await rpcCount()}`);

// 真实键盘路径回归：合成事件之外，确认浏览器真按键也走同一套状态机
await openSword();
await clearRpc();
await page.bringToFront();
await page.keyboard.type('#letmein#', { delay: 45 });
await new Promise(r => setTimeout(r, 350));
const lk = await rpcList();
check('真实键盘输入 #密码# 走同一状态机', lk.length === 1 && lk[0] === 'letmein',
  JSON.stringify(lk));

const hardErr = logs.filter(x => /\[pageerror\]|\[reqfail\]/.test(x));
check('无 pageerror / requestfailed', hardErr.length === 0, hardErr.slice(0, 3).join(' | '));

const failed = results.filter(r => !r.ok);
console.log(`\n=== ${ONLINE ? '线上' : '本地'} 共 ${results.length} 项 · 通过 ${results.length - failed.length} · 失败 ${failed.length} ===`);
if (failed.length) console.log('失败项：' + failed.map(r => r.name).join(' / '));
const soft = logs.filter(x => x.startsWith('[console]'));
if (soft.length) console.log('console 提示（不判失败）：' + soft.slice(0, 4).join(' | '));

await browser.close();
if (failed.length) process.exitCode = 1;
