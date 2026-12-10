import { HQ } from './hq.js';
import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';

/*
 * 路线 B（第六版）：群峰 + 高耸主峰 + 顶湖盆
 *
 * 相对第五版的改动（2026-11-25，用户选「shot13 的景 + 路线 B 的笔」）：
 *  - rings 8 → 14：R=318 时一块面从 250m 缩到 140m，才像斧劈皴而不是切割水晶
 *  - 峰表扩为 9 座并拉开 z，恢复 shot13 的「群峰涌起」构图
 *  - 主峰 noCap：顶环不封盖，留出平台给天湖 / 神树（summit.js）
 *  - 材质可被外部用 inkDeep / inkMid 整体调淡 → 远峰靠「墨阶分层」而非雾分层
 */

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

/* ---------- 材质 ---------- */
const ROCK_VERT = /* glsl */`
attribute float aInk;
attribute float aSeed;
varying vec3  vNormalW;
varying vec3  vWorld;
varying float vH;
varying float vInk;
varying float vSeed;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vH = wp.y;
  vInk = aInk;
  vSeed = aSeed;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const ROCK_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uFogDensity;
uniform float uHeightFog;
uniform float uMountainH;
uniform float uLayerH;

varying vec3  vNormalW;
varying vec3  vWorld;
varying float vH;
varying float vInk;
varying float vSeed;

void main(){
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));
  ndl = clamp(ndl * 1.22, -1.0, 1.0);

  // 墨色必须由「连续噪声」主导，不能由「逐面随机」主导。
  // 旧版每块 quad 一个随机 aInk（权重 0.34），在 56 段细分下相邻面直接跳档，
  // 硬边沿着 quad 勾出一片四边形网格 —— 这就是用户说的「四边形边框」。
  // 悬浮山没有这个问题：它靠连续 fbm 定墨、法线又是平滑的。
  float blot = fbm3(vec3(vWorld.x * 0.009, vWorld.y * 0.005, vWorld.z * 0.009), 3);
  // 逐面随机彻底去掉：只要权重还剩 0.10，在四档过渡带（宽 0.24）里
  // 就能造出 ~25% 的亮度差 —— 那正是「四边形边框」的最后一层。
  // 悬浮山完全没有逐面随机，墨色全部来自连续 fbm；这里对齐它。
  ndl += blot * 0.34 - 0.06;

  // 四档，但过渡带比上一版收窄（0.24 → 0.16 左右）。
  // 用户明确「喜欢悬浮山的外观」：悬浮山的墨阶几乎硬切（带宽 0.06），
  // 黑白块面拉得很开；主峰之前为了躲「四边形边框」把带宽放到 0.24，
  // 结果整座山糊成一块灰模。现在边框已经靠「去逐面随机 + 平滑法线」根治，
  // 带宽可以收回一半 —— 对比回来，边框不会回来。
  vec3 c0 = uInkDeep;
  vec3 c1 = mix(uInkDeep, uInkMid, 0.52);
  vec3 c2 = uInkMid;
  // 0.48 太亮：后期还有一道 (col-0.5)*1.20 的对比拉伸，
  // 亮面一旦越过 0.917 就被 clip 成纯白平台，山体上出现一片片
  // 边缘生硬的「撕纸白斑」。0.36 既保住块面对比，又不会被拉爆。
  vec3 c3 = mix(uInkMid, uPaper, 0.36);
  vec3 col = c0;
  col = mix(col, c1, smoothstep(-0.40, -0.26, ndl));
  col = mix(col, c2, smoothstep(-0.04,  0.12, ndl));
  col = mix(col, c3, smoothstep( 0.36,  0.58, ndl));

  col *= 1.0 + blot * 0.10;

  // 披麻皴：纵向拉长的粗笔痕，与悬浮山同一套频率与幅度。
  // 采样坐标绝不能加 vSeed：那是「逐三角形」的随机数，
  // 加进 fbm 后每个 quad 的笔触图案互不相关，边上立刻出现四边形色块。
  // 悬浮山的笔触只依赖世界坐标，所以它是连续的 —— 这里必须一样。
  float brush = fbm3(vec3(vWorld.x * 0.080,
                          vWorld.y * 0.0082,
                          vWorld.z * 0.080), 4);
  col *= 0.74 + smoothstep(-0.34, 0.50, brush) * 0.53;

  // 层理裂纹：横向断续墨痕（用噪声打断，不能成为等高线）
  float band = fract(vH / uLayerH);
  float bandD = min(band, 1.0 - band);
  float crackMask = fbm3(vec3(vWorld.x * 0.048, vWorld.z * 0.048, 11.0), 3);
  float crack = (1.0 - smoothstep(0.0, 0.024, bandD))
              * smoothstep(-0.34, 0.18, crackMask);
  crack *= 1.0 - smoothstep(0.60, 0.95, vH / uMountainH) * 0.7;
  col = mix(col, uInkDeep, crack * 0.20);

  // 山脚积墨
  float foot = 1.0 - smoothstep(-100.0, uMountainH * 0.52, vH);
  col = mix(col, uInkDeep, foot * 0.52);

  // 高处受光留白（亮脊）：面积必须小，否则整座山顶是一片白纸
  float crest = smoothstep(uMountainH * 0.74, uMountainH * 0.99, vH)
              * smoothstep(0.62, 0.94, ndl);
  col = mix(col, uPaper, crest * 0.30);

  // 日照 / 月光染色：只染受光面，且只在霞光强的时刻。
  // 这一层是「光落在纸上」，不是给山加高光，所以必须是 mix 而非 add。
  float lit = smoothstep(-0.05, 0.85, ndl);
  float towardSun = smoothstep(-0.30, 0.90, dot(N, normalize(uSunDir)));
  col = mix(col, uSunColor, lit * towardSun * uGlow * 0.24);

  // 纸色雾（弱）
  float dist = length(vWorld - cameraPosition);
  float fogD = 1.0 - exp(-pow(dist * uFogDensity, 1.55));
  // 云断山：山脚不该「站在云上」，而该「没入云中」。
  // 这不是雾，是国画的断法 —— 山腰以下直接交还给纸，让云去接。
  // 只靠云盘去遮永远遮不住：云盘是水平面，山脚是竖直面，两者正交。
  // 断山范围收到 300m、强度 0.90 → 0.70：再强就把整截山脚交还给纸，
  // 山会读成「浮在云上的锥子」，连山脚积墨都留不住。
  // 云线还必须参差：等高线式的水平切断会让整排山脚齐平，画面立刻读成
  // 「山立在水面上」。用世界 xz 的低频噪声抖动云线高度 ±150m。
  float hj = vH + fbm3(vec3(vWorld.x * 0.0045, 0.0, vWorld.z * 0.0045), 2) * 150.0;
  float fogH = (1.0 - smoothstep(30.0, 300.0, hj)) * uHeightFog * 0.78;
  // 山根：每座山脚下都有一段 420m 的缩口锥（沉进云海用的）。
  // 云是三层的半透明面，遮不严 —— 御风俯视时，那些锥体的尖角会从云里
  // 透出来，被 normal 通道勾成一排倒三角，读作「云下藏着一排纸片」。
  // 这里把 vH < 60 的部分直接交还纸色（不是雾，是国画的「断」），
  // 锥体彻底消失，山才是「没入云中」而不是「浮在云上」。
  float fogLow = 1.0 - smoothstep(-140.0, 60.0, vH);
  float fog = clamp(max(max(fogD, fogH), fogLow * 0.99), 0.0, 0.995);
  col = mix(col, uPaper, fog);

  gl_FragColor = vec4(col, 1.0);
}
`;

/* ---------- 单个峰 ---------- */
function buildPeak(P, N, INK, SEED, rng, o) {
  const {
    cx, cz, h, baseR,
    baseY = -110,
    levels = 9 * HQ.geomK,
    rings = 14 * HQ.ringsK,
    noCap = false,
    inkBias = 0,
  } = o;

  const squat = Math.min(1, h / 900);
  // 高耸感 = 高宽比，不是绝对高度。原来底半径 318 : 高 1100 ≈ 1:3.5，
  // 再乘以 0.42 的顶半径，剪影就是一块平顶石墩，怎么调光都「墩」而不「峰」。
  // 但主峰要装天湖，顶面必须留得下水面 —— 单独给 topKeep 覆写。
  const topKeep = o.topKeep ?? (0.20 + 0.10 * (1 - squat));
  const profile = t => topKeep + (1 - topKeep) * Math.pow(1 - t, 0.62);

  const A1 = 0.20 + rng() * 0.14, PH1 = rng() * 6.28318;
  const A2 = 0.11 + rng() * 0.09, PH2 = rng() * 6.28318;
  const A3 = 0.07 + rng() * 0.07, PH3 = rng() * 6.28318;

  const gullies = [];
  const gCount = 2 + Math.floor(rng() * 2);
  const gPhase = rng() * 6.28318;
  for (let i = 0; i < gCount; i++) {
    gullies.push({
      a: gPhase + (i / gCount) * 6.28318 + (rng() - 0.5) * 0.55,
      w: 0.14 + rng() * 0.10,
      d: 0.085 + rng() * 0.065,
    });
  }

  const radiusAt = (theta, t) => {
    const lobes = 1.0
      + A1 * (0.34 + 0.66 * (1 - t)) * Math.cos(theta + PH1)
      + A2 * Math.cos(2 * theta + PH2)
      + A3 * Math.cos(3 * theta + PH3);
    let g = 0;
    for (const G of gullies) {
      let d = theta - G.a;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      g += G.d * Math.exp(-(d * d) / (2 * G.w * G.w));
    }
    g *= 1 - 0.55 * Math.pow(t, 2.1);
    return baseR * profile(t) * lobes * Math.max(0.60, 1 - g);
  };

  const ringList = [];
  let accY = 0;
  for (let l = 0; l <= levels; l++) {
    ringList.push({
      y: accY,
      t: l / levels,
      jitter: Array.from({ length: rings }, () => 0.86 + rng() * 0.28),
      sag: Array.from({ length: rings }, () => (rng() - 0.5) * 0.5),
      phase: (rng() - 0.5) * 0.16,
    });
    accY += (1 / levels) * (0.80 + rng() * 0.40);
  }
  const kY = h / accY;
  for (const R of ringList) R.y = R.y * kY + baseY;

  // 山脚缩口锥沉入云海，不用封底
  ringList.unshift({
    y: ringList[0].y - 420,
    t: 0, scale: 0.035,
    jitter: Array.from({ length: rings }, () => 1),
    sag: Array.from({ length: rings }, () => 0),
    phase: 0,
  });

  const pt = (R, i) => {
    const a = (i / rings) * 6.28318 + R.phase;
    const rr = radiusAt(a, R.t) * R.jitter[i] * (R.scale ?? 1);
    return [
      cx + Math.cos(a) * rr,
      R.y + R.sag[i] * (h / levels) * 0.10,
      cz + Math.sin(a) * rr * 0.94,
    ];
  };

  const pushTri = (a, b, c, ctr, ink, sd) => {
    let nv = norm(cross(sub(b, a), sub(c, a)));
    const mid = [
      (a[0] + b[0] + c[0]) / 3,
      (a[1] + b[1] + c[1]) / 3,
      (a[2] + b[2] + c[2]) / 3,
    ];
    if (dot(nv, sub(mid, ctr)) < 0) {
      const t = b; b = c; c = t;
      nv = [-nv[0], -nv[1], -nv[2]];
    }
    for (const p of [a, b, c]) {
      P.push(p[0], p[1], p[2]);
      N.push(nv[0], nv[1], nv[2]);
      INK.push(Math.min(1, Math.max(0, ink + inkBias)));
      SEED.push(sd);
    }
  };

  for (let l = 0; l < ringList.length - 1; l++) {
    const A = ringList[l], B = ringList[l + 1];
    const ctr = [cx, (A.y + B.y) / 2, cz];
    for (let i = 0; i < rings; i++) {
      const j = (i + 1) % rings;
      const a = pt(A, i), b = pt(A, j), c = pt(B, j), d = pt(B, i);
      const ink = rng();
      const sd = rng() * 100;
      pushTri(a, b, c, ctr, ink, sd);
      pushTri(a, c, d, ctr, ink, sd);
    }
  }

  const top = ringList[ringList.length - 1];
  let tcx = 0, tcz = 0, topR = 0;
  for (let i = 0; i < rings; i++) {
    const p = pt(top, i);
    tcx += p[0] / rings;
    tcz += p[2] / rings;
    topR += Math.hypot(p[0] - cx, p[2] - cz) / rings;
  }

  if (!noCap) {
    // 峰尖必须垂直向上。旧版把锥尖统一推到 (+0.24R, -0.16R)，
    // 九座峰（含远峰丛）一起朝同一个方向歪 —— 就是用户说的「所有尖端都偏向一边」。
    // 现在只留每座峰各自方向、幅度 <3.5% 底半径的随机微偏：有自然感，但不同向。
    const leanA = rng() * 6.28318;
    const leanR = baseR * 0.035 * rng();
    const capC = [
      tcx + Math.cos(leanA) * leanR,
      top.y + h * 0.070,
      tcz + Math.sin(leanA) * leanR,
    ];
    for (let i = 0; i < rings; i++) {
      const j = (i + 1) % rings;
      pushTri(capC, pt(top, i), pt(top, j), [tcx, top.y - 20, tcz], rng(), rng() * 100);
    }
    return { x: tcx, y: capC[1], z: tcz, r: topR, ringY: top.y };
  }

  // noCap：顶环敞口，湖面 / 环脊由 summit.js 盖上来
  return { x: tcx, y: top.y, z: tcz, r: topR, ringY: top.y };
}

/* ---------- 默认峰表：恢复 shot13 的群峰涌起 ---------- */
// x 以 baseR 为单位。baseR 从 318 收到 172 后，x 系数同时放大约 1.9 倍，
// 否则群峰会挤成一坨 —— 世界坐标的展开幅度必须保持，变小的只是每座山的体量。
const DEFAULT_PEAKS = [
  { x: 0.00,  z: 0.00,  h: 1.00, r: 1.00, seed: 1,  levels: 18 * HQ.geomK, noCap: true, topKeep: 0.44 }, // 主峰（顶湖）
  { x: 1.10,  z: 0.38,  h: 0.74, r: 0.62, seed: 5,  levels: 14 * HQ.geomK },             // 主峰副峰
  { x: -2.72, z: -0.46, h: 0.50, r: 0.74, seed: 2,  levels: 13 * HQ.geomK },             // 左峰
  { x: 2.64,  z: -0.76, h: 0.60, r: 0.80, seed: 3,  levels: 13 * HQ.geomK },             // 右峰
  { x: -1.96, z: -1.76, h: 0.42, r: 0.56, seed: 4,  levels: 12 * HQ.geomK },             // 前左低峰
  { x: -4.22, z: -2.78, h: 0.56, r: 0.64, seed: 8,  levels: 11 * HQ.geomK },             // 左后远峰
  { x: 3.94,  z: -3.26, h: 0.64, r: 0.72, seed: 9,  levels: 11 * HQ.geomK },             // 右后远峰
  { x: -3.74, z: 1.30,  h: 0.32, r: 0.52, seed: 10, levels: 10 * HQ.geomK },             // 左前低峰
  { x: 4.32,  z: 0.86,  h: 0.38, r: 0.58, seed: 11, levels: 10 * HQ.geomK },             // 右前低峰
];

/**
 * @param {object} opts
 *  height / baseR / peaks / rings / inkDeep / inkMid / fogDensity / heightFog
 * @returns { mesh, mat, basin, triangles }
 *  basin = 主峰顶环的 { x, y, z, r }，供 summit.js 建天湖与神树
 */
export function createMountain(opts = {}) {
  const H = opts.height ?? 1200;
  // 底半径必须远小于高度，否则「群峰」永远读作「石墩」。
  // 但也不能太小：172 时高宽比 7.3，读作「石笋 / 筷子」。
  // 215 ≈ 1:5.6，是张家界那种「柱」而不「针」的比例。
  const R = opts.baseR ?? 215;
  // 径向 14 段在 baseR=318 时每块面 143m 宽，平面着色后就是切割钻石。
  // 56 段 → 24m 一块，才轮到「皴」出场。
  const RINGS = opts.rings ?? Math.round(56 * HQ.ringsK);
  const peaks = opts.peaks ?? DEFAULT_PEAKS;

  const P = [], N = [], INK = [], SEED = [];
  let basin = null;

  for (const pk of peaks) {
    const rng = rngFrom(20261124 + pk.seed * 7919);
    const info = buildPeak(P, N, INK, SEED, rng, {
      cx: pk.x * R,
      cz: pk.z * R,
      h: H * pk.h,
      baseR: R * pk.r,
      levels: pk.levels ?? 9,
      rings: RINGS,
      topKeep: pk.topKeep,
      baseY: opts.baseY ?? -110,
      noCap: !!pk.noCap,
      inkBias: pk.inkBias ?? opts.inkBias ?? 0,
    });
    if (pk.noCap) {
      basin = info;
      // 把这些一并带出去：summit.js 必须按「真实的外扩轮廓」放瀑布，
      // 只给顶半径的话，瀑底会按顶半径算，整条下段直接埋进山体。
      basin.baseR = R * pk.r;
      basin.baseY = opts.baseY ?? -110;
      basin.height = H * pk.h;
      basin.topKeep = pk.topKeep ?? (0.20 + 0.10 * (1 - Math.min(1, (H * pk.h) / 900)));
    }
  }

  /* 平滑法线：同一位置的顶点共享平均法线。
   * 悬浮山是 CylinderGeometry + computeVertexNormals()，法线连续，墨阶过渡自然；
   * 山峰是逐三角形平面法线，相邻 quad 差十几度 —— 在法线通道里就是一张
   * 四边形网格，描边会顺着它把每一块面勾出来。几何（峰丛 / 沟壑）不动，
   * 只把法线抹平，两个模块的笔法才对齐。 */
  {
    const keyOf = (x, y, z) => `${Math.round(x * 100)},${Math.round(y * 100)},${Math.round(z * 100)}`;
    const acc = new Map();
    const nv = P.length / 3;
    for (let i = 0; i < nv; i++) {
      const k = keyOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]);
      let a = acc.get(k);
      if (!a) { a = [0, 0, 0]; acc.set(k, a); }
      a[0] += N[i * 3]; a[1] += N[i * 3 + 1]; a[2] += N[i * 3 + 2];
    }
    for (let i = 0; i < nv; i++) {
      const a = acc.get(keyOf(P[i * 3], P[i * 3 + 1], P[i * 3 + 2]));
      const l = Math.hypot(a[0], a[1], a[2]) || 1;
      N[i * 3] = a[0] / l; N[i * 3 + 1] = a[1] / l; N[i * 3 + 2] = a[2] / l;
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
  geo.setAttribute('aInk', new THREE.Float32BufferAttribute(INK, 1));
  geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(SEED, 1));
  geo.computeBoundingSphere();

  const mat = new THREE.ShaderMaterial({
    vertexShader: ROCK_VERT,
    fragmentShader: ROCK_FRAG,
    uniforms: {
      uPaper:      { value: new THREE.Color('#F8F6EF') },
      uInkDeep:    { value: opts.inkDeep ? opts.inkDeep.clone() : new THREE.Color('#24241F') },
      uInkMid:     { value: opts.inkMid  ? opts.inkMid.clone()  : new THREE.Color('#5A584F') },
      uLightDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:     { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor:   { value: new THREE.Color('#E9CE96') },
      uGlow:       { value: 0.0 },
      uFogDensity: { value: opts.fogDensity ?? 0.00018 },
      uHeightFog:  { value: opts.heightFog ?? 0.90 },
      uMountainH:  { value: H },
      uLayerH:     { value: H / 17 },
    },
    side: THREE.DoubleSide,
  });
  mat.userData.fogBase = opts.fogDensity ?? 0.00018;
  mat.userData.heightFogBase = opts.heightFog ?? 0.90;

  const mesh = new THREE.Mesh(geo, mat);
  mesh.layers.enable(1);
  mesh.userData.mat = mat;
  return { mesh, mat, basin, triangles: P.length / 9 };
}
