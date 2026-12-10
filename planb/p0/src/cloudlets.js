import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';

/*
 * 浮云：飘在天空 / 山间的独立云头，与云海（水平云盘）不是一回事。
 *
 * §35 之前这里几乎看不见：云体只混了 0.045 墨、颜色≈纸白，在白纸上直接化掉，
 * 用户以为「根本没有云」。这一轮做三件事：
 *   ① 水墨勾线云：fbm 咬出的轮廓上取一道淡墨线，内部留白 + 底边积墨，
 *      白纸上才读得出「有云」，又不违背留白原则。
 *   ② 像飞鸟：分成几群，同群同向、群内相位错开；横向漂移叠加纵向起伏
 *      与低频加减速，不是刚性平移的贴纸；云体自己还会呼吸、倾斜、生消。
 *   ③ 天气状态各异：数量 / 速度 / 高度 / 墨度 / 不透明度 / 起伏幅度
 *      全部按天气分档 —— 雾天贴山几乎不动，雷雨压低翻涌且走得最快。
 *
 * 云不进 layer 1：一被 normal 描边勾边，留白云立刻变成铁片。
 * 可见集合按 tier 固定优先级切换，绝不每帧随机开关（否则云会闪）。
 */

const VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkMid;
uniform vec3  uSunColor;
uniform float uGlow;
uniform float uTime;
uniform float uSeed;
uniform float uOpacity;
uniform float uInkK;
varying vec2 vUv;

void main(){
  vec2 p = (vUv - 0.5) * 2.0;

  /* 云头轮廓：扁椭圆被两层 fbm 咬碎。第三维带 uTime，
     时间系数比 §34 抬 3~4 倍，云头真的在缓慢生消而不是几乎静止。 */
  float n  = fbm3(vec3(vUv * 3.1 + uSeed * 7.3, uTime * 0.045), 3);
  float n2 = fbm3(vec3(vUv * 6.7 - uSeed * 3.1, uTime * 0.070), 2);
  float r = length(p * vec2(1.0, 1.85))
          + (n - 0.5) * 0.62 + (n2 - 0.5) * 0.16;

  float body = 1.0 - smoothstep(0.44, 0.86, r);

  /* 勾线：轮廓带上一道淡墨，白纸上云才有形（原来的 0.045 墨度会化进纸里） */
  float edge = smoothstep(0.50, 0.60, r) * (1.0 - smoothstep(0.64, 0.76, r));

  /* 底边积墨：水墨的云靠这一道淡墨托住，才有「上亮下暗」的体积 */
  float under = smoothstep(0.22, 0.70, r) * (1.0 - smoothstep(0.70, 0.96, r))
              * smoothstep(-0.05, 0.55, -p.y);

  /* §35 二次校准：首版仍太淡，几乎读不出云。勾线墨度与 alpha 各抬一档，
     但内部依旧留白 —— 是「淡墨勾一朵云」，不是贴一片灰纸。 */
  float ink = (body * 0.15 + under * 0.40 + edge * 0.72) * uInkK;
  vec3 col = mix(uPaper, uInkMid, clamp(ink, 0.0, 0.92));
  col = mix(col, uSunColor, body * uGlow * 0.18);

  float a = (body * 0.52 + edge * 0.82 + under * 0.34) * uOpacity;
  a *= 1.0 - smoothstep(0.80, 1.0, abs(p.y));   // 矩形边界不能露出来
  a *= 1.0 - smoothstep(0.86, 1.0, abs(p.x));
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.94));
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
 * 每档天气一套「云的性情」：
 *   n 可见片数 / speed 速度倍率 / lift 整体高度偏移 / ink 墨度 /
 *   op 不透明度 / wob 纵向起伏 / tilt 压翅倾斜
 */
const MOOD = {
  clear:    { n: 5,  speed: 0.55, lift:  170, ink: 0.60, op: 0.62, wob: 0.40, tilt: 0.40 },
  cloudy:   { n: 15, speed: 1.00, lift:    0, ink: 1.00, op: 0.88, wob: 1.00, tilt: 1.00 },
  mist:     { n: 8,  speed: 0.25, lift: -240, ink: 0.50, op: 0.48, wob: 0.22, tilt: 0.20 },
  overcast: { n: 17, speed: 0.78, lift: -110, ink: 1.30, op: 1.00, wob: 0.85, tilt: 0.75 },
  rain:     { n: 18, speed: 1.35, lift: -170, ink: 1.45, op: 1.00, wob: 1.25, tilt: 1.20 },
  storm:    { n: 20, speed: 1.90, lift: -250, ink: 1.70, op: 1.00, wob: 1.85, tilt: 1.70 },
  snow:     { n: 14, speed: 0.60, lift:   70, ink: 0.72, op: 0.72, wob: 0.55, tilt: 0.55 },
};

/**
 * @param {object} o  paper / inkMid / camera / count
 * @returns { group, mats, apply(state), update(t), clouds }
 */
export function createCloudlets(o = {}) {
  const group = new THREE.Group();
  const camera = o.camera;
  const N = o.count ?? 22;
  const RANGE = 1950;
  const rng = rngFrom(20261127);
  let mood = MOOD.cloudy;

  const geo = new THREE.PlaneGeometry(1, 1);
  const base = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uPaper:    { value: o.paper },
      uInkMid:   { value: o.inkMid },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlow:     { value: 0 },
      uTime:     { value: 0 },
      uSeed:     { value: 0 },
      uOpacity:  { value: 0.80 },
      uInkK:     { value: 1 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
  });

  const mats = [];
  const clouds = [];
  const FLOCKS = 4;

  for (let i = 0; i < N; i++) {
    const m = base.clone();
    m.uniforms = THREE.UniformsUtils.clone(base.uniforms);
    m.uniforms.uPaper.value = o.paper;
    m.uniforms.uInkMid.value = o.inkMid;
    m.uniforms.uSeed.value = rng() * 97.3;

    const mesh = new THREE.Mesh(geo, m);

    /* 三档深度 × 尺寸：近层小如飞鸟掠过山前，中层在山腰穿行，远层高空慢走。
       大小差异由实际尺寸 + 透视共同形成，不再是一水儿的 300~770 宽。 */
    const band = rng();
    let w, h, y, z;
    if (band < 0.26) {              // 近层：山前，小而快
      w = 90 + rng() * 150;
      h = 26 + rng() * 42;
      y = 520 + rng() * 460;
      z = 120 + rng() * 580;
    } else if (band < 0.72) {       // 中层：山腰，会被山体自然遮一半
      w = 210 + rng() * 300;
      h = 60 + rng() * 90;
      y = 460 + rng() * 620;
      z = -300 - rng() * 620;
    } else {                        // 远层：高空，越过山顶
      w = 380 + rng() * 440;
      h = 96 + rng() * 130;
      y = 1140 + rng() * 440;
      z = -1020 - rng() * 680;
    }
    mesh.scale.set(w, h, 1);
    mesh.renderOrder = 3;
    mesh.frustumCulled = false;

    const flock = i % FLOCKS;
    const c = {
      mesh, w, h, y0: y, z,
      x0: (rng() - 0.5) * 2 * RANGE,
      dir: flock % 2 === 0 ? 1 : -1,
      /* 同群共享基准速度，群内各自浮动，形成松散队形而不是齐步走 */
      baseSpeed: 3.4 + flock * 0.85 + rng() * 3.2,
      phase: rng() * Math.PI * 2,
      wobAmp: 16 + rng() * 52,
      wobFreq: 0.06 + rng() * 0.11,
      bobAmp: 0.035 + rng() * 0.055,
      bobFreq: 0.09 + rng() * 0.14,
      tiltAmp: 0.030 + rng() * 0.055,
      tier: rng(),
    };
    mesh.position.set(c.x0, c.y0, c.z);
    group.add(mesh);
    mats.push(m);
    clouds.push(c);
  }

  /** 天气 / 昼夜联动：可见集合按 tier 固定，性情参数整体换档。 */
  function apply(s) {
    mood = MOOD[s.weather] || MOOD.cloudy;
    const op = Math.min(0.98, (mood.op + 0.14) * (0.90 + 0.10 * Math.min(2.05, s.cloudK)));
    for (const c of clouds) {
      c.mesh.visible = c.tier < mood.n / N;
      const u = c.mesh.material.uniforms;
      u.uOpacity.value = op;
      u.uInkK.value = mood.ink;
      u.uGlow.value = s.glow;
      u.uSunColor.value.copy(s.sunColor);
    }
  }

  /** 分群漂移 + 纵向起伏 + 呼吸 + 压翅；每片云始终正对相机。 */
  function update(t) {
    if (!camera) return;
    const span = 2 * RANGE;
    for (const c of clouds) {
      if (!c.mesh.visible) continue;
      const sp = c.baseSpeed * mood.speed * c.dir;
      /* 低频加减速让路径成舒缓弧线，不是匀速直线 */
      let x = c.x0 + t * sp + Math.sin(t * 0.045 + c.phase) * 46;
      x = ((x + RANGE) % span + span) % span - RANGE;   // 正数取模，避免钉在左边界
      const y = c.y0 + mood.lift
              + Math.sin(t * c.wobFreq + c.phase) * c.wobAmp * mood.wob;
      /* 呼吸：横向鼓一点、纵向收一点，云体自己会变形 */
      const b = Math.sin(t * c.bobFreq + c.phase * 1.7) * c.bobAmp;
      c.mesh.scale.set(c.w * (1 + b), c.h * (1 - b * 0.7), 1);
      c.mesh.position.set(x, y, c.z);
      c.mesh.quaternion.copy(camera.quaternion);
      /* billboard 之后再叠本地倾斜，像鸟转弯时压翅；每帧先 copy 不累积 */
      c.mesh.rotateZ(Math.sin(t * c.wobFreq * 1.3 + c.phase) * c.tiltAmp * mood.tilt);
    }
  }

  return { group, mats, apply, update, clouds };
}
