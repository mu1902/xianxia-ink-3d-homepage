/*
 * §48 视觉回归：神树枝架「球面化」是否匹配球形树冠特效。
 *   node tools/verify48.mjs            本地 8124
 *   node tools/verify48.mjs --online   线上 CloudBase
 *
 * 纯只读：不写数据库、不派发真实密码校验、不改场景状态（只调自由相机）。
 * 关键口径：实例矩阵是「放大前局部坐标」，必须应用 mesh 的 scale/position
 * 才是用户看到的世界坐标 —— CROWN_K=1.45 只放大 x/z，是形状错位的元凶之一。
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
  executablePath: CHROME, headless: 'new',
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

/* 量化「枝架 vs 花团」的三维分布（世界坐标，含 CROWN_K 变换）。 */
const shape = await page.evaluate(() => {
  const S = window.__P1.vista.summit;
  const stat = (mesh, n) => {
    const m = new mesh.matrixWorld.constructor();   // Matrix4
    const v = new mesh.position.constructor();      // Vector3
    const pts = [];
    let sx = 0, sy = 0, sz = 0;
    for (let i = 0; i < n; i++) {
      mesh.getMatrixAt(i, m);
      v.setFromMatrixPosition(m).multiply(mesh.scale).add(mesh.position);
      pts.push([v.x, v.y, v.z]);
      sx += v.x; sy += v.y; sz += v.z;
    }
    const c = [sx / n, sy / n, sz / n];
    let ax = 0, ay = 0, az = 0, mx = 0, my = 0, mz = 0;
    for (const [x, y, z] of pts) {
      const dx = x - c[0], dy = y - c[1], dz = z - c[2];
      ax += dx * dx; ay += dy * dy; az += dz * dz;
      mx = Math.max(mx, Math.abs(dx)); my = Math.max(my, Math.abs(dy)); mz = Math.max(mz, Math.abs(dz));
    }
    const r = [Math.sqrt(ax / n), Math.sqrt(ay / n), Math.sqrt(az / n)];
    return {
      center: c.map(x => +x.toFixed(1)),
      rms: r.map(x => +x.toFixed(1)),
      max: [+mx.toFixed(1), +my.toFixed(1), +mz.toFixed(1)],
      // 纵向 / 横向 RMS：1.0 = 正球；<1 扁盘；>1 竖长
      ball: +(r[1] / ((r[0] + r[2]) / 2)).toFixed(2),
    };
  };
  const a = stat(S.petals, S.petals.count);
  const b = stat(S.clusters, S.clusters.count);
  const dist = Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1], a.center[2] - b.center[2]);
  return {
    crownR: +S.crownR.toFixed(1),
    branch: a, crown: b,
    concentric: +dist.toFixed(1),
    counts: { petals: S.petals.count, clusters: S.clusters.count },
  };
});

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

// 四视角 + 一张更陡的仰视（用户截图正是从树下往上看，球冠 / 盘冠差异最明显）
await page.screenshot({ path: `${OUT}_v48_${TAG}_tree_front.png` });
await setView(0);
await page.screenshot({ path: `${OUT}_v48_${TAG}_tree_side.png` });
await setView(180);
await page.screenshot({ path: `${OUT}_v48_${TAG}_tree_back.png` });
await setView(35, 400, -70);
await page.screenshot({ path: `${OUT}_v48_${TAG}_tree_low.png` });
await setView(35, 320, -165);   // 陡仰视：枝条是否围成球、花团是否贴在枝上
await page.screenshot({ path: `${OUT}_v48_${TAG}_tree_up.png` });

/* 四季抽查：花团实例 960→1280 且铺开 1.7 倍面积后，density 最高的春季
 * 不能糊成一块、也不能报错。切 select 后动画循环里的 lastSeason 会自动
 * 调用 applyState → vista.apply → summit.setSeason，无需重建场景。 */
await page.evaluate(() => {
  const s = document.getElementById('season');
  s.value = 'spring';
  s.dispatchEvent(new Event('change'));
});
await new Promise(r => setTimeout(r, 1400));
const spring = await page.evaluate(() => {
  const S = window.__P1.vista.summit;
  return { season: window.__P1.season, clusters: S.clusters.count, petals: S.petals.count };
});
await page.screenshot({ path: `${OUT}_v48_${TAG}_tree_spring.png` });

const hardErr = logs.filter(x => /\[pageerror\]|\[reqfail\]|\[console\]/.test(x));
const checks = {
  // CROWN_K 只放大 x/z，枝架注定是「略扁的球」；0.60 已是原 0.30 的两倍改善
  '枝架近似球（纵向/横向 RMS 0.60~1.40）': shape.branch.ball >= 0.60 && shape.branch.ball <= 1.40,
  '花团为近正球（0.75~1.25）': shape.crown.ball >= 0.75 && shape.crown.ball <= 1.25,
  '枝架与花团形状比接近（差 < 0.45）': Math.abs(shape.branch.ball - shape.crown.ball) < 0.45,
  '枝架与花团同心（中心距 < 25）': shape.concentric < 25,
  '花团横向尺度贴枝（0.60~1.40×）':
    shape.crown.rms[0] / shape.branch.rms[0] >= 0.60 && shape.crown.rms[0] / shape.branch.rms[0] <= 1.40,
  '枝架纵向不再塌陷（RMS y > 45）': shape.branch.rms[1] > 45,
  '冠幅未失控（crownR 150~230）': shape.crownR > 150 && shape.crownR < 230,
  '春季切换生效且花团数量正常':
    spring.season === 'spring' && spring.clusters > 300 && spring.clusters <= 1280,
  '无 pageerror / 资源失败': hardErr.length === 0,
};
console.log(JSON.stringify({ target: TAG, shape, spring, checks, logs: hardErr.slice(0, 6) }, null, 2));
const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
console.log(failed.length ? `FAIL(${TAG}): ${failed.join(' / ')}` : `PASS(${TAG}): 9/9`);
await browser.close();
