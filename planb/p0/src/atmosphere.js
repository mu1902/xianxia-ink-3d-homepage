import { HQ } from './hq.js';
import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';

/* ---------- 云海 ---------- */
const CLOUD_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkMid;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uCloudK;
uniform float uTime;
uniform float uOpacity;
uniform float uSeed;
varying vec3 vWorld;

void main(){
  // 频率必须够高：波长 1050m 的云从谷底低角度看，会被压成一条条横向白纹，
  // 读作「水面 / 冰面」而不是「云」。加密到 770m 才出得来云头。
  vec2 p = vWorld.xz * 0.00130 + uSeed;

  // 双向异速漂移：两轴速度不同，云是在「转」而不是整片平移；
  // 每层再用 uSeed 错开相位，三层不会同步移动（那样像一张纸在推）。
  float s1 = fract(uSeed * 0.371);
  vec2 drift = vec2(uTime * (0.020 + 0.012 * s1),
                    uTime * (0.007 + 0.005 * fract(uSeed * 0.113)));

  float wx = fbm3(vec3(p * 0.55 + drift, 0.0), 3) * 1.10;
  float wy = fbm3(vec3(p * 0.55 + 47.0, drift.yx * 1.3), 3) * 1.10;
  // 第三维也带时间：云头会缓慢生成 / 消散，而不是刚性平移
  float v = fbm3(vec3(p.x + wx + drift.x, p.y + wy + drift.y, uTime * 0.006), 4);

  // 云量随天气：cloudK 越大（阴雨）覆盖阈值越低 → 云更厚更连片。
  // 晴 1.0 / 雾 0.58 / 阴 1.38 / 雨 1.70 / 雪 0.48
  float bias = (uCloudK - 1.0) * 0.34;
  float body = smoothstep(-0.02 - bias, 0.20 - bias * 0.55, v);

  // 边缘破碎：只靠 fbm 的 smoothstep 会切出「干净的云块边界」，
  // 低角度看就是一块块浮冰。再叠一层高频噪声到 alpha 上，
  // 让云头边缘长毛毛，几何三角的痕迹才不会露出来。
  // 频率 5.4 → 2.1 是关键：vWorld 在三角形内是「线性插值」，
  // 高频 fbm 在三角边界处会突变 —— 云盘三角边长 100m 量级，
  // 波长 142m 的噪声正好在边界上跳，画面上就是一片灰三角。
  // 降到波长 ~370m，三角内的变化足够缓，接缝就看不出来了。
  float edgeN = fbm3(vec3(p.x * 2.1, p.y * 2.1, uTime * 0.020), 3);
  body *= 0.72 + 0.28 * smoothstep(-0.35, 0.35, edgeN);

  float rim = smoothstep(-0.26 - bias * 0.5, -0.07 - bias * 0.5, v)
            - smoothstep(-0.07 - bias * 0.5, 0.10 - bias * 0.5, v);
  vec3 col = mix(uPaper, uInkMid, rim * 0.34 * clamp(uCloudK, 0.5, 1.8));
  // 云体内部给一点极淡的墨：纯纸色的大片云在低角度会读成「雪原 / 冰面」，
  // 有了这层 3~6% 的灰，云才有「气」，而不是一块白塑料。
  col = mix(col, uInkMid, body * 0.06 * clamp(uCloudK, 0.55, 1.8));

  // 霞光：朝太阳一侧的云头被染暖。这是「与云形成霞光」的主层，
  // 只染云体（body），不染留白，否则整片天空会变成橙纸。
  vec2 toSun = normalize(uSunDir.xz + vec2(0.0001));
  vec2 dir   = normalize(vWorld.xz - cameraPosition.xz + vec2(0.0001));
  float toward = dot(dir, toSun) * 0.5 + 0.5;
  float litCloud = body * pow(toward, 1.4);
  col = mix(col, uSunColor, clamp(uGlow * litCloud * 0.50, 0.0, 0.52));

  float d = length(vWorld.xz - cameraPosition.xz);
  // 阈值必须远超「相机到山脚」的距离，否则会把山腰整片涂成纸色
  float solid = smoothstep(2400.0, 3500.0, d);
  col = mix(col, uPaper, solid * 0.92);
  float rr = length(vWorld.xz) + fbm3(vec3(vWorld.xz * 0.0016, 5.0), 2) * 520.0;
  float rimFade = 1.0 - smoothstep(2700.0, 3380.0, rr);
  float a = mix(body * uOpacity, 1.0, solid);
  a *= rimFade;

  gl_FragColor = vec4(col, a);
}
`;

export function createCloudSea(paperColor, midColor) {
  const uniforms = {
    uPaper:   { value: paperColor },
    uInkMid:  { value: midColor },
    uSunColor:{ value: new THREE.Color('#E9CE96') },
    uSunDir:  { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
    uGlow:    { value: 0 },
    uCloudK:  { value: 1 },
    uTime:    { value: 0 },
    uOpacity: { value: 0.95 },
    uSeed:    { value: 0 },
  };
  // CircleGeometry 只有「圆心 + 一圈」，径向没有分段 —— 顶点没法起伏，
  // 云海就永远是一块平板，低角度看过去必然读成水面。
  // 换成 RingGeometry（径向 32 段），云才有「厚度」。内径 180 被主峰挡住，不露洞。
  // 周向 128 → 224、径向 22 → 44：原来周向一段在 r=3400 处弧长 167m、
  // 径向 100m，顶点一抬就翻面，FrontSide 剔掉后露出下层云，形成
  // 一片片「灰色尖三角」；加密后单块面约 95m×73m，接缝彻底消失。
  const geo = new THREE.RingGeometry(180, 3400, 224 * HQ.geomK, 44 * HQ.geomK);
  geo.rotateX(-Math.PI / 2);
  const mat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      ${NOISE_GLSL}
      varying vec3 vWorld;
      void main(){
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vec3 q = wp.xyz * 0.0011;
        // 低频起伏 + 一层细纹：云头有高低，边缘更厚。
        // 幅度 58/18 → 24/8：位移过大时相邻三角会被拉翻，
        // 在 FrontSide 下剔掉、露出下层云，画面上就是几片孤立的灰三角。
        // 云头的高低其实靠片元 fbm 就够，几何只需要一点点体积。
        float h = fbm3(vec3(q.x, 7.0, q.z), 3) * 24.0
                + fbm3(vec3(q.x * 2.7, 3.0, q.z * 2.7), 2) * 8.0;
        wp.y += h;
        vWorld = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: CLOUD_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    // 只画正面：竹径与豁然台都在云层之上（y=234 > 178），永远从上往下看。
    // DoubleSide 会让圆盘的背面三角扇形在御风俯视时露出来，被描边勾成
    // 一片倒挂的透明三角（p0 低机位看不到，一升到御风高度就穿帮）。
    side: THREE.FrontSide,
  });
  const group = new THREE.Group();
  const layers = [
    // 云必须吃到山腰以下三分之一，山才「浮」在纸上而不是「坐」在盆里。
    // 但上限不能碰 p1 的竹径标高 234，否则近景地面会被云吃穿。
    { y: 46,  op: 0.98, s: 1.00, seed: 0.0, base: 0.98 },
    { y: 118, op: 0.86, s: 1.10, seed: 13.7, base: 0.86 },
    { y: 178, op: 0.52, s: 1.22, seed: 41.2, base: 0.52 },
  ];
  const mats = [];
  for (const L of layers) {
    const m = mat.clone();
    m.uniforms = THREE.UniformsUtils.clone(uniforms);
    m.uniforms.uPaper.value = paperColor;
    m.uniforms.uInkMid.value = midColor;
    m.uniforms.uOpacity.value = L.op;
    m.uniforms.uSeed.value = L.seed;
    m.userData.opacityBase = L.base;
    const mesh = new THREE.Mesh(geo, m);
    mesh.position.y = L.y;
    mesh.scale.setScalar(L.s);
    mesh.renderOrder = 2;
    group.add(mesh);
    mats.push(m);
  }
  group.userData.mats = mats;
  return group;
}

/* ---------- 天空霞光（clip-space 全屏底） ---------- */
const SKY_VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = vec4(position.xy, 0.999, 1.0);
}`;

const SKY_FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform vec3  uGlowColor;
uniform float uGlow;
uniform float uMoon;      // 0 = 日晕，1 = 月华
uniform float uTime;
uniform vec2  uSunPos;
varying vec2 vUv;

void main(){
  vec2 p = vUv - uSunPos;
  p.x *= 1.75;
  float d2 = dot(p, p);
  float halo = exp(-d2 * 3.4) * uGlow;
  // 月华不是「小一号的日晕」：月光的散射半径更宽、更匀，
  // 所以夜里把 wide 的衰减系数从 0.62 放到 0.34，强度从 0.40 提到 0.62。
  // 否则夜景只有月亮周围一小圈亮，整片天空仍是死蓝。
  float wide = exp(-d2 * mix(0.62, 0.34, uMoon)) * uGlow * mix(0.40, 0.62, uMoon);
  /* §40：霞光时刻若左半天空仍是纯 uPaper，会读成「贴在镜头前的一块
     浅色板块」。先按 uGlow 给底色掺一点霞色，再叠日晕 —— 有霞光时
     整片天空都是暖调、不再留一块死白；uGlow=0 时与原来逐像素一致，
     白天与夜景一律不回归。 */
  vec3 skyBase = mix(uPaper, uGlowColor, 0.30 * uGlow);
  vec3 col = mix(skyBase, uGlowColor, clamp(halo * 0.62 + wide * 0.34, 0.0, 0.70));
  gl_FragColor = vec4(col, 1.0);
}`;

export function createSkyGlow() {
  const mat = new THREE.ShaderMaterial({
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    uniforms: {
      uPaper:    { value: new THREE.Color('#F8F6EF') },
      uInkDeep:  { value: new THREE.Color('#24241F') },
      uInkMid:   { value: new THREE.Color('#5A584F') },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlowColor:{ value: new THREE.Color('#E39A5E') },
      uGlow:     { value: 0 },
      uMoon:     { value: 0 },
      uTime:     { value: 0 },
      uSunPos:   { value: new THREE.Vector2(0.72, 0.62) },
    },
    depthTest: false,
    depthWrite: false,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -3;
  return mesh;
}

/* ---------- 日 / 月盘 ---------- */
const DISC_FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform vec3  uDiscColor;
uniform vec3  uGlowColor;
uniform float uGlow;
uniform float uTime;
uniform float uIsSun;
uniform float uAlpha;   // 天气遮蔽：阴雨看不到日盘，否则「雨天出红日」一眼假
varying vec2 vUv;

void main(){
  float r = length((vUv - 0.5) * 2.0);
  // 日轮本体要小、晕要大：国画里的太阳是「一点朱砂 + 一圈淡赭」，不是红圆点
  float disc = 1.0 - smoothstep(0.09, 0.17, r);
  // 夜里衰减系数收小（2.2 → 1.35）：月晕比日晕散得更远
  float haloK = mix(2.2, 1.35, 1.0 - uIsSun);
  float halo = exp(-r * r * haloK) * (0.20 + uGlow * 0.74);
  float inner = exp(-r * r * 5.2) * 0.55;
  // 月华环：月亮外围一道极淡的冷青环，是「月华」和「白点」的分界
  float ring = exp(-pow((r - 0.30) * 6.2, 2.0)) * (1.0 - uIsSun) * 0.20;
  vec3 col = mix(uPaper, uGlowColor,
                 clamp(halo * 0.42 + inner * 0.50 + ring * 0.55, 0.0, 0.72));
  col = mix(col, uDiscColor, disc * 0.66);
  col = mix(col, uInkMid, (1.0 - uIsSun) * disc * 0.12);
  float alpha = clamp(disc * 0.94 + halo * 0.30 + ring * 0.24, 0.0, 0.94);
  gl_FragColor = vec4(col, alpha * uAlpha);
}`;

export function createSunDisc() {
  const mat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main(){
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: DISC_FRAG,
    uniforms: {
      uPaper:    { value: new THREE.Color('#F8F6EF') },
      uInkDeep:  { value: new THREE.Color('#24241F') },
      uInkMid:   { value: new THREE.Color('#5A584F') },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uDiscColor:{ value: new THREE.Color('#C8543C') },
      uGlowColor:{ value: new THREE.Color('#E39A5E') },
      uGlow:     { value: 0 },
      uIsSun:    { value: 1 },
      uAlpha:    { value: 1 },
      uTime:     { value: 0 },
    },
    transparent: true,
    /* §37：日盘原本 depthTest:false，靠 renderOrder=-2 覆在画面上。
       开阔山景里它落在天空留白处，没问题；加了近景「云上天梯」后，
       台阶占满下半屏，日盘投影正好压在石阶上，被描边一切就成了
       一枚突兀的朱砂圆点。改为尊重深度：日盘仍悬在远天，遇到台阶、
       牌坊这类近景不透明几何时被正确遮挡，不再「贴」在石头上。 */
    depthTest: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.renderOrder = -2;
  mesh.frustumCulled = false;
  return mesh;
}

/* ---------- 远山（圆柱内壁，任意视角都成立） ---------- */
const FAR_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3 uPaper;
uniform vec3 uFar0;
uniform vec3 uFar1;
uniform vec3 uFar2;
varying vec2 vUv;

float profile(float x, float k, float seed){
  return (snoise(vec3(x * k + seed, seed, 0.0)) * 0.5 + 0.5);
}

void main(){
  float x = vUv.x * 6.28318;
  vec3 col = uPaper;
  float alpha = 0.0;
  {
    float h = 0.520 + profile(x, 1.6, 1.0) * 0.115 + profile(x, 4.1, 12.0) * 0.045;
    float m = 1.0 - smoothstep(h - 0.0035, h + 0.0035, vUv.y);
    float grad = smoothstep(h, h - 0.22, vUv.y);
    vec3 c = mix(uFar0, uPaper, grad);
    col = mix(col, c, m); alpha = max(alpha, m);
  }
  {
    float h = 0.460 + profile(x, 2.2, 41.0) * 0.10 + profile(x, 5.7, 63.0) * 0.038;
    float m = 1.0 - smoothstep(h - 0.003, h + 0.003, vUv.y);
    float grad = smoothstep(h, h - 0.17, vUv.y);
    vec3 c = mix(uFar1, uPaper, grad);
    col = mix(col, c, m); alpha = max(alpha, m);
  }
  {
    float h = 0.410 + profile(x, 2.9, 91.0) * 0.085 + profile(x, 7.3, 133.0) * 0.030;
    float m = 1.0 - smoothstep(h - 0.0025, h + 0.0025, vUv.y);
    float grad = smoothstep(h, h - 0.13, vUv.y);
    vec3 c = mix(uFar2, uPaper, grad);
    col = mix(col, c, m); alpha = max(alpha, m);
  }
  alpha *= 1.0 - smoothstep(0.62, 0.95, vUv.y);
  gl_FragColor = vec4(col, alpha);
}
`;

export function createFarMountains(paperColor, farColors) {
  const uniforms = {
    uPaper: { value: paperColor },
    uFar0:  { value: farColors[0] },
    uFar1:  { value: farColors[1] },
    uFar2:  { value: farColors[2] },
  };
  const geo = new THREE.CylinderGeometry(820, 820, 1500, 180 * HQ.geomK, 1 * HQ.geomK, true);
  const mat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      varying vec2 vUv;
      void main(){
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: FAR_FRAG,
    uniforms,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.BackSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.y = 200;
  mesh.renderOrder = -1;
  mesh.frustumCulled = false;
  return mesh;
}
