import * as THREE from 'three';

/*
 * 天穹法阵 + 环山符文 + 建筑悬浮提示。
 *
 * 【§25 改版】法阵不再是 clip-space 屏幕贴片。
 *   用户原话：「魔法阵不是固定在眼前，是平行在神树的正上方，可以随视角变化的」。
 *   所以法阵现在是一枚**世界空间的水平圆盘**：锚在 summit.crown（花瓣实例实测
 *   冠心）正上方，rotation.x ≈ -90°，与地面平行。相机转动 / 升降 / 俯仰时，
 *   它由透视自然变成扁椭圆或正圆，山体与云层按深度真正遮挡它 —— 这才是「随
 *   视角变化」，不是把 alpha 乘个系数假装变化。
 *
 *   【§26】用户要求「保持水平，和神树保持相对垂直关系」：盘面不再向山下微倾，
 *   rotation.x = -90° 严格水平，法线竖直 +y，与神树主干共轴且垂直。
 *   初始仰视机位下阵形会压成扁椭圆 —— 这是水平圆盘的几何必然，也正是「悬在
 *   树顶正上方的华盖」该有的样子；转到临空俯瞰时自然恢复正圆。
 *   环线 / 刻度仍保留加粗一档：世界空间下阵只有百来像素，细线会被 Kuwahara 抹平。
 *
 *   俯视淡出（uViewK）已删除：那是屏幕贴片时代的补丁，世界物件不需要。
 *
 * 其余光语言沿用：
 *   1) 不用 AdditiveBlending：纸白底上加色会过曝成白斑，NormalBlending + 淡金混色。
 *   2) 亮纸用墨、暗纸用白：白天深赭金，夜里亮金。
 *   3) 峰值 alpha 夹 0.68，显现时也半透明。
 *   4) 波动三层：呼吸胀缩 + 环上流光 + 径向涟漪 + 环体扭动。
 *
 * 三套图案全程序化 GLSL，不依赖字体 / 贴图。
 */

const GLYPH_GLSL = /* glsl */`
#define TAU 6.2831853
float sdSeg(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / max(dot(ba, ba), 1e-6), 0.0, 1.0);
  return length(pa - ba * h);
}
float sdBox(vec2 p, vec2 b){
  vec2 d = abs(p) - b;
  return length(max(d, 0.0)) + min(max(d.x, d.y), 0.0);
}
float band(float r, float a, float b){
  return smoothstep(a - 0.012, a + 0.012, r)
       * (1.0 - smoothstep(b - 0.012, b + 0.012, r));
}
`;

function baseUniforms() {
  return {
    uLineDay:   { value: DAY_LINE.clone() },
    uLineNight: { value: NIGHT_LINE.clone() },
    uGoldDay:   { value: DAY_GOLD.clone() },
    uGoldNight: { value: NIGHT_GOLD.clone() },
    uTime:      { value: 0 },
    uNight:     { value: 0 },
    uAlphaK:    { value: 0.62 },
    uForce:     { value: 0 },
  };
}

/* ---------- 天穹法阵（世界空间水平 Plane） ---------- */
const SIGIL_VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv = uv;
  /* §29 遗留 #1：水平盘仰视时远端（uv.y→1 / 世界 -z）必然被画框裁掉约 1/3。
   * 与其降高度（会贴近树冠、和光晕叠得更狠），不如在顶点阶段把远端半盘
   * 沿局部 y 压 26%：整阵落进画框，盘面 rotation 仍是 -90° 严格水平、
   * 与神树主干垂直，R / H 都不变（仍满足「更高、大一倍以上」）。
   * 水平盘仰视本来就被压扁成椭圆，这点额外压缩符合透视，不违和。 */
  vec3 pos = position;
  // 全盘沿局部 y 压到 0.78（水平盘仰视本就该扁），远端再压 0.80 → 0.62：
  // 白天实拍 0.26 只压远端仍裁掉近半，这一档才把上缘真正收进画框。
  pos.y *= 0.78 * (1.0 - 0.20 * smoothstep(0.40, 1.0, uv.y));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`;

const SIGIL_FRAG = /* glsl */`
${GLYPH_GLSL}
uniform vec3  uLineDay, uLineNight;
uniform vec3  uGoldDay, uGoldNight;
uniform float uTime;
uniform float uNight;
uniform float uAlphaK;
uniform float uForce;      // 1 = 强制全显（无头截图验证用）
varying vec2 vUv;

void main(){
  // 世界圆盘：vUv 直接映射成 [-1,1]，尺寸由 mesh.scale 决定，
  // 不再有 uAspect / uCenterY / uRadius 那套屏幕定位。
  vec2 p = (vUv - 0.5) * 2.0;
  float t = uTime;

  // 波动①：整体呼吸式胀缩
  float breathe = 1.0 + 0.022 * sin(t * 0.52);
  float r = length(p) / breathe;
  float ang = atan(p.y, p.x);
  // 波动②：环体沿角度起细浪
  r += 0.014 * sin(t * 0.85 + ang * 6.0);

  // 世界空间下阵在画面里只两三百像素、还被透视压扁：线宽从屏幕版
  // 0.016 加到 0.042，刻度减到 16 道、环带符文减到 12 组，否则成一圈灰齿。
  float w = 0.042;
  float ring1 = 1.0 - smoothstep(w,        w + 0.016,        abs(r - 0.98));
  float ring2 = 1.0 - smoothstep(w * 0.80, w * 0.80 + 0.016, abs(r - 0.86));
  float ring3 = 1.0 - smoothstep(w * 0.70, w * 0.70 + 0.016, abs(r - 0.50));

  float tk = abs(fract((ang / TAU + 0.5) * 16.0 + 0.5) - 0.5);
  float ticks = (1.0 - smoothstep(0.04, 0.13, tk)) * band(r, 0.865, 0.975);

  // 4 道十字辐条：8 道在远处采样会连成一个六边形「蜂窝」，
  // 4 道才读作「阵」，也不会把阵心堵死。
  float spokes = (1.0 - smoothstep(0.04, 0.15, abs(sin(ang * 2.0 + t * 0.035))))
               * band(r, 0.26, 0.50) * 0.55;

  float g1 = abs(fract((ang / TAU + 0.5) * 12.0 + 0.50) - 0.5);
  float g2 = abs(fract((ang / TAU + 0.5) * 12.0 + 0.18) - 0.5);
  float glyph = (1.0 - smoothstep(0.10, 0.30, g1)) * band(r, 0.60, 0.70)
              + (1.0 - smoothstep(0.12, 0.34, g2)) * band(r, 0.72, 0.82);

  float core  = 1.0 - smoothstep(0.024, 0.056, r);
  float inner = 1.0 - smoothstep(w * 0.62, w * 0.62 + 0.016, abs(r - 0.15));

  float stroke = clamp(
      ring1 + ring2 * 0.90 + ring3 * 0.80 + ticks * 0.75
    + spokes * 0.80 + glyph * 0.60 + inner * 0.80 + core, 0.0, 1.0);

  // 只留三道环的窄晕 + 外环一层弱 bloom，不填盘（大弥散 = 黄饼）。
  float halo = exp(-abs(r - 0.98) * 52.0) * 0.40
             + exp(-abs(r - 0.86) * 44.0) * 0.26
             + exp(-abs(r - 0.50) * 36.0) * 0.16;
  halo += exp(-abs(r - 0.98) * 14.0) * 0.11;

  // 波动③：沿环跑的流光 + 径向涟漪
  float flow   = 0.5 + 0.5 * sin(ang * 6.0 - t * 0.95);
  float ripple = 0.5 + 0.5 * sin(r * 40.0 - t * 1.55);
  float lightK = 0.55 + 0.45 * mix(flow, ripple, 0.42);

  // 时隐时现：14s 主周期叠两层非整数拍扰动，留 0.14 残影。
  float cyc = 0.5 + 0.5 * sin(t * 0.44 + 0.7);
  float irr = 0.5 + 0.5 * sin(t * 0.17 + 2.1) * sin(t * 0.091 + 1.3);
  float reveal = smoothstep(0.30, 0.80, cyc * 0.72 + irr * 0.28);
  reveal = 0.14 + 0.86 * reveal;
  reveal = mix(reveal, 1.0, uForce);

  vec3 lineC = mix(uLineDay, uLineNight, uNight);
  vec3 goldC = mix(uGoldDay, uGoldNight, uNight);
  vec3 col = mix(lineC, goldC, clamp(halo * 1.80 + stroke * 0.15, 0.0, 1.0));
  // 白芯只做「芯」不做「面」：0.40 那版线在纸白上直接消失。
  col = mix(col, vec3(1.0), pow(stroke, 3.0) * 0.20);

  // §29 遗留 #1(b)：远端阵纹轻轻淡出，读作「没入云天」；
  // 也让放大后的法阵与淡金光晕在强制全显时不至于两条金线硬碰硬。
  float farFade = 1.0 - 0.40 * smoothstep(0.55, 1.0, vUv.y);
  float a = (stroke * 0.85 + halo * 0.40) * lightK * reveal * uAlphaK * farFade;
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.68));
}`;

/* ---------- 环山符箓（世界空间 billboard） ---------- */
const RUNE_VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const RUNE_FRAG = /* glsl */`
${GLYPH_GLSL}
uniform vec3  uLineDay, uLineNight;
uniform vec3  uGoldDay, uGoldNight;
uniform float uTime;
uniform float uNight;
uniform float uAlphaK;
uniform float uForce;
uniform float uSeed;
uniform float uPhase;
varying vec2 vUv;

void main(){
  vec2 p = (vUv - 0.5) * 2.0;
  float t = uTime;
  float s = uSeed;
  p.x += 0.038 * sin(p.y * 5.0 + t * 1.05 + s * 9.0);

  float d = abs(sdBox(p, vec2(0.44, 0.82)));
  float frame = 1.0 - smoothstep(0.018, 0.052, d);

  float line = sdSeg(p, vec2(0.0, -0.60), vec2(0.0, 0.58));
  line = min(line, sdSeg(p, vec2(-0.26, 0.56), vec2(0.26, 0.56)));
  line = min(line, sdSeg(p, vec2(-0.22 + 0.10 * sin(s * 7.0), 0.30), vec2(0.20, 0.30)));
  line = min(line, sdSeg(p, vec2(-0.20, 0.06), vec2(0.24 + 0.06 * sin(s * 11.0), -0.02)));
  line = min(line, sdSeg(p, vec2(-0.15, -0.30), vec2(0.18, -0.36)));
  line = min(line, sdSeg(p, vec2(-0.28, -0.58), vec2(-0.06, -0.68)));
  line = min(line, sdSeg(p, vec2(0.06, -0.68), vec2(0.28, -0.58)));
  float stroke = 1.0 - smoothstep(0.020, 0.060, line);
  stroke = max(stroke, frame);

  float stars = 0.0;
  for (int i = 0; i < 3; i++) {
    float sx = (float(i) - 1.0) * 0.19;
    stars = max(stars, 1.0 - smoothstep(0.020, 0.055, length(p - vec2(sx, 0.70))));
  }
  stroke = max(stroke, stars * 0.90);

  float halo = exp(-line * 18.0) * 0.42 + exp(-d * 12.0) * 0.30;
  float flow = 0.5 + 0.5 * sin(p.y * 9.0 - t * 1.55 + uPhase);
  float lightK = 0.55 + 0.45 * flow;

  float cyc = 0.5 + 0.5 * sin(t * 0.50 + uPhase);
  float reveal = smoothstep(0.26, 0.82, cyc);
  reveal = 0.12 + 0.88 * reveal;
  reveal = mix(reveal, 1.0, uForce);

  vec3 lineC = mix(uLineDay, uLineNight, uNight);
  vec3 goldC = mix(uGoldDay, uGoldNight, uNight);
  vec3 col = mix(lineC, goldC, clamp(halo * 1.40 + stroke * 0.20, 0.0, 1.0));
  col = mix(col, vec3(1.0), pow(stroke, 3.0) * 0.26);

  float a = (stroke * 0.85 + halo * 0.36) * lightK * reveal * uAlphaK;
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.68));
}`;

/* ---------- 建筑悬浮提示：脉动金环 + 常驻微光点 ---------- */
const HOVER_FRAG = /* glsl */`
${GLYPH_GLSL}
uniform vec3  uLineDay, uLineNight;
uniform vec3  uGoldDay, uGoldNight;
uniform float uTime;
uniform float uNight;
uniform float uAlphaK;
uniform float uOn;        // 0→1 淡入，0→0 淡出（JS 平滑推进）
uniform float uKind;      // 1 = hover 环；0 = 常驻微光点
uniform float uPhase;
varying vec2 vUv;

void main(){
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  float t = uTime;
  vec3 lineC = mix(uLineDay, uLineNight, uNight);
  vec3 goldC = mix(uGoldDay, uGoldNight, uNight);

  if (uKind < 0.5) {
    // 常驻微光点：一颗柔光 + 一圈极淡的「可点」外环，呼吸很慢
    float g = exp(-r * r * 7.0);
    float rim = (1.0 - smoothstep(0.36, 0.44, r)) * (1.0 - smoothstep(0.22, 0.30, r));
    float a = (g * 0.70 + rim * 0.22) * uAlphaK * (0.72 + 0.28 * sin(t * 1.1 + uPhase));
    vec3 col = mix(lineC, goldC, 0.55);
    gl_FragColor = vec4(col, clamp(a, 0.0, 0.42));
    return;
  }

  // hover 环：双环 + 四角刻度 + 中心点，旋转 + 呼吸，读作「此处可入」
  float ang = atan(p.y, p.x);
  float spin = t * 0.55;
  float pulse = 1.0 + 0.07 * sin(t * 2.4);
  float rr = r / pulse;

  float outer = 1.0 - smoothstep(0.026, 0.070, abs(rr - 0.72));
  // 四段弧留缺口，别做成实心圈
  float arc = step(0.16, abs(sin(ang * 2.0 + spin)));
  outer *= mix(0.30, 1.0, arc);
  float inner = 1.0 - smoothstep(0.020, 0.056, abs(rr - 0.56));

  float a4 = abs(fract((ang / TAU + 0.5) * 4.0 + 0.5) - 0.5);
  float tick = (1.0 - smoothstep(0.03, 0.11, a4)) * band(rr, 0.74, 0.88);
  float core = 1.0 - smoothstep(0.035, 0.075, r);

  float stroke = clamp(outer + inner * 0.70 + tick * 0.95 + core, 0.0, 1.0);
  float halo = exp(-abs(rr - 0.72) * 24.0) * 0.38 + exp(-r * r * 4.0) * 0.14;
  float a = (stroke * 0.92 + halo * 0.50) * uAlphaK * uOn;
  vec3 col = mix(lineC, goldC, clamp(halo * 1.60 + stroke * 0.30, 0.0, 1.0));
  col = mix(col, vec3(1.0), pow(stroke, 3.0) * 0.18);
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.92));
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

// 主峰四周 + 高空。刻意避开正对镜头的画面中心，免得符箓糊住山体。
const LAYOUT = [
  [ -900, 1300,  -200, 250],   // 左上
  [ 1250, 1350,  -700, 265],   // 右上
  [-1050,  760,  -900, 240],   // 左中
  [ 1120,  700,  -950, 245],   // 右中
  [-1150,  480,  -600, 220],   // 左下
  [ 1180,  430,  -700, 225],   // 右下
];

const _dir = new THREE.Vector3();

const DAY_LINE   = new THREE.Color('#7E5E22');  // 深赭金：白纸上只有压到这个深度才立得住
const NIGHT_LINE = new THREE.Color('#F7E7BC');  // 冷青纸上转亮金
const DAY_GOLD   = new THREE.Color('#F8E8BE');
const NIGHT_GOLD = new THREE.Color('#FFF6DA');

/**
 * @param {object} o camera / paper / inkMid / crown(Vector3) / crownR
 * @returns { group, mats, sigil, runes, apply(s), update(t, camera), forceReveal(v), setTilt(rad) }
 */
export function createSigils(o = {}) {
  const camera = o.camera;
  const crown  = o.crown  || new THREE.Vector3(0, 1200, 0);
  const crownR = o.crownR || 80;
  const group = new THREE.Group();

  /* ① 天穹法阵：世界空间水平圆盘，锚在神树冠心正上方 */
  const sigilMat = new THREE.ShaderMaterial({
    vertexShader: SIGIL_VERT,
    fragmentShader: SIGIL_FRAG,
    uniforms: baseUniforms(),
    transparent: true,
    depthTest: true,          // 世界物件：山体与云层按深度真正遮挡
    depthWrite: false,
    side: THREE.DoubleSide,   // 从下往上仰视也能看到阵底
  });
  const sigil = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), sigilMat);
  sigil.frustumCulled = false;
  sigil.renderOrder = 3;      // 与符箓同层，排在实体之后
  // 世界半径 / 高度：初始机位 (-1, 236, 1360)、冠心 (-27, 1232, 27)、fov 58。
  // §27 用户：「魔法阵可以再高一点，再大一倍以上」。
  //   旧 R = 2.0*冠径+76（=264，直径 529）读作贴在树冠上的一枚小环；
  //   现 R = 4.6*冠径+108（≈541，直径 ≈1082，正好 2.05 倍），
  //   H 从 0.75 冠径抬到 1.1 冠径+22（≈126，阵心 y≈1358），
  //   才是「悬在神树上方的天穹华盖」而非树顶小帽。
  //   水平盘仰视压缩后上缘会被画框裁掉一部分 —— 这本来就是「天外之阵」该有的
  //   样子，且直径翻倍后可见的环弧比旧版更完整、更有气势。
  // 阵心仍与冠心共轴（crown.x / crown.z），盘面严格水平，与神树主干保持垂直。
  const R = crownR * 4.6 + 108;
  const H = crownR * 1.10 + 22;
  sigil.scale.setScalar(R);
  sigil.position.set(crown.x, crown.y + H, crown.z);
  /* §26：严格水平。tilt=0 时 rotation.x=-90°，盘面法线 +y，
   * 与神树主干（竖直）构成垂直关系；锚点 (crown.x, crown.y+H, crown.z)
   * 与冠心共轴，所以「法阵在树正上方、盘面水平」两件事都成立。
   * 不再为了仰视可读性把盘面朝山下低头 —— 那个 -0.32 正是用户说的「角度问题」。 */
  let tilt = 0;
  const applyTilt = () => sigil.rotation.set(-Math.PI / 2 + tilt, 0, 0);
  applyTilt();
  group.add(sigil);

  /* ② 环山符箓 */
  const rng = rngFrom(20261126);
  const runeGeo = new THREE.PlaneGeometry(1, 1);
  const runeMats = [];
  const runes = [];
  for (let i = 0; i < LAYOUT.length; i++) {
    const L = LAYOUT[i];
    const mat = new THREE.ShaderMaterial({
      vertexShader: RUNE_VERT,
      fragmentShader: RUNE_FRAG,
      uniforms: {
        ...baseUniforms(),
        uSeed:  { value: rng() * 13.7 + i * 0.31 },
        uPhase: { value: rng() * 6.283 },
      },
      transparent: true,
      depthTest: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });
    const mesh = new THREE.Mesh(runeGeo, mat);
    mesh.scale.set(L[3] * 0.62, L[3], 1);
    mesh.position.set(L[0], L[1], L[2]);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;
    group.add(mesh);
    runeMats.push(mat);
    runes.push({
      mesh,
      cfg: {
        x: L[0], y: L[1], z: L[2],
        ph: rng() * 6.283,
        ax: 18 + rng() * 20, ay: 22 + rng() * 26, az: 12 + rng() * 14,
        dx: 0.17 + rng() * 0.10, dy: 0.28 + rng() * 0.14, dz: 0.13 + rng() * 0.09,
      },
    });
  }

  const mats = [sigilMat, ...runeMats];

  return {
    group, mats, sigil, runes,
    anchor: sigil.position.clone(),
    radius: R,
    height: H,

    /** 昼夜 / 天气联动：夜里更亮，雨雪压淡（法力被雨打散）。 */
    apply(s) {
      const night = s.moonK ?? 0;
      const wet = s.weather === 'rain' || s.weather === 'storm' ? 0.45
                : s.weather === 'overcast' ? 0.70
                  : s.weather === 'mist' ? 0.78 : 1.0;
      const base = (0.88 - 0.06 * night) * wet;
      sigilMat.uniforms.uNight.value = night;
      sigilMat.uniforms.uAlphaK.value = base;
      for (const m of runeMats) {
        m.uniforms.uNight.value = night;
        m.uniforms.uAlphaK.value = base * 1.25;
      }
    },

    /** 漂浮 + billboard + 微摆。uTime 由 vista.update 统一推进。 */
    update(t, cam) {
      for (const r of runes) {
        const c = r.cfg;
        r.mesh.position.set(
          c.x + Math.sin(t * c.dx + c.ph) * c.ax,
          c.y + Math.sin(t * c.dy + c.ph * 1.3) * c.ay,
          c.z + Math.cos(t * c.dz + c.ph) * c.az,
        );
        if (cam) r.mesh.quaternion.copy(cam.quaternion);
        r.mesh.rotateZ(Math.sin(t * 0.24 + c.ph) * 0.09);
      }
    },

    /** 无头截图验证用：强制全显，绕开 14s 显隐周期。 */
    forceReveal(v) {
      for (const m of mats) m.uniforms.uForce.value = v ? 1 : 0;
    },

    /** 调试用倾角：默认 0 = 严格水平（§26 定档）；非 0 仅用于验证透视，勿改回。 */
    setTilt(rad) { tilt = rad; applyTilt(); return tilt; },
    getTilt() { return tilt; },
  };
}

/**
 * 建筑悬浮提示：一枚跟随热点的脉动金环 + 若干常驻微光点。
 * 与法阵共用同一套淡金配色，视觉上属于「山中的灵光」而不是网页 UI。
 */
export function createHoverFX(o = {}) {
  const camera = o.camera;
  const hotspots = o.hotspots || [];
  const group = new THREE.Group();
  const mats = [];

  const mk = (kind, phase, alpha) => {
    const m = new THREE.ShaderMaterial({
      vertexShader: RUNE_VERT,
      fragmentShader: HOVER_FRAG,
      uniforms: {
        ...baseUniforms(),
        uOn:     { value: 0 },
        uKind:   { value: kind },
        uPhase:  { value: phase },
      },
      // depthTest 关掉：这是交互提示，不是陈设。亭子贴着山壁，
      // 一开深度测试环就被山吃掉大半，只剩檐角一点金边。
      transparent: true, depthWrite: false, depthTest: false,
      side: THREE.DoubleSide,
    });
    m.uniforms.uAlphaK.value = alpha;
    mats.push(m);
    return m;
  };

  // hover 环：初始隐藏，setHover 时淡入
  const ringMat = mk(1, 0, 0.92);
  const ring = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), ringMat);
  ring.scale.setScalar(215);
  ring.renderOrder = 7;
  ring.frustumCulled = false;
  ring.visible = false;
  group.add(ring);

  // 常驻微光点：只给三个功能建筑（签到 / 留言 / 文章），
  // 让「哪里能进屋」在没悬浮时也有极淡的线索，不会变成漫天光点。
  const dots = [];
  const functional = hotspots.filter(h =>
    h && h.pos && ['sign', 'board', 'articles'].includes(h.action));
  for (let i = 0; i < functional.length; i++) {
    const dm = mk(0, i * 2.1, 0.30);
    const d = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), dm);
    d.scale.setScalar(52);
    d.position.copy(functional[i].pos);
    d.renderOrder = 6;
    d.frustumCulled = false;
    group.add(d);
    dots.push({ mesh: d, mat: dm });
  }

  const target = new THREE.Vector3();
  let onT = 0, on = 0, lastT = 0;

  return {
    group, mats, ring, dots,

    setHover(h) {
      if (h && h.pos) {
        // 抬 26m：热点锚点偏低时环会压在檐口上，抬高一点才「套住」建筑
        target.copy(h.pos);
        target.y += 26;
        ring.visible = true;
        ring.position.copy(target);
        onT = 1;
      } else {
        // 立即归零，不做淡出：进屋 / 开面板时主循环不再跑 vista.update，
        // 只把 onT 置 0 会让环卡在淡出中途，出山后还亮着一圈。
        onT = 0;
        on = 0;
        ringMat.uniforms.uOn.value = 0;
        ring.visible = false;
      }
    },

    apply(s) {
      const night = s.moonK ?? 0;
      for (const m of mats) m.uniforms.uNight.value = night;
    },

    update(t, cam) {
      const dt = Math.min(0.10, Math.max(0, t - lastT));
      lastT = t;
      on += (onT - on) * Math.min(1, dt * 9);
      ringMat.uniforms.uOn.value = on;
      if (on < 0.004 && onT === 0) ring.visible = false;
      if (cam) {
        ring.quaternion.copy(cam.quaternion);
        for (const d of dots) d.mesh.quaternion.copy(cam.quaternion);
      }
    },

    get hot() { return on; },
  };
}
