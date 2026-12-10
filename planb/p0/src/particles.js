import * as THREE from 'three';

/*
 * 瀑布水沫粒子：让「白练」真的在流。
 *
 * 三条约束（水墨语境下，粒子很容易画错）：
 *  1) 纯白点压在白纸上等于零对比 —— 必须七成淡墨点、三成纸色点混着来，
 *     淡墨点负责「看得见」，纸色点负责「有水光」。
 *  2) 位置全部在顶点着色器里算（只靠 uTime），CPU 每帧不动一个字节；
 *     点位随生命周期循环，观众看到的是连续下泻，不是一批点整体平移。
 *  3) 点的世界尺寸按透视投影换算成像素（uPx / -mv.z），否则远瀑只剩
 *     一个看不见的亚像素点 —— 这也是很多「粒子瀑布」在远景里失效的原因。
 */

const VERT = /* glsl */`
attribute float aSeed;
attribute float aSide;
attribute float aScale;

uniform float uTime;
uniform float uSpeed;
uniform float uW;
uniform float uPx;
uniform vec3  uTop;
uniform vec3  uBot;
uniform vec3  uDir;      // 瀑布横向（水平单位向量）

varying float vLife;
varying float vSeed;

void main(){
  // 相位循环：每颗粒子在自己的生命段里从水口落到散入雾中
  float p = fract(aSeed + uTime * uSpeed * (0.82 + 0.36 * fract(aSeed * 13.7)));
  vLife = p;
  vSeed = aSeed;

  vec3 base = mix(uTop, uBot, p);
  // 水束越落越散：水口是束着的，散到云里才放开。
  // 但最小值不能太小（0.26 → 0.52）—— 顶部二三十颗粒子挤在 5m 内会重叠成
  // 两枚纯黑椭圆，远看像「山腰上的眼睛」（NormalBlending 下墨色是累加的）。
  float spread = uW * (0.52 + 0.66 * p);
  vec3 sideDir = uDir;
  vec3 outward = vec3(uDir.z, 0.0, -uDir.x);

  // 横向摆动 + 竖向的轻微湍流，避免整列点像一根直尺
  float sway = sin(p * 11.0 + aSeed * 47.0) * spread * 0.22;
  float turb = sin(p * 7.0 + aSeed * 23.0) * uW * 0.10;

  vec3 pos = base + sideDir * (aSide * spread + sway) + outward * turb;

  vec4 mv = viewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  // 透视换算：远处也要有 1~2 像素，不然整条瀑布的粒子在远景里「消失」。
  // 上限 26 → 15：26px 的点在密集处会糊成一块黑斑，瀑布变成「墨团串」。
  float sz = aScale * (0.55 + 0.85 * p);
  gl_PointSize = clamp(sz * uPx / max(1.0, -mv.z), 1.0, 15.0);
}
`;

const FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkMid;
uniform float uOpacity;

varying float vLife;
varying float vSeed;

void main(){
  vec2 d = gl_PointCoord - 0.5;
  float r = length(d) * 2.0;
  float a = 1.0 - smoothstep(0.42, 1.0, r);

  // 生命曲线：水口处刚出现，落到底部渐隐入云
  a *= smoothstep(0.0, 0.07, vLife);
  a *= 1.0 - smoothstep(0.70, 1.0, vLife);

  // 八成半淡墨、一成半纸色：全白在纸色背景上看不见，全墨像在下沙子。
  // 淡墨点再混一点纸（0.30 → 0.42）：粒子重叠时墨色是累加的，
  // 混得太深会在水口糊成纯黑团。
  float isLight = step(0.85, fract(vSeed * 7.13));
  vec3 col = mix(mix(uInkMid, uPaper, 0.42), uPaper, isLight);

  gl_FragColor = vec4(col, a * uOpacity);
}
`;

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
 * @param {object} o
 *  paper / inkMid / inkDeep       颜色（会被 vista.apply 覆盖）
 *  top / bot                      THREE.Vector3 世界坐标：水口 / 散入处
 *  width                          水束半宽（世界单位）
 *  count                          粒子数
 *  seed                           随机种子
 *  speed                          每秒循环比例（0.2 ≈ 5s 落到底）
 *  size                           粒子世界尺寸基准（米）
 *  opacity                        整体不透明度
 * @returns { points, mat }
 */
export function createFallParticles(o) {
  const count = Math.max(24, o.count ?? 600);
  const rng = rngFrom(o.seed ?? 7);

  const pos = new Float32Array(count * 3);       // 位置在 shader 里算，这里只占位
  const seed = new Float32Array(count);
  const side = new Float32Array(count);
  const scale = new Float32Array(count);

  for (let i = 0; i < count; i++) {
    seed[i] = rng();
    side[i] = rng() * 2 - 1;
    scale[i] = (o.size ?? 7) * (0.55 + rng() * 0.95);
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aSide', new THREE.BufferAttribute(side, 1));
  geo.setAttribute('aScale', new THREE.BufferAttribute(scale, 1));
  geo.boundingSphere = new THREE.Sphere(
    new THREE.Vector3().addVectors(o.top, o.bot).multiplyScalar(0.5),
    new THREE.Vector3().subVectors(o.top, o.bot).length() * 0.75 + (o.width ?? 20));

  const mat = new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    uniforms: {
      uTime:    { value: 0 },
      uSpeed:   { value: o.speed ?? 0.22 },
      uW:       { value: o.width ?? 20 },
      uPx:      { value: 1180 },
      uTop:     { value: o.top.clone() },
      uBot:     { value: o.bot.clone() },
      uDir:     { value: (o.dir ?? new THREE.Vector3(1, 0, 0)).clone().normalize() },
      uPaper:   { value: o.paper ?? new THREE.Color('#F8F6EF') },
      uInkMid:  { value: o.inkMid ?? new THREE.Color('#5A584F') },
      uInkDeep: { value: o.inkDeep ?? new THREE.Color('#24241F') },
      uOpacity: { value: o.opacity ?? 0.72 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;      // 位置在 shader 里算，包围球不可靠
  points.renderOrder = 2;            // 在瀑布布片之后、云之前
  points.layers.enable(1);           // 参与法线通道？不 —— 粒子不该被描边
  points.layers.disable(1);
  return { points, mat };
}
