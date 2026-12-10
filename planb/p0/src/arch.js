import { HQ } from './hq.js';
import * as THREE from 'three';

/*
 * 建筑生成器：主峰点景与悬浮山共用同一套「笔法 + 几何工具」
 *
 * 为什么要单独抽一个模块：
 * 用户要求每座悬浮山各放一座形态不同的建筑。如果浮山建筑另写一套几何，
 * 就会和主峰的亭子出现两种比例、两种飞檐、两种墨色 —— 远景一眼能看出「拼贴」。
 * 所以这里统一提供：
 *   - 焦墨材质（点景与浮山建筑共用，霞染 / 雾 / 受光一致）
 *   - 折线柱 seg()、矩阵 M()、几何烘焙 Builder
 *   - 参数化飞檐 eave()：方亭用 sides=4、八角楼阁用 sides=8
 *   - 五种形态：四角亭 / 多层楼阁 / 开放观景台 / 洞府石门 / 石灯神龛
 *   - 悬挑石台 buildLedge()：把建筑从崖壁上「托」出来，避免浮空
 */

/* ---------- 工具 ---------- */
export function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function M(pos, scl = [1, 1, 1], eu = [0, 0, 0]) {
  return new THREE.Matrix4().compose(
    new THREE.Vector3(pos[0], pos[1], pos[2]),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(eu[0], eu[1], eu[2])),
    new THREE.Vector3(scl[0], scl[1], scl[2])
  );
}

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a, b) => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const norm = a => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

// 把任意标准几何体烘焙进共享 BufferGeometry。双缓冲：
//   dark = 柱 / 栏 / 檐口 / 脊线（焦墨勾线）
//   pale = 屋面 / 台面 / 石基（留白）
// 国画里的建筑是界画：白墙素瓦 + 焦墨勾边。整栋都用焦墨压在山体前，
// 远景里就是一团黑斑 —— 这是「看不清是亭子」的根因，不是尺寸问题。
export class Builder {
  constructor() {
    this.P = []; this.N = [];      // 焦墨件
    this.LP = []; this.LN = [];    // 留白件
  }

  tri(a, b, c, pale = false) {
    const n = norm(cross(sub(b, a), sub(c, a)));
    const P = pale ? this.LP : this.P;
    const Nn = pale ? this.LN : this.N;
    for (const p of [a, b, c]) {
      P.push(p[0], p[1], p[2]);
      Nn.push(n[0], n[1], n[2]);
    }
  }

  add(geo, mat, pale = false) {
    const g = geo.index ? geo.toNonIndexed() : geo;
    const pos = g.getAttribute('position');
    const nrm = g.getAttribute('normal');
    const nm = new THREE.Matrix3().getNormalMatrix(mat);
    const v = new THREE.Vector3(), n = new THREE.Vector3();
    const P = pale ? this.LP : this.P;
    const Nn = pale ? this.LN : this.N;
    for (let i = 0; i < pos.count; i++) {
      v.fromBufferAttribute(pos, i).applyMatrix4(mat);
      n.fromBufferAttribute(nrm, i).applyMatrix3(nm).normalize();
      P.push(v.x, v.y, v.z);
      Nn.push(n.x, n.y, n.z);
    }
  }

  geometry(pale = false) {
    const P = pale ? this.LP : this.P;
    const N = pale ? this.LN : this.N;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
    g.computeBoundingSphere();
    return g;
  }

  get triangles() { return (this.P.length + this.LP.length) / 9; }
}

// 从 a 到 b 的一段低模圆柱（枝干 / 柱 / 栏杆通用）
export function seg(B, a, b, r0, r1, sides = 5 * HQ.geomK, pale = false) {
  const A = new THREE.Vector3(a[0], a[1], a[2]);
  const Bb = new THREE.Vector3(b[0], b[1], b[2]);
  const d = new THREE.Vector3().subVectors(Bb, A);
  const len = d.length() || 0.001;
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), d.clone().normalize()
  );
  const mat = new THREE.Matrix4().compose(
    new THREE.Vector3().addVectors(A, Bb).multiplyScalar(0.5),
    q,
    new THREE.Vector3(1, 1, 1)
  );
  B.add(new THREE.CylinderGeometry(r1, r0, len, sides, 1, false), mat, pale);
}

/* ---------- 焦墨材质：点景与浮山建筑共用 ---------- */
const ARCH_VERT = /* glsl */`
varying vec3 vNormalW;
varying vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const ARCH_FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uTone;
uniform float uPale;      // 0 = 焦墨勾线件，1 = 留白件（屋面 / 台面）
uniform float uPaleMix;   // 留白件里掺多少墨：0.30 墙瓦 / 0.46 剑身
varying vec3 vNormalW;
varying vec3 vWorld;

void main(){
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));

  // 建筑整体压在焦墨~浓墨区间，只留极轻微的受光变化。
  // 国画里点景是「焦墨点出来的」，一旦给它完整光影，就会从画里掉出来变成模型。
  vec3 base = mix(uInkDeep, uInkMid, uTone);
  base = mix(base * 0.80, mix(base, uPaper, 0.14), smoothstep(-0.55, 0.85, ndl));

  // 留白件：白墙素瓦。山体是浓墨，屋顶若也用浓墨，远景里就是一团黑，
  // 完全读不出「这是建筑」。留白之后靠檐口焦墨 + 描边定形 —— 界画的做法。
  // 注意不能真的用纯纸色：山顶建筑的背景就是纸色天空，
  // 纯白屋面在天空前会整块消失，只剩几根檐线。留 30% 墨 → 浅灰，
  // 压在墨山上偏亮、压在天空上仍能看出体量。
  vec3 paleCol = mix(uPaper, uInkMid, uPaleMix);
  paleCol *= 0.80 + 0.20 * smoothstep(-0.6, 0.9, ndl);
  base = mix(base, paleCol, uPale);

  // 霞染只落在受光面，且必须比山体更弱：建筑是纸上的墨，不是反光的瓦
  base = mix(base, uSunColor,
             smoothstep(0.1, 0.9, ndl) * smoothstep(-0.2, 0.9, dot(N, normalize(uSunDir)))
             * uGlow * 0.10);

  // 弱纸色雾，与山体同一套衰减，避免点景像贴上去的剪影
  float dist = length(vWorld - cameraPosition);
  float fog = 1.0 - exp(-pow(dist * 0.00020, 1.55));
  base = mix(base, uPaper, clamp(fog, 0.0, 0.30));

  gl_FragColor = vec4(base, 1.0);
}`;

export function createArchMaterial(paper, inkDeep, inkMid, tone = 0.26, pale = 0, paleMix = 0.30) {
  return new THREE.ShaderMaterial({
    vertexShader: ARCH_VERT,
    fragmentShader: ARCH_FRAG,
    uniforms: {
      uPaper:    { value: paper },
      uInkDeep:  { value: inkDeep },
      uInkMid:   { value: inkMid },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uSunDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uGlow:     { value: 0 },
      uTone:     { value: tone },
      uPale:     { value: pale },
      uPaleMix:  { value: paleMix },
    },
    side: THREE.DoubleSide,
  });
}

/* ---------- 参数化飞檐 ----------
 * sides=4 → 四角攒尖（亭）；sides=8 → 八角楼阁（塔）。
 * 角点起翘用 |cos(sides*ang/2)|：ang=0 是角点，半个边距处归零 ——
 * 用 sin 会把起翘放到边中点，屋面会翘成「波浪边」。
 */
function eave(B, cx, cy, cz, rmax, h0, sides, upturn = 0.55, rings = 4 * HQ.geomK) {
  const NS = sides * 4;
  const half = Math.PI / sides;
  const rp = (ri, si) => {
    const u = 0.10 + 0.90 * (ri / rings);
    const ang = (si / NS) * Math.PI * 2;
    // n 边形边界：角度折进半边内，边中点 → 角点连续过渡
    let a2 = ang % (2 * half);
    if (a2 < 0) a2 += 2 * half;
    a2 -= half;
    const poly = Math.cos(half) / Math.cos(a2);
    const corner = Math.pow(Math.abs(Math.cos(sides * ang / 2)), 8);
    const rr = rmax * u * poly;
    const hh = h0 * (1 - Math.pow(u, 1.5) * 0.86)   // 屋面下凹
             + corner * Math.pow(u, 2.8) * h0 * upturn; // 檐角起翘
    return [cx + Math.cos(ang) * rr, cy + hh, cz + Math.sin(ang) * rr];
  };
  for (let ri = 0; ri < rings; ri++) {
    for (let si = 0; si < NS; si++) {
      const a = rp(ri, si), b = rp(ri, (si + 1) % NS);
      const c = rp(ri + 1, (si + 1) % NS), d = rp(ri + 1, si);
      B.tri(a, b, c, true);      // 屋面留白
      B.tri(a, c, d, true);
    }
  }
  // 檐口一圈厚边，让飞檐在远景也读得出来
  for (let si = 0; si < NS; si++) {
    const a = rp(rings, si), b = rp(rings, (si + 1) % NS);
    const a2 = [a[0], a[1] - h0 * 0.12, a[2]];
    const b2 = [b[0], b[1] - h0 * 0.12, b[2]];
    B.tri(a, b, b2);
    B.tri(a, b2, a2);
  }
}

/* ---------- 四角亭：石台 + 四柱 + 栏杆 + 飞檐 ---------- */
export function buildPavilion(B, O, s = 1, o = {}) {
  const openSide = o.openSide ?? -1;   // 开口朝 -z（面向镜头）
  const basePale = o.basePale ?? true; // 台明是否留白

  // 石台找平，把斜顶盖包住（基座要够大，否则亭子看起来浮在尖顶上）。
  // 亭子立在 buildLedge 的白色悬挑台上时，两层全白会糊成一块「白饼」；
  // 这时把台明改焦墨（basePale:false），白方台 + 深灰圆台才有层次（§18 遗留）。
  B.add(new THREE.CylinderGeometry(34 * s, 40 * s, 13 * s, 8 * HQ.geomK),
        M([O[0], O[1] + 6.5 * s, O[2]]), basePale);
  const y0 = O[1] + 13 * s;
  const c = 18 * s;

  for (const [dx, dz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    seg(B, [O[0] + dx * c, y0, O[2] + dz * c],
           [O[0] + dx * c, y0 + 32 * s, O[2] + dz * c], 2.6 * s, 2.2 * s, 6);
  }

  // 栏杆三面（留一面作入口）
  const ry = y0 + 14 * s;
  const edges = [[[-1, -1], [1, -1]], [[1, -1], [1, 1]],
                 [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]];
  edges.forEach(([a, b], i) => {
    if (i === openSide) return;
    seg(B, [O[0] + a[0] * c, ry, O[2] + a[1] * c],
           [O[0] + b[0] * c, ry, O[2] + b[1] * c], 1.1 * s, 1.1 * s, 4);
  });

  // 额枋
  const ey = y0 + 32 * s;
  for (const [a, b] of edges) {
    seg(B, [O[0] + a[0] * c, ey, O[2] + a[1] * c],
           [O[0] + b[0] * c, ey, O[2] + b[1] * c], 1.8 * s, 1.8 * s, 4);
  }

  eave(B, O[0], ey, O[2], 42 * s, 28 * s, 4, 0.55);

  // 宝顶
  B.add(new THREE.ConeGeometry(5 * s, 11 * s, 6),
        M([O[0], ey + 28 * s + 2 * s, O[2]]));
}

/* ---------- 三层八角楼阁 ---------- */
export function buildPagoda(B, O, s = 1, floors = 3) {
  // 石基
  B.add(new THREE.CylinderGeometry(30 * s, 34 * s, 12 * s, 8 * HQ.geomK),
        M([O[0], O[1] + 6 * s, O[2]]), true);
  let y = O[1] + 12 * s;
  let r = 25 * s;
  const ch = 24 * s;

  for (let f = 0; f < floors; f++) {
    // 外圈八柱
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      seg(B, [O[0] + Math.cos(a) * r * 0.96, y, O[2] + Math.sin(a) * r * 0.96],
             [O[0] + Math.cos(a) * r * 0.96, y + ch, O[2] + Math.sin(a) * r * 0.96],
             2.0 * s, 1.7 * s, 5);
    }
    // 墙芯：略内收，柱与墙之间才有「廊」。留白，柱才是黑的
    B.add(new THREE.CylinderGeometry(r * 0.74, r * 0.74, ch, 8 * HQ.geomK),
          M([O[0], y + ch / 2, O[2]], [1, 1, 1], [0, Math.PI / 8, 0]), true);

    const ey = y + ch;
    eave(B, O[0], ey, O[2], r * 1.86, 15 * s, 8, 0.62);

    y = ey + 3 * s;
    r *= 0.80;
  }
  // 宝顶
  B.add(new THREE.ConeGeometry(3.6 * s, 13 * s, 8 * HQ.geomK),
        M([O[0], y + 7 * s, O[2]]));
}

/* ---------- 开放式观景平台：台面 + 栏杆 + 牌坊 + 灯柱 + 断桥 ---------- */
export function buildTerrace(B, O, s = 1, o = {}) {
  const R = 32 * s;

  // 台面（留白：白玉台，与深墨山体拉开）
  B.add(new THREE.CylinderGeometry(R, R * 1.04, 6 * s, 8 * HQ.geomK),
        M([O[0], O[1] - 3 * s, O[2]]), true);
  // 台裙：向下收，像凿在石顶上的托座
  B.add(new THREE.CylinderGeometry(R * 0.94, R * 0.60, 44 * s, 8 * HQ.geomK),
        M([O[0], O[1] - 28 * s, O[2]]));

  // 栏杆（八段，留 -z 一段作入口）
  const pr = R * 0.86;
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
    seg(B, [O[0] + Math.cos(a) * pr, O[1], O[2] + Math.sin(a) * pr],
           [O[0] + Math.cos(a) * pr, O[1] + 11 * s, O[2] + Math.sin(a) * pr],
           1.3 * s, 1.1 * s, 4);
  }
  for (let i = 0; i < 8; i++) {
    if (i === 5) continue;                       // 入口缺口
    const a0 = (i / 8) * Math.PI * 2 + Math.PI / 8;
    const a1 = ((i + 1) / 8) * Math.PI * 2 + Math.PI / 8;
    seg(B, [O[0] + Math.cos(a0) * pr, O[1] + 10 * s, O[2] + Math.sin(a0) * pr],
           [O[0] + Math.cos(a1) * pr, O[1] + 10 * s, O[2] + Math.sin(a1) * pr],
           1.0 * s, 1.0 * s, 4);
  }

  // 牌坊放在台子后缘（-z），把台面前缘让出来。
  // 放在前缘会正好挡住台面，远景只剩一个「门框」，完全读不出「平台」。
  const gz = O[2] - R * 0.30;
  for (const dx of [-9, 9]) {
    seg(B, [O[0] + dx * s, O[1], gz], [O[0] + dx * s, O[1] + 30 * s, gz],
         2.2 * s, 1.9 * s, 5);
  }
  B.add(new THREE.BoxGeometry(22 * s, 5 * s, 4 * s),
        M([O[0], O[1] + 30 * s, gz]), true);
  eave(B, O[0], O[1] + 32 * s, gz, 15 * s, 8 * s, 4, 0.50, 3);

  // 灯柱：两根，朱砂点不在建筑里（朱色只留给碑印与神树花），这里用纯墨
  for (const dx of [-1, 1]) {
    const lx = O[0] + dx * 17 * s, lz = O[2] + R * 0.42;
    seg(B, [lx, O[1], lz], [lx, O[1] + 17 * s, lz], 1.6 * s, 1.3 * s, 4);
    B.add(new THREE.BoxGeometry(7 * s, 7 * s, 7 * s),
          M([lx, O[1] + 21 * s, lz]));
  }

  // 断桥：从台后缘伸出去，尽头断在云里（与牌坊错开）
  const bz0 = O[2] - R * 0.95, bz1 = O[2] - R * 0.95 - 46 * s;
  B.add(new THREE.BoxGeometry(14 * s, 4 * s, Math.abs(bz1 - bz0)),
        M([O[0], O[1] - 2 * s, (bz0 + bz1) / 2]), true);
  for (const dx of [-7, 7]) {
    seg(B, [O[0] + dx * s, O[1], bz1 + 8 * s], [O[0] + dx * s, O[1] + 9 * s, bz1 + 8 * s],
         1.2 * s, 1.0 * s, 4);
  }
}

/* ---------- 洞府石门：立柱 + 拱券 + 门额 + 小檐 + 门前台阶 ---------- */
export function buildCaveGate(B, O, s = 1) {
  const R = 14 * s;              // 拱半径
  const H = 22 * s;              // 直墙高
  const z0 = O[2];               // 崖面

  // 门内暗面：比门框更靠里，读作「洞」
  B.add(new THREE.PlaneGeometry(R * 1.85, H + R * 0.9),
        M([O[0], O[1] + (H + R * 0.9) / 2, z0 - 5 * s], [1, 1, 1], [0, Math.PI, 0]));

  // 门框全部留白、门内保持焦墨 —— 「白框黑洞」。
  // 之前门框与门内同为焦墨，整座洞府在墨色山体上就是一坨黑，拱形完全读不出。
  for (const dx of [-1, 1]) {
    seg(B, [O[0] + dx * R * 0.95, O[1], z0],
           [O[0] + dx * R * 0.95, O[1] + H, z0], 2.6 * s, 2.3 * s, 5, true);
  }
  // 半圆拱券（TorusGeometry 默认在 XY 平面，绕 Z 轴 → 正好朝 +z）
  const arch = new THREE.TorusGeometry(R, 2.0 * s, 6 * HQ.geomK, 16 * HQ.geomK, Math.PI);
  B.add(arch, M([O[0], O[1] + H, z0]), true);
  // 门额横石
  B.add(new THREE.BoxGeometry(R * 2.5, 5 * s, 5 * s),
        M([O[0], O[1] + H + R + 3 * s, z0]), true);
  // 门檐
  eave(B, O[0], O[1] + H + R + 6 * s, z0, 20 * s, 9 * s, 4, 0.50, 3);

  // 门前台阶：三级，把栈道与门接上
  for (let i = 0; i < 3; i++) {
    const w = 30 - i * 3;
    B.add(new THREE.BoxGeometry(w * s, 3 * s, 7 * s),
          M([O[0], O[1] - i * 3 * s - 1.5 * s, z0 + (i + 1) * 5 * s]), true);
  }
}

/* ---------- 悬挑石台：把建筑从崖壁上托出去 ---------- */
export function buildLedge(B, O, w, d, s = 1) {
  // 台面（O 为台面顶）
  B.add(new THREE.BoxGeometry(w, 9 * s, d),
        M([O[0], O[1] - 4.5 * s, O[2]]), true);
  // 倒锥裙已去掉：从崖外看它就是一个 50m 高的深色方块，像吊在崖上的集装箱。
  // 悬挑支撑一律用「吊脚斜撑」—— 那是国画里栈道 / 吊脚楼的语言，
  // 台面下留空气，才读得出「悬挑」，而不是「贴了一块黑板」。
  const NS = w > 80 ? 4 : 3;
  for (let i = 0; i < NS; i++) {
    const dx = (i / (NS - 1) - 0.5) * w * 0.82;
    seg(B, [O[0] + dx, O[1] - 7 * s, O[2] + d * 0.40],
           [O[0] + dx * 0.72, O[1] - 42 * s, O[2] - d * 0.34],
           2.2 * s, 1.2 * s, 4);
  }
  // 外沿矮栏（朝 +z 一侧留空）
  const y = O[1] + 7 * s;
  for (const dx of [-1, 1]) {
    seg(B, [O[0] + dx * w * 0.47, O[1], O[2] + d * 0.46],
           [O[0] + dx * w * 0.47, y, O[2] + d * 0.46], 1.4 * s, 1.2 * s, 4);
  }
  seg(B, [O[0] - w * 0.47, y, O[2] + d * 0.46],
         [O[0] + w * 0.47, y, O[2] + d * 0.46], 1.1 * s, 1.1 * s, 4);
}

/* ---------- 石殿 / 神龛：小浮山的点景 ---------- */
export function buildShrine(B, O, s = 1) {
  // 方台
  B.add(new THREE.CylinderGeometry(16 * s, 19 * s, 7 * s, 8 * HQ.geomK),
        M([O[0], O[1] + 3.5 * s, O[2]]), true);

  // 石殿：矮而实，不是「一根细柱 + 小檐」。
  // 小浮山顶半径只有 26m，柱子放到远景只剩 1~2px，读起来像天线；
  // 留白墙身 + 焦墨檐口，才是一个能辨认的「白点」。
  const H = 22 * s;
  B.add(new THREE.CylinderGeometry(11 * s, 12 * s, H, 8 * HQ.geomK),
        M([O[0], O[1] + 7 * s + H / 2, O[2]], [1, 1, 1], [0, Math.PI / 8, 0]), true);

  // 四角柱：把白墙切成「殿」
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    seg(B, [O[0] + Math.cos(a) * 11.6 * s, O[1] + 7 * s, O[2] + Math.sin(a) * 11.6 * s],
           [O[0] + Math.cos(a) * 11.6 * s, O[1] + 7 * s + H, O[2] + Math.sin(a) * 11.6 * s],
           1.8 * s, 1.6 * s, 4);
  }

  // 檐 + 塔刹
  eave(B, O[0], O[1] + 7 * s + H, O[2], 21 * s, 10 * s, 4, 0.55, 3);
  B.add(new THREE.ConeGeometry(3 * s, 11 * s, 6),
        M([O[0], O[1] + 7 * s + H + 10 * s, O[2]]));
}

/* ---------- 悬空巨剑：次峰顶的地标 ----------
 * 剑尖朝下悬停在峰顶上方，是仙侠里最直白的「此处有异物」信号。
 * 但远景里器物比建筑更容易被墨山吃掉，所以沿用界画法：
 *   剑身留白（pale），血槽 / 护手 / 剑柄 / 剑首焦墨（dark），
 *   再靠后期 layer 1 的描边勾轮廓 —— 压在纸色天空前也立得住。
 * O = 剑尖，剑身沿 +y 生长。返回总高，供调用方定悬浮高度。
 */
export function buildSword(B, O, s = 1) {
  const x0 = O[0], y0 = O[1], z0 = O[2];
  const L = 124 * s;        // 剑身长
  const W = 13 * s;         // 剑身半宽
  const T = 0.24;           // 剑身压扁比（宽 : 厚）

  // 剑身：四棱锥，上宽下尖。
  // CylinderGeometry 的第 1/2 参数是「顶半径 / 底半径」，
  // 顶 = W、底 ≈ 0，就自然是尖朝下，不用再翻转 180°。
  B.add(new THREE.CylinderGeometry(W, W * 0.05, L, 4 * HQ.geomK, 1 * HQ.geomK, false),
        M([x0, y0 + L / 2, z0], [1, 1, T]), true);

  // 血槽：正中一道深墨。没有它，剑身就是一片白板，读不出「刃」。
  for (const dz of [-1, 1]) {
    B.add(new THREE.BoxGeometry(W * 0.40, L * 0.84, 1.4 * s),
          M([x0, y0 + L * 0.47, z0 + dz * W * T * 0.78]));
  }

  // 护手：横条 + 两端上翘。
  // 宽度从 3.6W 收到 2.5W —— 3.6W 在远景里是一个「十字架」，
  // 剑的辨识不靠护手长，靠剑身的锥形轮廓。
  B.add(new THREE.BoxGeometry(W * 2.5, 6.0 * s, W * T * 1.5),
        M([x0, y0 + L + 3 * s, z0]));
  for (const dx of [-1, 1]) {
    B.add(new THREE.BoxGeometry(W * 0.86, 4.4 * s, W * T * 1.3),
          M([x0 + dx * W * 1.38, y0 + L + 7.0 * s, z0],
            [1, 1, 1], [0, 0, dx * 0.46]));
  }

  // 剑柄：六棱短柱（六条棱就是缠绳的墨线）。
  // 柄要够粗：远景里柄细 = 剑首悬空，整柄剑读作「插着的一根针」。
  B.add(new THREE.CylinderGeometry(4.2 * s, 3.8 * s, 30 * s, 6 * HQ.geomK),
        M([x0, y0 + L + 21 * s, z0]));

  // 剑首：八面体，略压扁
  B.add(new THREE.IcosahedronGeometry(6.6 * s, HQ.geomK - 1),
        M([x0, y0 + L + 40 * s, z0], [1, 1.12, 1]));

  return L + 47 * s;
}
