import { HQ } from './hq.js';
import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';
import { createFallParticles } from './particles.js';
import {
  Builder, M, seg, rngFrom,
  createArchMaterial, buildPavilion, buildCaveGate, buildLedge,
  buildSword,
} from './arch.js';

/*
 * 点景：山之外的「人味」
 *
 * 国画山水的点景是**焦墨点出来的**，与山体的灰调形成两极对比。
 * 所以本模块所有实体统一用一枚「焦墨/浓墨」材质，不参与山体的六档墨阶，
 * 顺便补上 P0 结论里「焦墨面积不足」的缺口。
 *
 * 锚点与 mountains.js 的峰表同步（H=800, R=318, baseY=-110）：
 *   topY = -110 + H*h          （顶环高度）
 *   capY = topY + H*h*0.070    （顶盖尖点）
 *   capX = pk.x*R + R*pk.r*0.24
 *   capZ = pk.z*R - R*pk.r*0.16
 * 后续若改峰表，需同步修改下方 ANCHOR 常量。
 */

/* ---------- 锚点（x/z 固定，y 由射线落地） ---------- */
const ANCHOR = {
  pineMain: [-58, 700, 54],     // 主峰顶盖，避开峰石（峰石在 x≈44~120）
  // 左峰顶盖：中心 (-585, -99)、底半径 159，顶盖尖点约 (-547, -124)。
  // 旧坐标 [-397,260,-112] 距峰轴 188m，超出半山半径 ~104m —— 射线打空，
  // 树直接悬在纸面上。这里收进顶盖内，让 groundY 真正打到山。
  pineFar:  [-550, 500, -120],
  // pineRight 已删除：原坐标 [430,380,-108] 落在右峰（中心 x≈568、半山半径≈103）
  // 轮廓之外，地面射线打空后回退锚点 y，就是画面里悬在两峰之间的那棵树。
  // 用户要求去掉，不再补种 —— 点景宁可少，不能悬空。
  pavilion: [120, 430],         // 主峰正面偏右崖壁；z 由 surfaceZ 实测后加悬挑石台
  fall:     [165, 270, 300],    // 主峰右侧山腰，避开栈道（顶端 430 / 底端 110）
  // 栈道抬到 y=430：原 155 贴着云海，等于山脚的一条黑线，既没有「险」也没有去处。
  // 抬高后它横在主峰中段，左端进洞府、右端出观瀑台，正对主峰长瀑。
  plankY:   430,
  birds: [[-520, 800, 262, 1.0], [-468, 828, 244, 0.78], [-566, 772, 284, 0.66]],
};

/* ---------- 材质 ---------- */
const FALL_VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

// 瀑布在国画里就是「留白」：主体纯纸色，靠两侧淡墨勾线与纵向水丝显形
const FALL_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkMid;
uniform float uTime;
varying vec2 vUv;

void main(){
  float x = vUv.x;

  // 上窄下宽：水自崖口束成一束，落下后散开
  float widen = 0.52 + 0.80 * (1.0 - vUv.y);
  // 边缘横向摆动：水练两条边不能是平行直线（那会像白布）
  float wob = fbm3(vec3(vUv.y * 3.2, 7.0, 0.0), 2) * 0.055;
  float dx = abs(x - 0.5 + wob) / widen;

  float core = 1.0 - smoothstep(0.10, 0.44, dx);
  core = max(core, (1.0 - smoothstep(0.03, 0.10, abs(dx - 0.42))) * 0.45);

  // 横向分股：与 falls.js 同一套语言，避免「山腰瀑是布、主峰瀑是股」。
  // 6 股 + 随高度游走的相位，正视不再是硬亮白带。
  float bx = x * 6.0;
  float band = 0.5 + 0.5 * sin(bx * 6.28318
               + sin(vUv.y * 4.0 - uTime * 0.35) * 0.6);
  core *= mix(0.40, 1.0, smoothstep(0.16, 0.72, band));

  // 边缘是墨晕，不是硬勾线（硬边会变成贴纸）
  float rim = smoothstep(0.26, 0.52, dx) * (1.0 - smoothstep(0.52, 0.82, dx));

  // 纵向水丝：只取正向，避免白练被拉灰
  float streak = max(0.0, fbm3(vec3(x * 26.0, vUv.y * 2.6 - uTime * 0.30, 0.0), 3));

  vec3 col = mix(uPaper, uInkMid, clamp(rim * 0.22 + streak * 0.09, 0.0, 0.42));
  // 水口：顶部崖口处积墨
  col = mix(col, uInkMid, smoothstep(0.92, 1.0, vUv.y) * 0.45);

  float a = core;
  a *= smoothstep(-0.04, 0.20, vUv.y);         // 底部散入云海
  a *= 1.0 - smoothstep(0.86, 1.0, vUv.y);    // 顶部自崖间渐显
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0) * 0.94);
}`;

/* ---------- 几何工具 ----------
 * Builder / seg / M / rngFrom 已上移到 arch.js：浮山建筑必须复用同一套
 * 折线柱与烘焙器，否则主峰点景和浮山建筑的比例、飞檐、墨色会分叉。
 */

/* ---------- 松：虬枝 + 扁墨点松针 ---------- */
function buildPine(B, O, s, seed) {
  const rnd = rngFrom(seed);
  const P = k => [O[0] + k[0] * s, O[1] + k[1] * s, O[2] + k[2] * s];
  const HH = 112;
  const trunk = [[0, 0, 0], [5, 38, 2], [-4, 76, -2], [3, HH, 1]];
  const r0 = 7.0;
  for (let i = 0; i < trunk.length - 1; i++) {
    seg(B, P(trunk[i]), P(trunk[i + 1]),
        r0 * (1 - i * 0.20) * s, r0 * (1 - (i + 1) * 0.20) * s, 5);
  }

  const branches = [
    { at: 1, dir: [-1.00, 0.30,  0.42], len: 56, droop: 0.10 },
    { at: 2, dir: [ 1.00, 0.26,  0.30], len: 48, droop: 0.12 },
    { at: 2, dir: [-0.72, 0.52, -0.52], len: 38, droop: 0.08 },
    { at: 1, dir: [ 0.85, 0.34, -0.48], len: 40, droop: 0.10 },
  ];
  const tips = [P(trunk[3])];
  for (const br of branches) {
    const base = P(trunk[br.at]);
    const mid = [
      base[0] + br.dir[0] * br.len * 0.55 * s,
      base[1] + br.dir[1] * br.len * 0.55 * s - br.droop * br.len * 0.2 * s,
      base[2] + br.dir[2] * br.len * 0.55 * s,
    ];
    const end = [
      base[0] + br.dir[0] * br.len * s,
      base[1] + br.dir[1] * br.len * s + 6 * s,
      base[2] + br.dir[2] * br.len * s,
    ];
    seg(B, base, mid, 3.4 * s, 2.4 * s, 5);
    seg(B, mid, end, 2.4 * s, 1.3 * s, 5);
    tips.push(end, mid);
  }

  // 松针 = 一团团压扁的墨点（不是球体，也不是叶片）
  // 旧版每簇 2~3 枚 rr=15~20 的扁球：远处只剩两个实心黑椭圆，
  // 在御风视角下像「山腰上的两只眼睛」。改成 6~8 枚更小、散得更开的扁片，
  // 远看是蓬松的墨点簇，近看才有针叶层次。
  for (let i = 0; i < tips.length; i++) {
    const t = tips[i];
    const count = i === 0 ? 8 : 6;
    for (let j = 0; j < count; j++) {
      const rr = (i === 0 ? 8.5 : 6.5) * s * (0.70 + rnd() * 0.70);
      const p = [
        t[0] + (rnd() - 0.5) * 32 * s,
        t[1] + (rnd() - 0.5) * 13 * s,
        t[2] + (rnd() - 0.5) * 28 * s,
      ];
      B.add(new THREE.IcosahedronGeometry(rr, HQ.geomK - 1),
            M(p, [1.55, 0.20, 1.30], [0, rnd() * 3, (rnd() - 0.5) * 0.6]));
    }
  }
}

/* 亭 / 楼阁 / 观景台 / 洞府门 / 石灯：全部由 arch.js 提供。
 * 主峰点景与悬浮山建筑共用同一套飞檐生成器与焦墨材质 —— 两边不会出现
 * 「一种瓦、两种比例」的拼贴感。 */

/* ---------- 崖壁栈道：按方位角绕山，分两段接续（§18 遗留） ----------
 * 旧版只有 y=430、x -150~-42 共 108m，跨不过主峰全宽（356m），
 * 读起来就是崖壁上的一截「断头路」。
 *
 * 第二版改沿 x 分段（爬升段 -60→40），结果一跨过山轴，surfaceZ 就打到了
 * 主峰**背面**，路板从 z=150 跳到 z=300、横穿山体 —— 截图里那几条乱线就是它。
 *
 * 关键教训：绕山的坐标不是 x，是方位角 θ。按 θ 从山心向外打射线取半径，
 * 路才始终贴在同一个「壳」上。两段：左后 → 左侧（平走），左侧 → 正面偏左（爬升）。
 * 跨度 ≈ 240m（原 108m 的 2.2 倍），且停在 θ=96° 不越过正面瀑布。
 */
function buildPlankRoad(B, surfaceR) {
  const SEQ = [
    { a0: Math.PI * 0.935, a1: Math.PI * 0.720, y0: 430, y1: 430, n: 14 },
    { a0: Math.PI * 0.720, a1: Math.PI * 0.533, y0: 430, y1: 498, n: 13 },
  ];
  const OUT = 9;     // 向崖外挑出的距离
  const path = [];

  for (const sg of SEQ) {
    const pts = [];
    for (let i = 0; i < sg.n; i++) {
      const u = i / (sg.n - 1);
      const a = sg.a0 + (sg.a1 - sg.a0) * u;
      const y = sg.y0 + (sg.y1 - sg.y0) * u;
      const r = surfaceR(a, y);
      if (r === null) continue;
      pts.push({ a, y, r });
    }
    // 半径平滑：跨沟壑时沟底半径会突然缩 40m，不平滑就成了锯齿栈道
    const rs = pts.map((p, i) =>
      (pts[Math.max(0, i - 1)].r + p.r * 2 + pts[Math.min(pts.length - 1, i + 1)].r) / 4);
    pts.forEach((p, i) => {
      p.r = rs[i] + OUT;
      p.x = Math.cos(p.a) * p.r;
      p.z = Math.sin(p.a) * p.r;
    });
    for (const p of pts) {
      const last = path[path.length - 1];
      // 段间共享端点：跳过重合点，否则会出现零长度路板
      if (last && Math.hypot(p.x - last.x, p.z - last.z) < 1.5) continue;
      path.push(p);
    }
  }

  if (path.length < 2) {
    return { y: 430, head: { x: 0, y: 430, z: 0 }, tail: { x: 0, y: 430, z: 0 }, length: 0, span: 0 };
  }

  // 路面留白：长边沿实际三维弦，爬升段自然抬起
  const X = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const d = new THREE.Vector3(b.x - a.x, b.y - a.y, b.z - a.z);
    const len = d.length() || 1;
    const q = new THREE.Quaternion().setFromUnitVectors(X, d.clone().normalize());
    const mat = new THREE.Matrix4().compose(
      new THREE.Vector3((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2),
      q, new THREE.Vector3(1, 1, 1));
    B.add(new THREE.BoxGeometry(len * 1.06, 6.5, 14), mat, true);
  }

  // 水平法线：指向崖外（θ 递减时 (-dz, dx) 正好朝外）
  const normalAt = i => {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)];
    const dx = b.x - a.x, dz = b.z - a.z;
    const l = Math.hypot(dx, dz) || 1;
    return { nx: -dz / l, nz: dx / l };
  };

  // 望柱：必须够粗，1.5m 半径在远景只有 1px，整条栈道会退化成一条白线
  for (let i = 0; i < path.length; i++) {
    const p = path[i], n = normalAt(i);
    const px = p.x + n.nx * 6.5, pz = p.z + n.nz * 6.5;
    seg(B, [px, p.y, pz], [px, p.y + 16, pz], 2.4, 2.0, 4);
  }
  // 两道横栏（沿外沿，跟着 p.y 抬升）
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const na = normalAt(i), nb = normalAt(i + 1);
    for (const [h, r] of [[15, 1.5], [8, 1.1]]) {
      seg(B, [a.x + na.nx * 6.5, a.y + h, a.z + na.nz * 6.5],
             [b.x + nb.nx * 6.5, b.y + h, b.z + nb.nz * 6.5], r, r, 4);
    }
  }
  // 吊脚斜撑：从路板下方向山心收，插进崖壁
  for (let i = 2; i < path.length - 1; i += 5) {
    const p = path[i];
    seg(B, [p.x, p.y - 2, p.z], [p.x * 0.78, p.y - 42, p.z * 0.78], 2.0, 1.2, 4);
  }

  return {
    y: path[0].y,
    head: path[0],
    tail: path[path.length - 1],
    length: path.length,
    span: Math.hypot(path[path.length - 1].x - path[0].x,
                     path[path.length - 1].z - path[0].z),
  };
}

/* ---------- 水口：瀑布顶端的崖口石，遮住"凭空开始"的硬边 ---------- */
function buildFallMouth(B, z) {
  const x = ANCHOR.fall[0];
  const y = ANCHOR.fall[1] + 160;
  // 原来 r=13/10/8、横向铺开 43m：从正面看是三颗孤立黑痣（其中两颗
  // 正好落在右峰腰部，像一对眼睛）。水口石的任务只是「把水口咬住」，
  // 所以收小到 7.5/6/5、横向压到 20m，连成一条崖口，而不是三个点。
  const rocks = [
    [-9,  2, 0, 7.5],
    [ 2, -4, 3, 6.0],
    [11,  2, -3, 5.0],
  ];
  for (const [dx, dy, dz, r] of rocks) {
    B.add(new THREE.IcosahedronGeometry(r, HQ.geomK - 1),
          M([x + dx, y + dy, z + dz], [1.55, 0.62, 1.25], [0, dx, 0]));
  }
}

/* ---------- 飞鸟：两笔一个 V ---------- */
function buildBirds(B) {
  for (const [x, y, z, s] of ANCHOR.birds) {
    const c = [x, y, z];
    const L = [x - 15 * s, y + 7 * s, z + 2 * s];
    const R = [x + 15 * s, y + 7 * s, z - 2 * s];
    const Lb = [x - 5 * s, y + 0.5 * s, z];
    const Rb = [x + 5 * s, y + 0.5 * s, z];
    B.tri(c, L, Lb);
    B.tri(c, Rb, R);
    // 再叠一层略错开的薄翼，避免被 Kuwahara 糊成一点
    B.tri([x, y, z + 1.4], [x - 15 * s, y + 7 * s, z + 3.4], [x - 5 * s, y + 0.5 * s, z + 1.4]);
    B.tri([x, y, z + 1.4], [x + 5 * s, y + 0.5 * s, z + 1.4], [x + 15 * s, y + 7 * s, z - 0.6]);
  }
}

/* ---------- 瀑布 ---------- */
function makeWaterfall(paper, inkMid, zTop, zBot) {
  const FH = 320;
  const geo = new THREE.PlaneGeometry(46, FH, 6 * HQ.geomK, 22 * HQ.geomK);
  const pos = geo.getAttribute('position');
  const slope = zBot - zTop;
  for (let i = 0; i < pos.count; i++) {
    const k = (pos.getY(i) + FH / 2) / FH;     // 0 底 → 1 顶
    // 沿崖壁向外倾泻：底部更靠前，正好贴着略外扩的山壁
    pos.setZ(i, (1 - k) * slope + Math.sin(k * 8.0) * 2.0);
  }
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    vertexShader: FALL_VERT,
    fragmentShader: FALL_FRAG,
    uniforms: {
      uPaper:  { value: paper },
      uInkMid: { value: inkMid },
      uTime:   { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(ANCHOR.fall[0], ANCHOR.fall[1], zTop);
  mesh.renderOrder = 1;   // 在山之后、云之前 → 下端自然没入云海
  return { mesh, mat };
}

/* ---------- 入口 ---------- */
export function createDetails(paper, inkDeep, inkMid, mountainMesh, opts = {}) {
  const group = new THREE.Group();
  const mats = [];

  /*
   * 落地：山是程序化生成的，手填 y 必错。
   * 从正上方打一条射线，取最高的交点作为该处的山面高度。
   */
  const ray = new THREE.Raycaster();
  const DOWN = new THREE.Vector3(0, -1, 0);
  const INTO = new THREE.Vector3(0, 0, -1);
  const ORIGIN = new THREE.Vector3();
  function groundY(x, z) {
    if (!mountainMesh) return null;
    ORIGIN.set(x, 3000, z);
    ray.set(ORIGIN, DOWN);
    const hits = ray.intersectObject(mountainMesh, false);
    if (!hits.length) return null;
    let best = -Infinity;
    for (const h of hits) if (h.point.y > best) best = h.point.y;
    return best;
  }
  // 沿 -z 打射线，取山面最外（z 最大）的交点
  function surfaceZ(x, y) {
    if (!mountainMesh) return null;
    ORIGIN.set(x, y, 3000);
    ray.set(ORIGIN, INTO);
    const hits = ray.intersectObject(mountainMesh, false);
    if (!hits.length) return null;
    let best = -Infinity;
    for (const h of hits) if (h.point.z > best) best = h.point.z;
    return best;
  }

  /* 沿方位角 θ 从山心向外打射线，取最近的正交点 = 主峰该方向的崖面半径。
   * 绕山栈道必须用它：surfaceZ 沿 -z 单向打，x 一过山轴就取到山背面，
   * 路板会横穿山体（第二版栈道那几条乱线就是这么来的）。
   * 取最近而不是最远 —— 最远会打到外围的从峰上去。 */
  const ORIGIN_R = new THREE.Vector3();
  const DIR_R = new THREE.Vector3();
  function surfaceR(theta, y) {
    if (!mountainMesh) return null;
    ORIGIN_R.set(0, y, 0);
    DIR_R.set(Math.cos(theta), 0, Math.sin(theta));
    ray.set(ORIGIN_R, DIR_R);
    const hits = ray.intersectObject(mountainMesh, false);
    if (!hits.length) return null;
    let best = Infinity;
    for (const h of hits) {
      const d = h.point.x * DIR_R.x + h.point.z * DIR_R.z;   // 沿方向的投影
      if (d > 0.5 && d < best) best = d;
    }
    return best === Infinity ? null : best;
  }
  // 落到山面并嵌入 2 单位。落地失败 → 返回 null，调用处跳过。
  // 旧版回退锚点 y 是所有「悬空树 / 悬空石」的根源：锚点只是手填的估计值，
  // 当它落在峰体轮廓之外时，它不代表任何地面。宁可少一棵树，不能悬空。
  const place = a => {
    const y = groundY(a[0], a[2]);
    return y === null ? null : [a[0], y - 2, a[2]];
  };

  // 两枚材质：焦墨勾线件 + 留白件（屋面 / 台面）。详见 arch.js 的双缓冲说明。
  const ink = createArchMaterial(paper, inkDeep, inkMid, 0.26, 0);
  const pale = createArchMaterial(paper, inkDeep, inkMid, 0.26, 1);
  mats.push(ink, pale);

  // 瀑布两端各自贴壁：山壁自下而上收窄，用两条射线定出倾角
  // 外推量要够：山壁是凸的，等距偏移会让水帘中段陷进山里
  const zTop = (surfaceZ(ANCHOR.fall[0], ANCHOR.fall[1] + 160) ?? 250) + 30;
  const zBot = (surfaceZ(ANCHOR.fall[0], ANCHOR.fall[1] - 160) ?? 330) + 78;

  const B = new Builder();
  // 主峰顶已改为天湖 / 神树，顶松跳过（否则会落进湖里）
  if (!opts.skipTopPine) {
    const p = place(ANCHOR.pineMain);
    if (p) buildPine(B, p, 1.00, 11);
  }
  {
    const p = place(ANCHOR.pineFar);
    if (p) buildPine(B, p, 0.56, 23);
  }
  // 右峰那棵（pineRight）已删：它落在右峰轮廓外，射线打空后悬在两峰之间。
  // 不再补种 —— 点景的任务是「点」，不是「填满」。

  /* 亭：主峰正面偏右崖壁的悬挑石台。
   * 旧位置 [224,560,33] 落在副峰半山背面，正面只露出半个檐角 —— 用户说的
   * 「亭子在背面」就是它。这里改成「崖壁 + 悬挑台」：台面由射线定 z，
   * 必然在正面可见；台裙倒锥扎进山体，亭子既不会浮空，也不会被峰体吃掉。 */
  /* landmarks：可点击的建筑热点，供 vista / p1 的功能面板使用。
   * 坐标都是运行时由射线实测出来的，不能写死 —— 与「悬空树」同一个教训。 */
  const landmarks = [];

  const PAV = ANCHOR.pavilion;
  const pavZ = surfaceZ(PAV[0], PAV[1]);
  if (pavZ !== null) {
    const ledge = [PAV[0], PAV[1], pavZ + 14];
    buildLedge(B, ledge, 96, 68, 1.0);
    // 1.15 是「远景可辨」的下限：主峰 1200m、画面约 440px，
    // 0.88 的亭子只有 19px，加上 Kuwahara 一糊就只剩一个黑点。
    // 台明改焦墨：白方台 + 深灰圆台，两层留白不再糊成一块白饼（§18 遗留）。
    buildPavilion(B, [ledge[0], ledge[1] + 1, ledge[2]], 1.15, { basePale: false });
    landmarks.push({
      id: 'pavilion', name: '听 涛 亭',
      desc: '悬于主峰正面崖台，可俯云海、听瀑声。亭中悬竹简一编，可题一句。',
      pos: new THREE.Vector3(ledge[0], ledge[1] + 40, ledge[2]),
      action: 'board',
    });
  }

  const plank = buildPlankRoad(B, surfaceR);

  /* 栈道两端：左端洞府（入山口），右端观瀑台（正对主峰长瀑）。
   * 三段折线接续后动线是「进洞府 → 沿崖平走 → 蹬道 → 出观瀑台」。 */
  if (plank) {
    const { head, tail } = plank;
    const y0 = head.y, y1 = tail.y;
    buildCaveGate(B, [head.x, y0 + 3, head.z + 11], 1.3);
    landmarks.push({
      id: 'cave', name: '洞 府 石 门',
      desc: '栈道起点。门内立一方碑拓，可供入山者题名签到。',
      pos: new THREE.Vector3(head.x, y0 + 34, head.z + 11),
      action: 'sign',
    });

    // 观瀑台：薄台 + 吊脚斜撑 + 矮栏 + 灯柱。
    // 原先用 buildTerrace（自带 44m 倒锥台裙 + 牌坊 + 断桥），
    // 在主峰正面糊成一个深色方块 —— 平台不需要那么多构件，它需要「空」。
    const deck = [tail.x + 6, y1 + 4, tail.z + 26];
    buildLedge(B, deck, 64, 50, 1.0);
    seg(B, [deck[0] - 19, deck[1], deck[2] + 11],
           [deck[0] - 19, deck[1] + 18, deck[2] + 11], 1.5, 1.2, 4);
    B.add(new THREE.BoxGeometry(6, 6, 6),
          M([deck[0] - 19, deck[1] + 21, deck[2] + 11]));
    landmarks.push({
      id: 'terrace', name: '观 瀑 台',
      desc: '栈道尽头，正对豁口长瀑。由此可择「在此处俯览」细看天湖与神树。',
      pos: new THREE.Vector3(deck[0], deck[1] + 26, deck[2]),
      action: 'summit',
    });
  }

  // buildBirds 已停用：静态鸟是烘进合并网格的，飞不起来。
  // 现在由 birds.js 生成可动的鸟群（随机航线 + 扇翅 + 天气联动）。
  buildFallMouth(B, zTop);

  const solid = new THREE.Mesh(B.geometry(false), ink);
  solid.layers.enable(1);          // 参与法线通道 → 描边勾出松针、飞檐、栏杆
  group.add(solid);

  // 留白件单独一片：屋顶 / 台面在深墨山体前是唯一的「白」
  const paleMesh = new THREE.Mesh(B.geometry(true), pale);
  paleMesh.layers.enable(1);
  group.add(paleMesh);

  /* 悬空巨剑：主峰右侧的次峰。
   * 次峰 = DEFAULT_PEAKS 的「主峰副峰」(x=1.10, z=0.38)，baseR=215
   * → 世界坐标约 (236, 82)。峰顶高度没有解析解，5×5 采样取最高点 ——
   * 与浮山建筑同一套做法；手填 y 一定会把剑挂在山肩的空气里。
   * 剑必须是独立的 Group（不能烘进 B）：它要浮动，静态网格做不到。
   */
  let sword = null;
  {
    const CX = 236, CZ = 82;
    let pk = null;
    // 9×9 / 步长 30（覆盖 ±120）。5×5 / ±52 只能抓到山肩 ——
    // 副峰真实峰顶是偏心的，抓到 752 而不是 850+，
    // 剑就悬在峰顶上方一百米，读作「浮在天上」而不是「悬在峰顶」。
    for (let ix = -4; ix <= 4; ix++) {
      for (let iz = -4; iz <= 4; iz++) {
        const x = CX + ix * 30, z = CZ + iz * 30;
        const y = groundY(x, z);
        if (y !== null && (!pk || y > pk.y)) pk = { x, y, z };
      }
    }

    if (pk) {
      const g = new THREE.Group();
      const SB = new Builder();
      buildSword(SB, [0, 0, 0], 1.3);      // 局部坐标：剑尖在原点

      // 剑身单独一枚留白材质：掺墨 0.46 → 0.50（§19 遗留的折中值）。
      // 低于 0.46 在纸色天空前会「消失成一条白线」，只剩描边像白十字架；
      // 高到 0.52 就太铁、失了白刃的仙气。0.50 两头都站得住。
      const swordPale = createArchMaterial(paper, inkDeep, inkMid, 0.26, 1, 0.50);
      mats.push(swordPale);

      const sDark = new THREE.Mesh(SB.geometry(false), ink);
      const sPale = new THREE.Mesh(SB.geometry(true), swordPale);
      sDark.layers.enable(1);
      sPale.layers.enable(1);
      g.add(sDark, sPale);

      // 剑尖离峰顶 20m：再高就「飘在天上」，再低就戳进岩石变成「插着」。
      const baseY = pk.y + 20;
      // 左移 12m：右缘让开中间那座小浮山（其左缘 x≈278），
      // 否则远景里剑像是「挂在浮山上的挂饰」。
      g.position.set(pk.x - 12, baseY, pk.z);
      // 剑身必须垂直：只留偏航露出剑面，去掉 10° 侧倾（用户：悬浮剑也是斜的）。
      g.rotation.set(0, -0.34, 0);
      group.add(g);

      /* 剑气：一圈缓慢呼吸的冷青光环（§19 遗留）。
       * 不做成 group 的子物体 —— group 自带偏航 / 侧倾，子平面会跟着歪；
       * 也不进 layer 1：光环被描边勾一圈就成「铁圈」了。
       * 与剑平级挂在 details.group，位置每帧同步、朝向由 vista 写入相机四元数。 */
      const auraMat = new THREE.ShaderMaterial({
        vertexShader: /* glsl */`
          varying vec2 vUv;
          void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
        fragmentShader: /* glsl */`
          uniform vec3  uPaper;
          uniform vec3  uInkMid;
          uniform vec3  uGold;
          uniform float uTime;
          uniform float uOpacity;
          uniform float uNight;
          varying vec2 vUv;
          void main(){
            vec2 q = (vUv - 0.5) * 2.0;
            float r = length(q);
            float ang = atan(q.y, q.x);
            float breath = 0.5 + 0.5 * sin(uTime * 0.75);

            /* §25：用户「神剑的光环也可以再明显一点」。
             * 旧版只有一圈高斯环 + 一点柔光，峰值 ~0.55，
             * 在白纸天空前只剩一道极淡的灰圈。这里改成双环 + 八芒：
             *   内环锐利（剑气边界，器物感）、外环反相位淡出（气在散）、
             *   八道短芒只在外环附近，避免和神树那套「无方向弥散光」撞。 */
            float r1 = 0.34 + breath * 0.045;
            float ring1 = 1.0 - smoothstep(0.016, 0.054, abs(r - r1));

            float r2 = 0.58 + (1.0 - breath) * 0.055;
            float ring2 = (1.0 - smoothstep(0.014, 0.048, abs(r - r2))) * 0.70;

            float rays = pow(0.5 + 0.5 * cos(ang * 8.0 + uTime * 0.22), 5.0)
                       * (1.0 - smoothstep(0.30, 0.86, r)) * 0.58;

            float core  = exp(-r * r * 5.0) * 0.44;
            float bloom = exp(-abs(r - r1) * 12.0) * 0.24
                        + exp(-abs(r - r2) * 10.0) * 0.15;

            float a = (ring1 * 0.96 + ring2 * 0.66 + rays + core + bloom) * uOpacity
                    * (1.0 - smoothstep(0.90, 1.0, r));
            // 白天用深墨青（白纸上深色最显），夜里转暖金（冷青纸上亮色最显）
            vec3 dayC = mix(mix(uInkMid, uPaper, 0.30), uGold, 0.16);
            vec3 col = mix(dayC, uGold, uNight * 0.88);
            col = mix(col, vec3(1.0), pow(max(ring1, ring2), 3.0) * 0.20);
            gl_FragColor = vec4(col, clamp(a, 0.0, 0.95));
          }`,
        uniforms: {
          uPaper:   { value: paper },
          uInkMid:  { value: inkMid },
          uGold:    { value: new THREE.Color('#F3D693') },
          uTime:    { value: 0 },
          uOpacity: { value: 1.0 },
          uNight:   { value: 0 },
        },
        transparent: true,
        depthWrite: false,
        depthTest: false,       // 灵气覆在画面上，不与山体做深度争抢
        side: THREE.DoubleSide,
      });
      mats.push(auraMat);       // 进 mats → apply 改色 / update 驱动 uTime
      const halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), auraMat);
      halo.scale.setScalar(305);
      halo.renderOrder = 4;
      halo.position.set(g.position.x, g.position.y + 90, g.position.z);
      group.add(halo);

      landmarks.push({
        id: 'sword', name: '镇 山 古 剑',
        desc: '悬于次峰顶，剑气成环，将落未落。传为前人镇山所留。',
        pos: new THREE.Vector3(g.position.x, g.position.y + 90, g.position.z),
        action: 'about',
      });

      sword = {
        group: g,
        peak: pk,
        halo,
        update(t) {
          // 只浮动 + 微摆，绝不自转：自转到剑面侧对相机时，
          // 远景里会缩成一条竖线，「悬剑」就没了。
          g.position.y = baseY + Math.sin(t * 0.52) * 5.0;
          // 只上下浮动；侧倾幅度压到 0.5° 以内，看起来仍是笔直悬着
          g.rotation.z = Math.sin(t * 0.33) * 0.008;
          halo.position.set(g.position.x, g.position.y + 90, g.position.z);
        },
      };
    }
  }

  const wf = makeWaterfall(paper, inkMid, zTop, zBot);
  group.add(wf.mesh);              // 瀑布是留白，不进 layer 1，不描边
  mats.push(wf.mat);

  // 山腰瀑的水沫：落差 320m，速度略快于主峰长瀑
  const wfPart = createFallParticles({
    paper, inkDeep, inkMid,
    top: new THREE.Vector3(ANCHOR.fall[0], ANCHOR.fall[1] + 158, zTop + 4),
    bot: new THREE.Vector3(ANCHOR.fall[0], ANCHOR.fall[1] - 158, zBot - 4),
    width: 22, count: Math.round(520 * HQ.densityK), seed: 12.3, speed: 0.30, size: 6, opacity: 0.60,
  });
  group.add(wfPart.points);
  mats.push(wfPart.mat);

  return {
    group,
    mats,
    sword,
    landmarks,          // 建筑热点（亭 / 洞府 / 观瀑台 / 剑）
    waterfallMat: wf.mat,
    triangles: B.triangles,
  };
}
