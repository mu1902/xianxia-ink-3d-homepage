import { HQ } from './hq.js';
import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';
import { makeFallRibbon } from './falls.js';
import { createFallParticles } from './particles.js';

/*
 * 主峰顶：天湖 · 神树 · 豁口长瀑
 *
 * 审美定调（自行装饰部分）：
 *  - 神树不是「绿树」，是焦墨枯笔的巨型古树：扭转主干、三层疏枝、板根扎进湖心石台。
 *  - 全画面唯一暖色给它的花 —— 朱砂点，呼应山门石碑的朱砂方印。
 *  - 湖是「留白」，只几笔淡墨横纹；树影是一团拉长的淡墨，不是镜面反射。
 *  - 环脊在正面留一处豁口，水束从那里倾出，沿主峰崖壁垂到云海 —— 这条白练
 *    把 1000m 的主峰高度一次量完，是「高耸」的真正来源。
 */

const DEFAULT_PETAL = new THREE.Color('#B0392E');
const DEFAULT_LEAF  = new THREE.Color('#6E7A5E');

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
const norm = a => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
const V = v => [v.x, v.y, v.z];

class Builder {
  constructor() { this.P = []; this.N = []; }
  tri(a, b, c) {
    const nv = norm(cross(sub(b, a), sub(c, a)));
    for (const p of [a, b, c]) {
      this.P.push(p[0], p[1], p[2]);
      this.N.push(nv[0], nv[1], nv[2]);
    }
  }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  tube(a, b, r0, r1, sides = 7) {
    const dir = norm(sub(b, a));
    let u = norm(cross(dir, Math.abs(dir[1]) > 0.92 ? [1, 0, 0] : [0, 1, 0]));
    const v = norm(cross(dir, u));
    u = v.length ? u : [1, 0, 0];
    const ring = (c, r) => Array.from({ length: sides }, (_, i) => {
      const t = (i / sides) * Math.PI * 2;
      return [
        c[0] + (u[0] * Math.cos(t) + v[0] * Math.sin(t)) * r,
        c[1] + (u[1] * Math.cos(t) + v[1] * Math.sin(t)) * r,
        c[2] + (u[2] * Math.cos(t) + v[2] * Math.sin(t)) * r,
      ];
    });
    const A = ring(a, r0), B2 = ring(b, r1);
    for (let i = 0; i < sides; i++) {
      const j = (i + 1) % sides;
      this.quad(A[i], A[j], B2[j], B2[i]);
    }
  }
}

/* ---------- 材质 ---------- */
const SOLID_VERT = /* glsl */`
varying vec3 vWorld;
varying vec3 vNormalW;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const SOLID_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uTime;
uniform float uTone;
uniform vec3  uLeafColor;   // 季节枝色：夏墨绿 / 秋赭 / 冬青，春最淡
uniform float uLeafK;
varying vec3 vWorld;
varying vec3 vNormalW;

void main(){
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));
  vec3 col = mix(uInkDeep, uInkMid, uTone);
  col = mix(col * 0.82, mix(col, uPaper, 0.16), smoothstep(-0.55, 0.85, ndl));

  // 枯笔：飞白沿竖向断续，不是均匀噪声
  float stroke = fbm3(vec3(vWorld.x * 0.30, vWorld.y * 0.028, vWorld.z * 0.30), 3);
  col *= 0.80 + smoothstep(-0.34, 0.50, stroke) * 0.36;

  // 季节只给枝干一层薄染：树始终是焦墨古树，不会变成绿树/红树
  col = mix(col, uLeafColor, uLeafK);

  col = mix(col, uSunColor,
            smoothstep(0.1, 0.9, ndl) * uGlow * 0.14);

  float d = length(vWorld - cameraPosition);
  float fog = 1.0 - exp(-pow(d * 0.00013, 1.55));
  col = mix(col, uPaper, clamp(fog, 0.0, 0.38));
  gl_FragColor = vec4(col, 1.0);
}`;

const LAKE_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vWorld;
void main(){
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const LAKE_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uTime;
uniform float uSparkle;   // 水面波光强度：晴朗白天最盛，夜里转月白，雨雪几近于无
varying vec2 vUv;
varying vec3 vWorld;

void main(){
  /* 水色：不是「比纸略冷」的浅灰，而是**淡墨水面**。
   * 第一版按写实思路把水调成接近纸白，结果波光无处可提 ——
   * 水 0.93、纸 0.97、纯白 1.00，可用的动态范围只有 0.07，Kuwahara 一平均就归零。
   * 国画画水从来是「淡墨横扫、留白为光」：水压成淡墨，波光才是真正的留白。
   * 0.16 是折中：远看仍是山顶一泓浅水，近看不与纸天同色。 */
  vec3 water = mix(uPaper, vec3(0.900, 0.922, 0.924), 0.58);
  water = mix(water, uInkMid, 0.22);

  // 横向水纹：三道主纹 + 细纹，全是淡墨
  float fine = fbm3(vec3(vUv.x * 4.0, vUv.y * 46.0 - uTime * 0.05, 0.0), 2);
  float bands = 0.0;
  for (int i = 0; i < 3; i++) {
    float yy = 0.30 + float(i) * 0.16;
    bands += 1.0 - smoothstep(0.0, 0.018, abs(vUv.y - yy + sin(vUv.x * 9.0 + float(i)) * 0.012));
  }
  vec3 col = mix(water, uInkMid, clamp(0.09 + fine * 0.10 + bands * 0.15, 0.0, 0.38));

  // 神树倒影：纵向拉长的一团淡墨，不是镜面
  float d = length((vUv - vec2(0.5, 0.56)) * vec2(1.15, 2.4));
  col = mix(col, uInkDeep, (1.0 - smoothstep(0.018, 0.150, d)) * 0.34);

  /* §29 用户：「天池水面高过了周围岩石。水面还是有圆形边框」＋ 遗留 #2
   * （水面仍是规整圆形）。根因两处：
   *   ① 几何是 CircleGeometry 的完美圆盘，再淡的着色也遮不住「圆」这个形状；
   *   ② §28 虽已把浓墨岸弧去掉，仍留了 smoothstep(0.80,1.0,rr)*0.20 的
   *      一整圈淡墨 —— 只要沿 r 做渐变，就还是一圈边框。
   * 现在：两层 fbm 扰动半径后 discard，把硬圆边咬成不规则岸线（时间项固定，
   * 岸线不能随水晃）；整圈渐变墨彻底删掉，只在噪声高的局部留墨斑。
   * 湖面 y 另由 cy+30 降到 cy+12，落进岸壁内部，不再「高过岩石」。 */
  float r    = length((vUv - 0.5) * 2.0);
  float ang2 = atan(vUv.y - 0.5, vUv.x - 0.5);
  float wob  = fbm3(vec3(vUv * 7.0, 0.37), 2);
  float wob2 = fbm3(vec3(vUv * 19.0 + 3.7, 1.13), 2);
  /* 关键：岸线半径随角度低频起伏（3/6/11 波），不是沿 r 的整圈渐变。
   * 任何「同半径」的 smoothstep 都会读成一枚圆环 —— 让分界线的半径本身
   * 在 0.55~1.01 之间起伏，再叠两层 fbm 打碎，才是不规则水岸。 */
  float coast = min(0.985, 0.92 + 0.10 * sin(ang2 * 3.0 + 1.7)
                              + 0.05 * sin(ang2 * 6.0 - 0.4)
                              + 0.03 * sin(ang2 * 11.0 + 2.3));
  float rr   = r + (wob - 0.5) * 0.14 + (wob2 - 0.5) * 0.07;
  // §29 二次校准：只做颜色渐变仍读作「圆盘」，必须真的把边缘咬掉。
  // 俯视实拍确认水外那圈是岸壁深墨，裁掉露出的不是天空，可以放心 discard。
  if (rr > coast) discard;                     // 真·不规则水岸线
  float bank = smoothstep(coast - 0.20, coast + 0.02, rr);
  // 岸墨渗入：浓淡再由高频噪声打散，过渡带不形成同心环
  float ink  = bank * (0.50 + 0.50 * smoothstep(0.35, 0.75, wob2));
  col = mix(col, mix(uInkMid, uInkDeep, 0.25), ink * 0.55);

  // 霞光只落在水纹上，不能整片染橙
  col = mix(col, uSunColor, uGlow * (0.12 + fine * 0.08));

  /* ---- 水面波光：沿日照方位铺一条碎金光带 ----
   * 水墨没有「镜面高光」这个概念，波光不能写成写实反射，只能是
   * 「留白处几笔短促的亮划」。做法：
   *   ① 方向取太阳水平投影，湖面圆盘 uv 的 x/y 对应世界 x/z；
   *   ② 横向高斯收成一条水路，纵向两层不同频率行波 + fbm 打散相位，
   *      硬阈值只留波峰 —— 否则会变成规整的条纹网格（雪/雨踩过的坑）；
   *   ③ 只落在湖心：岸线与树影处不闪，亮划不能爬到石头上；
   *   ④ 颜色用纸白打底、向 uSunColor 借一点色：白昼偏暖金，
   *      夜里 uSunColor 是月华冷青，波光自然转冷白。
   * 强度由 WorldState.sparkle 统一给：晴天最盛、雨雪几近于无。 */
  // 湖面 CircleGeometry 绕 X 轴转了 -90°：uv.y 增大 = 世界 z 减小，
  // 所以光带方向要取 (x, -z)，否则亮带与太阳方位左右镜像。
  vec2  L  = normalize(vec2(uSunDir.x, -uSunDir.z) + vec2(0.0001));
  vec2  P  = (vUv - 0.5) * 2.0;
  float al = dot(P, -L);                        // 顺光轴：太阳 → 对岸
  float ac = dot(P, vec2(-L.y, L.x));           // 横光轴
  float band = exp(-ac * ac * 5.2) * (1.0 - smoothstep(0.15, 1.05, abs(al)));
  // 碎斑必须来自 fbm（不规则），短划感来自高频 sin（有方向），
  // 两者相乘再取高阈值 —— 用规则 sin 直接当形状会长成条纹网格。
  // 频率是「屏幕可读性」给的，不是美学偏好：湖面在登顶视角只有 ~260px 宽，
  // 150 周期的短划在 Kuwahara 3×3 下等于噪声。降到 74，单划约 6~8px 才立得住。
  float n  = fbm3(vec3(P * 9.0, uTime * 0.20), 3);
  float ridge = 1.0 - abs(n);                   // 0..1 脊线
  float dash  = 0.5 + 0.5 * sin(al * 58.0 - uTime * 1.4 + n * 6.0);
  float fleck = smoothstep(0.64, 0.95, ridge * 0.55 + dash * 0.55);
  float pond = (1.0 - smoothstep(0.58, 0.86, r))
             * (0.35 + 0.65 * smoothstep(0.02, 0.20, d));
  float glint = band * fleck * pond * uSparkle;

  // 波光要比水更亮才立得住：直接往纯白提，只留一点日/月色在边缘。
  // 旧版用纸色打底，与水色几乎同值，等于没画。
  vec3 glintCol = mix(uSunColor, vec3(1.0), 0.72);
  col = mix(col, glintCol, clamp(glint * 0.95, 0.0, 0.88));

  gl_FragColor = vec4(col, 1.0);
}`;

const CINNABAR_VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv = uv;
  vec4 wp = modelMatrix * instanceMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const CINNABAR_FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uTime;
uniform vec3  uPetalColor;  // 季节花色：春粉 / 夏朱 / 秋赭 / 冬冷白
uniform float uAlphaK;      // 1 = 小花点；0.40 = 半透明花团
uniform float uEdgeK;       // 花团要更重的墨边，冬态冷白才不融进纸底
varying vec2 vUv;
void main(){
  float r = length((vUv - 0.5) * vec2(1.0, 1.7));
  float a = (1.0 - smoothstep(0.20, 0.50, r)) * uAlphaK;
  vec3 col = mix(uPetalColor, uPaper, 0.10);
  // 春粉、冬白都接近纸色，纯色花瓣会直接消失在纸底上。
  // 勾一圈极淡墨边，四季的花都还读得出来（朱砂季几乎看不出这圈边）。
  float edge = smoothstep(0.18, 0.34, r) * (1.0 - smoothstep(0.34, 0.50, r));
  col = mix(col, uInkMid, edge * uEdgeK);
  gl_FragColor = vec4(col, a);
}`;

function makeSolidMat(paper, inkDeep, inkMid, tone) {
  const m = new THREE.ShaderMaterial({
    vertexShader: SOLID_VERT,
    fragmentShader: SOLID_FRAG,
    uniforms: {
      uPaper:    { value: paper },
      uInkDeep:  { value: inkDeep },
      uInkMid:   { value: inkMid },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlow:     { value: 0 },
      uTime:     { value: 0 },
      uTone:     { value: tone },
      uLeafColor:{ value: new THREE.Color('#6E7A5E') },
      uLeafK:    { value: 0 },
    },
    side: THREE.DoubleSide,
  });
  return m;
}

/* ---------- 神树 ---------- */
function branch(B, from, dir, len, rad, depth, rng, tips) {
  const to = from.clone().addScaledVector(dir, len);
  B.tube(V(from), V(to), rad, rad * 0.70, depth >= 3 ? 9 : 6);
  if (depth <= 0) { tips.push(to.clone()); return; }
  const n = depth >= 3 ? 3 : 2;
  for (let i = 0; i < n; i++) {
    const axis = new THREE.Vector3(rng() - 0.5, rng() - 0.5, rng() - 0.5).normalize();
    const nd = dir.clone().applyAxisAngle(axis, 0.40 + rng() * 0.62);
    nd.y += 0.16;
    nd.normalize();
    branch(B, to, nd, len * (0.66 + rng() * 0.12), rad * 0.64, depth - 1, rng, tips);
  }
}

/**
 * @param {object} basin  createMountain 返回的主峰顶环 { x, y, z, r }
 */
export function createSummit(paper, inkDeep, inkMid, basin) {
  const group = new THREE.Group();
  const mats = [];
  const rng = rngFrom(20261125);
  const B = new Builder();
  /* §36 用户：「神树 + 天池整体往左一些，放在山顶正中间」。
   * 不逐处挪几何（会破坏 §28 好不容易调平的「石圈围住水」偏心关系），
   * 而是把整个天池的 x 轴 cx 左移 SHIFT_X：岸石环 / 门石 / 湖 / 石台 /
   * 树 / 花 / 水舌 / 水口石 / 水沫 / 长瀑全部共用 cx，相对关系一丝不变 ——
   * 尤其水舌与长瀑必须一起走，否则溢出的水接不上下面的白练。
   * 冠心 crown 由花点实例实测、也是 cx 派生，故神光 / 法阵 / 落花
   * 会自动跟到新位置，不会与树错位。0.10R 是「一些」：约 -9，屏幕上 ~10px，
   * 再大岸石环左缘就会明显探出山顶平台。 */
  const SHIFT_X = -basin.r * 0.10;
  const cx = basin.x + SHIFT_X, cy = basin.y, cz = basin.z, R = basin.r;
  /* §36 树冠横向放大：只放大 x/z、纵向 y 不动，古树变矮胖、冠幅铺满山顶
   * 平台（平台直径 2R=180，原冠幅 maxR≈94 只是「差不多」，视觉上仍是一小团）。
   * 以 (cx, LZ) 为枢轴对 tree / petals / clusters 施加同一非等比变换，
   * 枝与花一起铺开，不会「花飘在枝外」。 */
  const CROWN_K = 1.45;   // §37 树冠「再大一些」：1.32→1.45，配合 5 主枝张角覆满山顶
  const NOTCH = Math.PI / 2;          // 豁口朝 +z（正对相机）
  const NOTCH_W = 0.58;          // §27：豁口张角加大到 ±33°，正面 V 形开口更明显
  /* §28 用户：「周围石块看上去不能围住池水」。
   * 根因：岸石环以 cz 为心（内沿 ≈0.84R、外沿 1.05R），湖却以 cz+0.40R 为心、
   * 半径 0.94R —— +z 方向伸到 1.34R，远超石圈；左右也盖过内沿，
   * 俯视就是「一枚偏心大圆盘压在一圈石头上」，石自然围不住水。
   * 收偏移到 0.12R、湖半径到 0.80R：+z 边缘 0.92R 落在岸石斜面上、±x 贴内沿，
   * 石圈完整围住水。水舌 / 水沫 / 水口石都基于 LZ，会自动跟着回位，
   * 其 zBot 仍到 ≈1.10R，接得住长瀑顶（cz+1.04R）。 */
  const LZ = cz + R * 0.12;
  /* §29 用户：「天池水面高过了周围岩石」。旧湖面 y = cy+30，而岸石顶只有
   * cy+15~38、正面被 face 压到 cy+5~13 —— 水盘整片浮在石圈之上，俯视就是
   * 「一枚圆盘压在一圈矮石头上」。降到 cy+12，岸壁（cy+2 ~ cy+16~48）
   * 就能把水围住。所有引用水面的 y（水舌 / 水沫 / 水口石 / 长瀑顶）统一
   * 用这个常量，避免各改各的又错位。**不动 rng 消耗**，crownR 不漂。 */
  const LAKE_Y = cy + 12;

  /* 1. 环形山脊：外低内高，正面留豁口
   * §27 用户：「天池周围一圈的石块再修整下，缺口部分也再明显一点」。
   * 旧版每段抽两次独立 rng 定 jag0/jag1，相邻段顶高错开，读成一圈乱刺碎石；
   * 现在改成「沿环连续起伏 + 段内平顶」：stoneH(a) 是确定性连续函数，
   * 相邻段共享端点高度，顶边连成一道修整过的岸石带，块与块只有缓慢起伏。
   * N 32→40 让每块更细，仍读作「砌过的一圈岸石」而非锯齿。 */
  /* §27 关键：岸石改成确定性连续函数后不再抽随机数，但 createSummit 内部
   * 神树 / 花点 / 水口石共用同一个 rng 实例。若直接少消耗几十个随机数，
   * 后续序列整体错位，树冠会变稀、冠心冠幅都会漂（实测冠半径 94→88）。
   * 先按「旧版 ridge（N=32、NOTCH_W=0.26、每段 2 次 rng）」的消耗量
   * 一次性跳过去，保证下游几何与改动前逐位一致。 */
  {
    const N_OLD = 32, W_OLD = 0.26;
    let used = 0;
    for (let i = 0; i < N_OLD; i++) {
      const mid = ((i + 0.5) / N_OLD) * Math.PI * 2;
      const dm = Math.abs(Math.atan2(Math.sin(mid - NOTCH), Math.cos(mid - NOTCH)));
      if (dm < W_OLD) continue;
      used += 2;
    }
    for (let i = 0; i < used; i++) rng();
  }
  const N = 40 * HQ.geomK;
  const stoneH = (a) => {
    const w1 = 0.5 + 0.5 * Math.sin(a * 3.0 + 0.7);
    const w2 = 0.5 + 0.5 * Math.sin(a * 7.0 - 1.1);
    // §29 抬到 26~48：旧 15~38 低于湖面 cy+30，水才显得「高过岩石」。
    // 湖面已降到 cy+12，岸石必须整体高于它才围得住水。
    return 26 + 16 * w1 + 6 * w2;
  };
  for (let i = 0; i < N; i++) {
    const a0 = (i / N) * Math.PI * 2;
    const a1 = ((i + 1) / N) * Math.PI * 2;
    const mid = (a0 + a1) * 0.5;
    const dm = Math.abs(Math.atan2(Math.sin(mid - NOTCH), Math.cos(mid - NOTCH)));
    if (dm < NOTCH_W) continue;                       // 豁口：这一段不生岩
    // 正面（豁口两侧）脊要矮：否则从谷底仰视，湖被一整圈石墙挡死，
    // 只剩树和几块黑石，看不出「顶上有湖」
    const face = 1 - Math.min(1, Math.max(0, (dm - NOTCH_W) / (1.15 - NOTCH_W)));
    // §27：紧邻缺口的两三段岸石刻意抬高，与门石一起把 V 形开口「框」出来；
    // 越往外越回到原本的矮脊，谷底仰视仍看得见湖面。
    const edge = Math.max(0, 1 - (dm - NOTCH_W) / 0.24);
    // §29 正面最低 0.38 倍压低 → 0.62：26*0.62≈16 > 湖面 12，
    // 正面（相机方向）的岸石也不再低于水面；edge 收一档避免门石区过高。
    const low = (1 - face * 0.38) + edge * 0.55;
    const h0 = stoneH(a0) * low, h1 = stoneH(a1) * low;
    const iR = a => R * (0.84 + 0.058 * Math.sin(a * 5.0 + 1.3) + 0.028 * Math.sin(a * 11.0 + 0.4));
    const outer = a => [cx + Math.cos(a) * R * 1.05, cy - 6, cz + Math.sin(a) * R * 1.05];
    const inner = (a, j) => [cx + Math.cos(a) * iR(a), cy + j, cz + Math.sin(a) * iR(a)];
    const innerB = a => [cx + Math.cos(a) * iR(a), cy + 2, cz + Math.sin(a) * iR(a)];
    B.quad(outer(a0), outer(a1), inner(a1, h1), inner(a0, h0));
    // 内岸竖直面，湖才有「岸」
    B.quad(inner(a0, h0), inner(a1, h1), innerB(a1), innerB(a0));
  }
  /* §29 遗留 #5：门石由两根方柱改「三段劈裂折线」。
   * 旧版单根 tube 上下一样直、顶底平齐，近看是砌出来的方柱。
   * 现在每段朝不同方向偏折、逐段收细，读成自然劈开的断崖。
   * 偏折量全部由 s / 角度确定性给出 —— **不新增 rng**（会漂 crownR）。 */
  for (const s of [-1, 1]) {
    const a = NOTCH + s * (NOTCH_W + 0.02);
    const px = cx + Math.cos(a) * R * 1.00, pz = cz + Math.sin(a) * R * 1.00;
    const ca = Math.cos(a), sa = Math.sin(a);
    const seg = [
      [px,                   cy - 4,  pz,                     17],
      [px + ca * 3 + s * 4, cy + 26, pz + sa * 3 + s * 3,  13],
      [px + ca * 6 - s * 5, cy + 52, pz + sa * 6 + s * 5,  10],
      [px + ca * 8 + s * 3, cy + 78, pz + sa * 8 - s * 2,   6],
    ];
    for (let k = 0; k < seg.length - 1; k++) {
      B.tube([seg[k][0], seg[k][1], seg[k][2]],
             [seg[k + 1][0], seg[k + 1][1], seg[k + 1][2]],
             seg[k][3], seg[k + 1][3], 6);
    }
  }
  const ridgeMat = makeSolidMat(paper, inkDeep, inkMid, 0.20);
  mats.push(ridgeMat);
  const ridgeGeo = new THREE.BufferGeometry();
  ridgeGeo.setAttribute('position', new THREE.Float32BufferAttribute(B.P, 3));
  ridgeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(B.N, 3));
  ridgeGeo.computeBoundingSphere();
  const ridge = new THREE.Mesh(ridgeGeo, ridgeMat);
  ridge.layers.enable(1);
  group.add(ridge);

  /* 2. 湖面：不透明，盖住 noCap 的敞口 */
  const lakeMat = new THREE.ShaderMaterial({
    vertexShader: LAKE_VERT,
    fragmentShader: LAKE_FRAG,
    uniforms: {
      uPaper:    { value: paper },
      uInkDeep:  { value: inkDeep },
      uInkMid:   { value: inkMid },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlow:     { value: 0 },
      uTime:     { value: 0 },
      uSparkle:  { value: 1 },
    },
    side: THREE.DoubleSide,
  });
  mats.push(lakeMat);
  const lakeGeo = new THREE.CircleGeometry(R * 0.80, 72 * HQ.geomK);
  lakeGeo.rotateX(-Math.PI / 2);
  const lake = new THREE.Mesh(lakeGeo, lakeMat);
  lake.position.set(cx, LAKE_Y, LZ);            // §29 cy+30 → cy+12，落进岸壁
  lake.renderOrder = 0;
  group.add(lake);

  /* 3. 湖心石台 + 神树
   *
   * TS = 神树整体比例。上一版树冠横向约 1.15 倍峰顶直径、树高占主峰近 1/5，
   * 远看读成「山顶顶着一棵树」，把山压没了。0.62 之后：树高 ≈ 主峰高的 1/8，
   * 树冠略窄于峰顶 —— 仍是全画最大的树，但让位给山。
   * 所有子尺寸统一乘 TS（干径、枝长、板根、石台、花），比例关系不变，
   * 否则只缩高度会出现「干细冠大」的怪树。
   */
  const TS = 0.62;
  const TB = new Builder();
  const baseY = cy + 26;          // 树/板根的锚点不动，避免整株树与冠心下移
  // §29 湖面降到 cy+12 后，石台若仍从 baseY-8*TS（cy+21）起就会整块悬在
  // 水面上方。把礁柱下端直接落到 cy+2（水面下 10），上端仍 cy+34，
  // 水淹住下半截 —— 仍是「从湖里长出来的礁」。树的其余几何一律不动。
  TB.tube([cx, cy + 2, LZ], [cx, baseY + 13 * TS, LZ],
          30 * TS, 25 * TS, 10);
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2 + 0.2;
    TB.tube([cx + Math.cos(a) * 22 * TS, baseY + 9 * TS, LZ + Math.sin(a) * 22 * TS],
            [cx + Math.cos(a) * 34 * TS, baseY + 1 * TS, LZ + Math.sin(a) * 34 * TS],
            5 * TS, 2 * TS, 5);
  }
  // 主干略带扭转：分三段折线而不是一根直棍
  const p0 = new THREE.Vector3(cx, baseY + 12 * TS, LZ);
  const p1 = p0.clone().add(new THREE.Vector3(-6 * TS, 46 * TS, 3 * TS));
  const p2 = p1.clone().add(new THREE.Vector3(7 * TS, 44 * TS, -4 * TS));
  TB.tube(V(p0), V(p1), 13.5 * TS, 10.5 * TS, 10);
  TB.tube(V(p1), V(p2), 10.5 * TS, 8.0 * TS, 9);

  const tips = [];
  /* §48 用户：「树枝和树冠特效不匹配，让树枝近似形成一个球体，
   * 匹配上球形的树冠四季特效」。
   *
   * 实测（tools/_dbg48.mjs 读实例矩阵）把「不匹配」量化了，不是感觉问题：
   *   枝架（花瓣实例，局部坐标） RMS = [51.0, 28.7, 63.6]  → 横摊的扁盘
   *   花团（球面分布特效）       RMS = [33.7, 53.7, 24.2]  → 竖长的球
   * 再经 §36 的 CROWN_K=1.45 只放大 x/z、不动 y：枝架变成 [74, 29, 92] 的
   * 薄盘，花团反倒被拉成 [49, 54, 35] 的近正球 —— 两者形状几乎相反，
   * 于是仰视时读作「一团球飘在摊开的枝条上方」。
   *
   * 根因两层：
   *   ① §45 的 8 条主枝倾角 58°~96°（自竖直）全挤在水平附近 / 略下垂，
   *      §47 的 3 根冲天枝只补了冠顶一个尖 —— 合起来仍是「摊开的伞盖」；
   *   ② §36 的 CROWN_K 只放大 x/z，把任何形状再压扁一档。
   *
   * 改法：把 8+3 两套循环合并成一套「斐波那契球面主枝」——
   *   · u = cos(tilt) 在纬度上均匀分层（近顶 → 赤道 → 略下垂），方位按
   *     黄金角 137.5° 递增，球面采样在任意水平角都不重合成扇骨；
   *     球面天然含「向上枝」，§47 的诉求自动满足，不必另发一束星芒；
   *   · 竖直预拉伸：极向（|u|→1）枝长 ×1.45、赤道（u≈0）保持 67×TS，
   *     正好抵消 CROWN_K 只放大 x/z 的压扁 —— 放大后三向近似等径，
   *     读成球而不是横摊的盘；赤道长度不变 → maxR / crownR 不漂，
   *     halo / rays / 法阵 / 四季粒子的尺寸锚点一个都不用动；
   *   · 下半球不额外加长（避免长枝插进石台 / 湖面），下缘仍由既有
   *     9 条垂枝补；起点沿主干错层，不再全从一点放射；
   *   · 照旧走 branch(depth4)，自带子树梢与花点，球壳有厚度而非几根直棍。
   * 总枝数 8+3 → 12，几何量基本不变；花团用实测 maxR / maxDy 定位，
   * 枝架一变圆它会同步变圆，二者自动同心同形。 */
  const ARMS = 12;
  const GOLD = Math.PI * (3 - Math.sqrt(5));      // 137.5°
  for (let i = 0; i < ARMS; i++) {
    const u  = 0.94 - 1.39 * (i / (ARMS - 1));   // cos(tilt)：+0.94 → −0.45（20°~117°）
    const az = i * GOLD + 0.42;                   // 水平方位
    const s  = Math.sqrt(Math.max(0, 1 - u * u));
    const dir = new THREE.Vector3(s * Math.cos(az), u, s * Math.sin(az)); // 单位向量
    /* 极向枝略长（u→1 时 +38TS），把上半球撑起来，部分抵消 CROWN_K 的压扁；
     * 赤道 64TS 维持原冠幅量级。试过给 dir 的 y 分量直接乘 1.45（不归一化），
     * 但 branch() 子段会 normalize、长度固定，只有第一段吃到拉伸，实测反而
     * 把纵向 RMS 压回 49 —— 不如老实用 len 补偿。下半球不额外加长，
     * 免得垂枝扎进石台 / 湖面，球下缘交给既有 9 条垂枝补。 */
    const len = (64 + 38 * Math.max(0, u)) * TS;
    const from = p2.clone().add(new THREE.Vector3(0, ((i * 5) % 20 - 6) * TS, 0));
    branch(TB, from, dir, len, 6.6 * TS, 4, rng, tips);
  }

  // 补枝：整体缩到 TS=0.62 之后枝量掉了近一半，远看略单薄（§19 遗留）。
  // 不加深递归 —— depth 4→5 会让 tips 从 72 涨到 144、几何翻倍；
  // 而是在现有枝梢里每两根抽一根短侧枝，再让侧枝自带一级小杈。
  // 只能靠「多一级分叉」把冠填团，单靠加长只会得到更长的枯枝。
  const tips0 = tips.slice();
  for (let i = 0; i < tips0.length; i += 2) {
    const from = tips0[i];
    const dir = new THREE.Vector3(rng() - 0.5, 0.30 + rng() * 0.40, rng() - 0.5).normalize();
    // 短 + 粗：20~36 × TS、半径 1.9→0.8 的第一版，远看是一把散开的枯枝。
    // 缩到 9~16 × TS、半径 3.4→1.8，才是「枝梢再分小杈」。
    const to = from.clone().addScaledVector(dir, (9 + rng() * 7) * TS);
    TB.tube(V(from), V(to), 3.4 * TS, 1.8 * TS, 4);
    // 二级小杈：补枝自身再分一次，冠才是「团」而不是「刺」。
    if (rng() < 0.62) {
      const d2 = dir.clone()
        .add(new THREE.Vector3((rng() - 0.5) * 0.70, 0.25, (rng() - 0.5) * 0.70))
        .normalize();
      TB.tube(V(to), V(to.clone().addScaledVector(d2, (5 + rng() * 6) * TS)),
              1.9 * TS, 0.9 * TS, 4);
    }
    // 不把新梢 push 进 tips：补枝是填内层的。参与了花瓣分布之后，
    // 朱砂点会被摊到外圈，树冠反而更稀（§19 遗留的「单薄」就是这个）。
  }
  // 板根
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    TB.tube([cx + Math.cos(a) * 9 * TS, baseY + 15 * TS, LZ + Math.sin(a) * 9 * TS],
            [cx + Math.cos(a) * 29 * TS, baseY + 2 * TS, LZ + Math.sin(a) * 29 * TS],
            5.5 * TS, 1.4 * TS, 5);
  }
  // 垂枝 / 气根：静态下垂，庄重比摇摆更像「神木」
  for (let i = 0; i < 9; i++) {
    const t = tips[Math.floor(rng() * tips.length)];
    if (!t) break;
    TB.tube(V(t), V(t.clone().add(new THREE.Vector3(
      (rng() - 0.5) * 6 * TS, (-18 - rng() * 26) * TS, (rng() - 0.5) * 6 * TS))),
            1.5 * TS, 0.35 * TS, 4);
  }
  // tone 0.10 时枝干是纯黑剪影：远看还行，登顶近景就成了一棵「铁丝树」。
  // 0.20 让枝干有深墨→中墨的层次，仍是焦墨骨架。
  const treeMat = makeSolidMat(paper, inkDeep, inkMid, 0.20);
  mats.push(treeMat);
  const treeGeo = new THREE.BufferGeometry();
  treeGeo.setAttribute('position', new THREE.Float32BufferAttribute(TB.P, 3));
  treeGeo.setAttribute('normal', new THREE.Float32BufferAttribute(TB.N, 3));
  treeGeo.computeBoundingSphere();
  const tree = new THREE.Mesh(treeGeo, treeMat);
  tree.layers.enable(1);
  group.add(tree);

  /* 4. 朱砂点花：全画面唯一暖色 */
  const petalMat = new THREE.ShaderMaterial({
    vertexShader: CINNABAR_VERT,
    fragmentShader: CINNABAR_FRAG,
    uniforms: {
      uPaper:    { value: paper },
      uInkDeep:  { value: inkDeep },
      uInkMid:   { value: inkMid },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uPetalColor:{ value: new THREE.Color('#B0392E') },
      uAlphaK:   { value: 1 },
      uEdgeK:    { value: 0.30 },
      uGlow:     { value: 0 },
      uTime:     { value: 0 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  mats.push(petalMat);

  /* 花团：四季差异必须「肉眼可辨」。
   * 原来只有 144 片 7×12×TS 的小点（画面上约 2px），Kuwahara 一抹就没了 ——
   * 春天和冬天在主画面里长得一模一样，等于季节做了但没生效。
   * 补一层半透明大花瓣聚成花冠：远看是一团粉 / 一团朱 / 一团赭 / 一团雪白。
   * uPetalColor 与 petalMat 共享同一个 Color 对象，setSeason 只改一处。 */
  const clusterMat = petalMat.clone();
  clusterMat.uniforms.uPetalColor = petalMat.uniforms.uPetalColor;
  clusterMat.uniforms.uAlphaK.value = 0.46;
  clusterMat.uniforms.uEdgeK.value = 0.52;
  mats.push(clusterMat);

  /* §36 树冠装饰加密：tips 实测只有 36 个，旧 `tips*5` 实际只生成 180 片
   * （`min(340,…)` 上限从未触发）。冠幅放大 1.32 后面积 ×1.74，若只加到 252
   * 密度反而下降 —— 画面读作「几根枯枝挂散点」，比改之前更秃。
   * 提到 tips*16≈576、花团 150→480（约 ×3.2），净密度约 ×1.8，才是「繁花」。
   * §37：改 5 主枝 / depth4 后 tips≈120，冠幅 121→197.5（面积 ×2.66），
   * 花点必须同比补齐才不秃：上限 600→1200、按 tips*12 采样，
   * 花团同步 480→960。冬季 setSeason 的 density 会把绝对量压回清疏。 */
  const count = Math.min(Math.round(1200 * HQ.densityK), Math.round(tips.length * 12 * HQ.densityK));
  // 花也要跟着树缩：树缩了 38%，花还是原尺寸就变成「树上的红气球」。
  // 但 7×12×TS 在这个机位只有 2px —— 放大到 14×21×TS 才读得出「点花」。
  const petalGeo = new THREE.PlaneGeometry(16 * TS, 24 * TS);
  const petals = new THREE.InstancedMesh(petalGeo, petalMat, count);
  const dummy = new THREE.Object3D();
  // 花点位置就是树冠的真实分布 —— 顺手统计出冠心与冠幅，
  // 供下面花团定位。用 p2 + 常数猜冠心，树一改尺寸就错位（上一版粉雾糊在树干上）。
  let sumX = 0, sumY = 0, sumZ = 0, maxR = 0, maxDy = 0;
  const tmpP = new THREE.Vector3();
  for (let i = 0; i < count; i++) {
    const t = tips[Math.floor(rng() * tips.length)] || p2;
    // 抖动 16×TS 时有明显花点飘在枝外，近看像「悬空的花」；12×TS 仍自然、但不离枝。
    dummy.position.copy(t).add(new THREE.Vector3(
      (rng() - 0.5) * 12 * TS, (rng() - 0.5) * 12 * TS, (rng() - 0.5) * 12 * TS));
    dummy.rotation.set(rng() * 0.7, rng() * Math.PI * 2, (rng() - 0.5) * 1.2);
    dummy.scale.setScalar(0.55 + rng() * 0.60);
    dummy.updateMatrix();
    petals.setMatrixAt(i, dummy.matrix);
    sumX += dummy.position.x; sumY += dummy.position.y; sumZ += dummy.position.z;
  }
  const crown = new THREE.Vector3(sumX / count, sumY / count, sumZ / count);
  for (let i = 0; i < count; i++) {
    petals.getMatrixAt(i, dummy.matrix);
    tmpP.setFromMatrixPosition(dummy.matrix);
    const dr = Math.hypot(tmpP.x - crown.x, tmpP.z - crown.z);
    if (dr > maxR) maxR = dr;
    const dy = Math.abs(tmpP.y - crown.y);
    if (dy > maxDy) maxDy = dy;
  }
  petals.instanceMatrix.needsUpdate = true;
  petals.renderOrder = 3;
  group.add(petals);

  /* 花团实例：聚在冠心球内，不摊到外圈（外圈一散就又成「枯枝挂点」）。
   * 48 片 × 1.3~2.4 倍的第一版在 900px 主画面里只有 7px，仍读作「几点淡红」。
   * 120 片铺满实测冠幅（maxR），单片 1.0~2.0 倍 —— 有间隙的密集点，
   * 远看是一团花，近看仍是点花，而不是一块红气球。 */
  /* §48 花团「同心化」：实测放大后花团 RMS 只有 [50, 63, 35]（竖长小球），
   * 而球化后的枝架是 [96, 61, 100] —— 花团既小了一圈、形状又相反，
   * 仰视时就读成「一团球浮在枝条上方」。两处系数配套放开：
   *   · 径向 0.80→1.05、z 压缩 0.72→0.95：横向铺到枝架量级，
   *     纵向仍按 u·maxDy·0.90，于是花团从竖长球变成近正球；
   *   · 面积约 ×1.7，实例 960→1280 补回密度，冬季才不会只剩几点霜。
   * 花团仍以实测 crown 为心、maxR / maxDy 为界，不写死任何坐标。 */
  const CL_N = Math.round(1280 * HQ.densityK);  // §37 960 → §48 1280：铺开后同比补量
  const clusters = new THREE.InstancedMesh(petalGeo, clusterMat, CL_N);
  for (let i = 0; i < CL_N; i++) {
    const a = rng() * Math.PI * 2, u = rng() * 2 - 1;
    const rr = (0.06 + rng() * 1.05) * maxR * Math.sqrt(1 - u * u);
    dummy.position.set(
      crown.x + Math.cos(a) * rr,
      crown.y + u * maxDy * 0.90,
      crown.z + Math.sin(a) * rr * 0.95);
    dummy.rotation.set(rng() * 0.5, rng() * Math.PI * 2, (rng() - 0.5) * 0.9);
    dummy.scale.setScalar(0.85 + rng() * 0.85);
    dummy.updateMatrix();
    clusters.setMatrixAt(i, dummy.matrix);
  }
  clusters.instanceMatrix.needsUpdate = true;
  clusters.renderOrder = 2;
  group.add(clusters);

  /* §36 树冠横向放大：以 (cx, LZ) 为枢轴，把树 / 花点 / 花团一起放大 x/z，
   * y 不动 —— 于是古树变矮胖、冠幅铺满整个山顶平台，却不拔高、不越天穹。
   * 三者都是绝对世界坐标的独立 mesh，用 scale + position 组合实现「任意枢轴缩放」：
   *   p' = K·p + pivot·(1-K)
   * 同一变换施加到三者 → 枝与花不脱节，仍是「花长在枝上」而不是飘在枝外。
   * 石台 / 板根也在 tree 几何里，会一起变宽，但半径仍远小于湖面 0.80R。 */
  const CROWN_OFF_X = cx * (1 - CROWN_K), CROWN_OFF_Z = LZ * (1 - CROWN_K);
  for (const m of [tree, petals, clusters]) {
    m.scale.set(CROWN_K, 1, CROWN_K);
    m.position.set(CROWN_OFF_X, 0, CROWN_OFF_Z);
  }
  /* 导出锚点必须同步：crown 是花点实测质心，halo / rays / 法阵 / 落花都以它为
   * 中心（position.copy 或 uCrown）。不跟着缩放就会停在旧冠心，光与装饰和树错位。
   * crownR 如实反映放大后的冠幅，四季粒子的横向 spread 才能铺满新树冠。 */
  crown.x = cx + (crown.x - cx) * CROWN_K;
  crown.z = LZ + (crown.z - LZ) * CROWN_K;
  const crownR = maxR * CROWN_K;

  /* 5. 溢流水舌：山脚仰视时湖的投影只有十几像素高，
        正面必须有一片「水从山顶溢出」的白，湖才成立 */
  const lip = makeFallRibbon({
    paper, inkDeep, inkMid,
    x: cx,
    yTop: LAKE_Y,                 // §29 水舌顶贴新水面
    yBot: cy - 2,
    zTop: LZ + R * 0.74,
    zBot: LZ + R * 0.98,
    width: 92,
    seed: 33.1,
    widthScale: 1.25,
  });
  group.add(lip.mesh);
  mats.push(lip.mat);

  /* 6. 豁口长瀑：接住水舌，一路垂到云海，量完主峰全高 */
  // 关键几何：主峰是「上收下张」的外扩体，底半径远大于顶半径。
  // 瀑布 z 必须跟着 profile 走 —— 顶贴顶半径、底贴底半径、中段按
  // (1-k)^topKeep 的同一幂次插值，否则下段会整条埋进山体（画面里只剩一截白）。
  const RB = basin.baseR ?? R / (basin.topKeep ?? 0.34);
  const fall = makeFallRibbon({
    paper, inkDeep, inkMid,
    x: cx,
    yTop: cy + 2,                 // §29 接住降到 cy-2 的水舌底
    yBot: 28,
    zTop: cz + R * 1.04,
    zBot: cz + RB * 1.07,
    curve: 0.62,
    width: 84,
    seed: 21.7,
    widthScale: 1.10,
  });
  group.add(fall.mesh);
  mats.push(fall.mat);

  /* 6b. 长瀑水沫：布片负责「水身」，粒子负责「水在动」。
     落差 1000m，粒子速度压到 0.19（约 5s 落到底）——再快就成了白色雨帘。 */
  const fallPart = createFallParticles({
    paper, inkDeep, inkMid,
    top: new THREE.Vector3(cx, cy + 2, cz + R * 1.04),
    bot: new THREE.Vector3(cx, 22, cz + RB * 1.07),
    width: 38, count: Math.round(3600 * HQ.densityK), seed: 4.7, speed: 0.19, size: 5.5, opacity: 0.52,
  });
  group.add(fallPart.points);
  mats.push(fallPart.mat);

  /* 6c. 水舌水沫：山顶溢流只有 25m 落差，速度必须快，否则像悬着的白颗粒 */
  const lipPart = createFallParticles({
    paper, inkDeep, inkMid,
    top: new THREE.Vector3(cx, LAKE_Y, LZ + R * 0.74),
    bot: new THREE.Vector3(cx, cy - 2, LZ + R * 0.99),
    width: 44, count: Math.round(420 * HQ.densityK), seed: 9.1, speed: 0.72, size: 6, opacity: 0.58,
  });
  group.add(lipPart.points);
  mats.push(lipPart.mat);

  /* 6. 水口石：遮住瀑布顶的硬边 */
  const MB = new Builder();
  for (let i = 0; i < 5; i++) {
    const s = (i - 2) * 21;    // §27：豁口加宽，水口石随之摊开
    // §29 水口石随水面整体下移 16；rng() 仍抽一次，序列消耗不变
    MB.tube([cx + s - 5, cy + 6, LZ + R * 0.64],
            [cx + s + 3, cy + 26 + rng() * 10, LZ + R * 0.72],
            9, 5, 6);
  }
  const mouthMat = makeSolidMat(paper, inkDeep, inkMid, 0.06);
  mats.push(mouthMat);
  const mouthGeo = new THREE.BufferGeometry();
  mouthGeo.setAttribute('position', new THREE.Float32BufferAttribute(MB.P, 3));
  mouthGeo.setAttribute('normal', new THREE.Float32BufferAttribute(MB.N, 3));
  mouthGeo.computeBoundingSphere();
  const mouth = new THREE.Mesh(mouthGeo, mouthMat);
  mouth.layers.enable(1);
  group.add(mouth);

  /* 季节：只换花色 / 花量 / 枝的薄染，几何一株不动。
   * InstancedMesh.count 可以直接改（不超过分配上限），不用重建实例矩阵。
   * 由 vista.apply(state) 调用，p0 与 p1 共用同一套季节口径。 */
  function setSeason(s) {
    const c = s && s.seasonCfg;
    const d = c?.petalDensity ?? 1;
    petalMat.uniforms.uPetalColor.value.copy(c?.petalColor || DEFAULT_PETAL);
    petals.count = Math.max(24, Math.round(count * d));
    // 花团是四季的主视觉，数量也跟着疏密走：春满冠、冬只剩薄薄一层雪。
    clusters.count = Math.max(10, Math.round(CL_N * d));
    treeMat.uniforms.uLeafColor.value.copy(c?.leafColor || DEFAULT_LEAF);
    treeMat.uniforms.uLeafK.value = c?.leafK ?? 0;
  }

  return {
    group,
    mats,
    fallMats: [fall.mat],
    basin,
    // 供 aura / sigil / seasonfx 定位：冠心是花瓣实例实测、再按 §36 的
    // 枢轴缩放同步过的，神光背轮 / 天穹法阵 / 四季粒子都以它为锚，
    // 树冠放大或整体左移后三者不会停在旧位置。
    crown,
    crownR,        // = maxR * CROWN_K，放大后冠幅（给四季粒子铺满新树冠）
    // §36/§37 联动解耦：神光背轮 / 星芒 / 天穹法阵的尺寸是 §29/§30/§33
    // 精调过的，用户明确要求过「光芒线条不宜太长」。
    // §36 用「放大前冠幅 maxR」当锚点；§37 改 5 主枝、张角 >180° 后 maxR
    // 明显变大，若继续传 maxR 会把 rays / 法阵一起撑大（违背上一条要求）。
    // 因此改成不随树形漂移的固定基准 R*1.02 ≈ 91.8（= §36 实测 fxR 91.7），
    // 保持 rays≈743、法阵≈530；树冠再大，神光与法阵尺寸岿然不动。
    fxR: R * 1.02,
    treeScale: TS,
    triangles: (B.P.length + TB.P.length + MB.P.length) / 9,
    setSeason,
    petalMat,
    petals,
    clusterMat,
    clusters,
    treeMat,
  };
}
