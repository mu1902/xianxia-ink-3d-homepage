import { HQ } from './hq.js';
import * as THREE from 'three';

/*
 * 四季特效：一个 Points 系统，形状 / 方向 / 速度 / 颜色全由 uniform 切换。
 * 与天气完全解耦 —— 雨丝、雪粒由 weather 驱动；这里由 season 驱动，
 * 所以大晴天也能「落花」「落叶」，不会一换天气季节就没了。
 *
 *   春 = 粉色花瓣，翻转飘落（有淡墨边，浅纸上才看得见）
 *   夏 = 流萤，淡金微光向上浮、明灭（发光体不勾墨边）
 *   秋 = 赭色落叶，细长带中脉，横向飘移最大
 *   冬 = 霜晶，稀疏冷青菱形，缓落微闪（与「雪天」的大范围雪粒不是一回事）
 *
 * 全部在 GPU 里算生命周期 + 自旋，CPU 不逐帧更新点位。
 * 形状在片元里旋转：Points 无法逐点旋转，但旋转 gl_PointCoord 等价且零成本。
 */

const SFX_VERT = /* glsl */`
  attribute float aSeed;
  attribute float aSize;

  uniform float uTime;
  uniform float uSpeed;
  uniform float uY0;       // 起点高度（下落季在上、上浮季在下）
  uniform float uY1;       // 终点高度
  uniform float uSpread;
  uniform float uDrift;
  uniform float uHug;       // §26：>0 时横向分布向冠心聚拢（冬霜晶贴树，不漫天飞）
  uniform float uSizeK;
  uniform vec3  uCrown;

  varying float vFade;
  varying float vSeed;
  varying float vRot;
  varying float vSpin;

  void main(){
    float sp = 0.62 + 0.76 * fract(aSeed * 5.73);
    float p  = fract(aSeed + uTime * uSpeed * sp);

    // 同雪 / 雨 / 灵光尘：三个维度用不同哈希，避免规则虚线网格
    float h1 = fract(sin(aSeed * 127.1) * 43758.5453);
    float h2 = fract(sin(aSeed * 311.7) * 43758.5453);
    float h3 = fract(sin(aSeed *  74.7) * 43758.5453);

    // uHug：把均匀分布压向冠轴。pow(|v|, 1+k) 让多数粒子靠近中心，
    // 冬霜晶因此读作「枝上凝霜」而不是「漫天飞霜」（§26）。
    float hx = sign(h1 - 0.5) * pow(abs(h1 - 0.5), 1.0 + uHug * 1.6);
    float hz = sign(h2 - 0.5) * pow(abs(h2 - 0.5), 1.0 + uHug * 1.6);

    vec3 pos = vec3(
      uCrown.x + hx * uSpread
               + sin(p * 6.28318 * 1.7 + aSeed * 37.0) * uDrift,
      mix(uY0, uY1, p),
      uCrown.z + hz * uSpread * 0.85
               + cos(p * 6.28318 * 1.4 + aSeed * 19.0) * uDrift * 0.8);

    vec4 mv = viewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mv;

    // 下限 5px：花瓣 / 叶片低于 4px 会被 Kuwahara 当成边缘纹理拉成斜线
    gl_PointSize = clamp(aSize * uSizeK / max(1.0, -mv.z), 5.0, 16.0);

    vFade = smoothstep(0.0, 0.10, p) * (1.0 - smoothstep(0.86, 1.0, p));
    vSeed = aSeed;
    vRot  = h3 * 6.28318;
    vSpin = (h3 - 0.5) * 3.2;
  }`;

const SFX_FRAG = /* glsl */`
  uniform vec3  uPaper;
  uniform vec3  uInkMid;
  uniform vec3  uColor;
  uniform float uMode;      // 0春 1夏 2秋 3冬
  uniform float uTime;
  uniform float uAlphaK;

  varying float vFade;
  varying float vSeed;
  varying float vRot;
  varying float vSpin;

  void main(){
    vec2 q = gl_PointCoord - 0.5;
    float a = vRot + uTime * vSpin;
    float c = cos(a), s = sin(a);
    vec2 p = vec2(q.x * c - q.y * s, q.x * s + q.y * c);

    vec3 col;
    float alpha;

    if (uMode < 0.5) {
      /* 春：一端略收的花瓣 —— 竖向椭圆，粉，淡墨勾边 */
      float shape = length(vec2(p.x * 1.55, p.y * 2.45));
      if (shape > 0.50) discard;
      col = mix(uColor, uPaper, 0.10);
      col = mix(col, uInkMid, smoothstep(0.34, 0.50, shape) * 0.30);
      alpha = (1.0 - smoothstep(0.30, 0.50, shape)) * 0.92;

    } else if (uMode < 1.5) {
      /* 夏：流萤 —— 柔光圆点，明灭，无墨边（发光体不该有轮廓） */
      float d = length(p * 2.0);
      if (d > 1.0) discard;
      float g = exp(-d * d * 3.4);
      col = mix(uColor, uPaper, 0.14);
      float tw = 0.40 + 0.60 * sin(uTime * 2.1 + vSeed * 71.0);
      alpha = g * tw * 0.92;

    } else if (uMode < 2.5) {
      /* 秋：细长落叶 + 中脉墨线，横飘幅度最大 */
      float shape = length(vec2(p.x * 1.95, p.y * 3.05));
      if (shape > 0.50) discard;
      col = uColor;
      float vein = exp(-abs(p.x) * 88.0) * 0.32;
      col = mix(col, uInkMid, vein + smoothstep(0.36, 0.50, shape) * 0.34);
      alpha = (1.0 - smoothstep(0.34, 0.50, shape)) * 0.94;

    } else {
      /* 冬：菱形霜晶，冷青，微闪 */
      float shape = (abs(p.x) + abs(p.y)) * 2.6;
      if (shape > 0.50) discard;
      col = mix(uColor, uPaper, 0.10);
      col = mix(col, uInkMid, smoothstep(0.32, 0.50, shape) * 0.36);
      // §29 闪烁下限 0.68→0.80、峰值系数 0.90→1.00：旧版一半时间霜晶接近透明
      float tw = 0.80 + 0.20 * sin(uTime * 1.25 + vSeed * 57.0);
      alpha = (1.0 - smoothstep(0.30, 0.50, shape)) * 1.00 * tw;
    }

    gl_FragColor = vec4(col, clamp(alpha * vFade * uAlphaK, 0.0, 1.0));
  }`;

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * @param {object} o paper / inkMid / crown(Vector3) / crownR / count
 * @returns { points, mat, apply(s) }
 */
export function createSeasonFX(o = {}) {
  const crown = o.crown || new THREE.Vector3();
  const crownR = o.crownR || 50;
  // §30 冬季横向铺开约 3.1 倍后密度会被稀释，容量从 620 提到 1600，
  // 让冬霜晶 n 可以抬到 1200 而不截断（vista 未传 count，用这里的默认值）。
  const MAX = Math.max(200, Math.round((o.count ?? 1600) * HQ.densityK));
  const rng = rngFrom(o.seed ?? 20261127);
  const pos = new Float32Array(MAX * 3);
  const seed = new Float32Array(MAX);
  const size = new Float32Array(MAX);
  for (let i = 0; i < MAX; i++) {
    seed[i] = rng();
    size[i] = 2.0 + rng() * 3.2;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: SFX_VERT,
    fragmentShader: SFX_FRAG,
    uniforms: {
      uPaper:  { value: o.paper || new THREE.Color('#F8F6EF') },
      uInkMid: { value: o.inkMid || new THREE.Color('#5A584F') },
      uColor:  { value: new THREE.Color('#C97A76') },
      uMode:   { value: 0 },
      uTime:   { value: 0 },
      uAlphaK: { value: 0.85 },
      uSpeed:  { value: 0.05 },
      uY0:     { value: crown.y + 300 },
      uY1:     { value: crown.y - 260 },
      uSpread: { value: crownR * 4.6 + 180 },
      uDrift:  { value: 42 },
      uHug:    { value: 0 },
      // 1400 时主峰机位只有 3.9px（被 clamp 到 5），密而小 = 噪点；
      // 3200 让中景花瓣落在 6~9px，登顶近景封顶 16px。
      uSizeK:  { value: 3200 },
      uCrown:  { value: crown.clone() },
    },
    transparent: true, depthWrite: false, depthTest: true,
    blending: THREE.NormalBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 3;
  points.layers.disable(1);      // 不描边：花瓣被勾一圈就成标本了

  /* 四季档：数量 / 方向 / 速度 / 飘移 / 颜色。
   * y0>y1 = 下落（春秋冬）；y0<y1 = 上浮（夏流萤）。
   * §27 把上沿从 +210 / 夏 +380 压到 ≈1 冠半径（+88~92）。
   * §28 用户仍嫌「特效范围太高、超过树冠」：crown 是花点质心，冠顶只到
   *   crown.y + 0.9*maxDy（≈+85），+92 恰好压在冠沿甚至略高。再收一档到
   *   +38~42（明确在冠内），夏季流萤上浮终点同样收到 +40，横向 spread 再收约 20%，
   *   让四季粒子整体落在树冠球内，读作「这棵树在落花 / 凝霜」。 */
  /* §36 冠幅放大 1.32 倍后 uSpread 同比变宽、横向面积约 ×1.74，粒子会被摊薄；
   * 春夏秋的 n 提到 1.6 倍左右才读得出「更茂盛」，冬季反而略降 —— 配合花团
   * density 0.30，让冬天是「清疏几片霜」而不是跟着一起变密。 */
  const MODES = {
    spring: { mode: 0, n: Math.round(720 * HQ.densityK), color: '#C0686A', dy0:   42, dy1: -190, spread: 2.5, drift: 42, speed: 0.050 },
    summer: { mode: 1, n: Math.round(780 * HQ.densityK), color: '#E3C878', dy0:  -80, dy1:   40, spread: 2.2, drift: 24, speed: 0.036 },
    autumn: { mode: 2, n: Math.round(740 * HQ.densityK), color: '#B9602E', dy0:   42, dy1: -200, spread: 2.6, drift: 58, speed: 0.044 },
    // 冬霜晶不能用 #8FA2B0：与纸底同族，落在白纸上等于没画。
    // 白天压到 #6E8598（比纸暗才看得见），夜里再 lerp 到冷白。
    // §30 用户「神树动效太窄，树冠更宽，只有中间部分才有东西下落」：
    //   根因是 §26 的 hug 0.65 + spread 1.15 双重压缩 ——
    //   uSpread = 94.2*1.15+30 = 138，hx_max = 0.5^(1+0.65*1.6) = 0.243，
    //   实际 x 只到 ±33.6，而树冠半径 crownR = 94.2 → 仅覆盖 36%，
    //   所以画面上读作「树冠中间一条竖窄带」。
    //   放宽 spread 2.1 / hug 0.08 → uSpread ≈228、hx_max ≈0.457 → x ≈ ±104，
    //   刚好铺满并略越冠沿；n 600→1200 补回被摊薄的密度，drift 略增让飘落更活。
    //   dy0 / dy1 一个不动：上轮「特效不超过树冠高度」是硬要求，这里只放宽横向。
    // §36 冬季「酌情稀疏」：n 1200→560，霜晶点数 5000→4200、横向更贴枝。
    //   霜晶是大颗粒、alpha 1.0，不改数量的话冬季反而是四季里最密的一团
    //   （与用户「冬稀」相反）。压到 560 读作「枝上薄薄一层霜」，仍够显形，
    //   不会退回 §29 之前「一半时间接近透明」的看不见。
    winter: { mode: 3, n: Math.round(560 * (HQ.level === 'std' ? 1 : HQ.level === 'high' ? 1.5 : 2)), color: '#4A6478', dy0:   40, dy1: -110, spread: 2.1, drift: 16, speed: 0.030, hug: 0.08, sizeK: 4200 },
  };

  return {
    points,
    mat,
    apply(s) {
      const m = MODES[s.season] || MODES.spring;
      const u = mat.uniforms;
      u.uMode.value = m.mode;
      u.uColor.value.set(m.color);
      // 冬霜晶在夜里要转冷白：白天 #7C93A3 靠墨边在浅纸上站得住，
      // 夜里纸色压到 #A7B8C4，同一个灰青就糊进去了。
      if (m.mode === 3) {
        u.uColor.value.lerp(new THREE.Color('#DCE9F0'), (s.moonK ?? 0) * 0.72);
      }
      u.uY0.value = crown.y + m.dy0;
      u.uY1.value = crown.y + m.dy1;
      // §28 再收一档：非 hug 常数 130→100、hug 季 40→30，横向不越树冠
      u.uSpread.value = crownR * m.spread + (m.hug ? 30 : 100);
      u.uHug.value = m.hug || 0;
      // 范围收窄后主画面树冠只有 ~12px，霜晶若不放大就会被 Kuwahara 抹平；
      // 只提点尺寸、不提横向范围，保持「枝上凝霜」不越出树冠。
      u.uSizeK.value = m.sizeK || 3200;
      u.uDrift.value = m.drift;
      u.uSpeed.value = m.speed;
      geo.setDrawRange(0, Math.min(MAX, m.n));

      const night = s.moonK ?? 0;
      // 夜里：流萤更亮，落叶落花略压（免得和月华抢）；雨雪天整体让位给天气粒子
      const wet = s.weather === 'rain' || s.weather === 'storm' ? 0.55
                : s.weather === 'snow' ? 0.80 : 1;
      // 流萤白天也不能是 0.62：白纸上几乎看不见，等于夏季没有特效。
      // 0.78 起，夜里再加一档（夏夜流萤才是本体）。
      // 冬霜晶不随夜降 —— 它靠「昼暗夜亮」换色来保持对比，不靠压 alpha。
      u.uAlphaK.value = (m.mode === 1 ? 0.78 + 0.22 * night
        : m.mode === 3 ? 1.0
          : 0.92 - 0.18 * night) * wet;
    },
  };
}
