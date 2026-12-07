import * as THREE from 'three';

/*
 * 飘雪：GPU 点粒子（同 rain.js 的思路，但雨是线、雪是点）
 *
 * 为什么必须自带墨边：雪是白的，纸底也是白的。
 * 纯白圆点落在纸色天空上等于零对比 —— 这不是审美问题，是物理问题。
 * 所以每片雪做成「白心 + 淡墨边」，压在山体上读白点、压在天空上读灰点。
 *
 * 与雨一样以 cameraPosition 为中心生成：升空 / 登顶 / 御风之后雪还在身边。
 */

const SNOW_VERT = /* glsl */`
attribute float aSeed;
attribute float aSize;

uniform float uTime;
uniform float uFall;      // 下落速度
uniform float uTop;
uniform float uDrop;
uniform float uArea;
uniform float uDrift;     // 横向飘移幅度

varying float vFade;
varying float vSeed;

void main(){
  // 每片雪自己的周期：0.7~1.3 倍速，避免整体像一张下移的网格
  float sp = 0.70 + 0.60 * fract(aSeed * 5.73);
  float p = fract(aSeed + uTime * uFall * sp);

  // 关键：sx / sz 必须与 p 解耦。
  // 若都写成 fract(aSeed * k)，三个维度由同一个数线性派生，
  // 点就会全部落在模运算的「规则直线」上 —— 画面上是一条条平行的虚线网格，
  // 看着像「虚线雨」而不是雪。用哈希打散，才是真的随机分布。
  float h1 = fract(sin(aSeed * 127.1) * 43758.5453);
  float h2 = fract(sin(aSeed * 311.7) * 43758.5453);
  float sx = h1 - 0.5;
  float sz = h2 - 0.5;

  vec3 pos = vec3(
    cameraPosition.x + sx * uArea,
    cameraPosition.y + uTop - p * uDrop,
    cameraPosition.z + sz * uArea);

  // 飘：不是直线落下。两个不同频率的正弦叠加，才不会有「集体摆钟」感
  pos.x += sin(uTime * 0.55 * sp + aSeed * 37.0) * uDrift;
  pos.z += cos(uTime * 0.41 * sp + aSeed * 19.0) * uDrift * 0.8;

  vec4 mv = viewMatrix * vec4(pos, 1.0);
  gl_Position = projectionMatrix * mv;

  // 近大远小：按视深换算像素，远处自然成细雪。
  // 下限定 5px 不是为了「好看」：低于 4px 的孤立亮点会被 Kuwahara 当成
  // 边缘纹理，在四个象限里拉出方向性条纹 —— 雪会变成一场「斜线雨」。
  // 上限定 16px，避免贴脸的雪糊成白团。
  gl_PointSize = clamp(aSize * 620.0 / max(1.0, -mv.z), 5.0, 16.0);

  vFade = smoothstep(0.0, 0.06, p) * (1.0 - smoothstep(0.90, 1.0, p));
  vSeed = aSeed;
}`;

const SNOW_FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkMid;
uniform float uOpacity;

varying float vFade;
varying float vSeed;

void main(){
  // 圆片裁切：方点一眼就是「粒子系统」
  float d = length(gl_PointCoord - 0.5) * 2.0;
  if (d > 1.0) discard;

  // 为什么不是「白心 + 灰边」：雪的白心与纸底完全同色，
  // 落在天空/云海上就只剩一圈灰环 —— 那读作「气泡」或「水面涟漪」，不是雪。
  // 国画里落雪本来就是用「淡墨点」写的（米点一路），
  // 所以这里直接画淡墨实心软点：白纸上读作雪粒，山体前读作浮雪，两种底都成立。
  float m = 1.0 - smoothstep(0.28, 1.0, d);
  vec3 col = mix(uPaper, uInkMid, 0.46);
  float a = m * vFade * uOpacity;
  a *= 0.62 + 0.38 * fract(vSeed * 23.7);   // 每片雪浓淡不同，才有层次
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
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
 * @param {object} o paper / inkMid / count / seed / opacity
 * @returns { points, mat, apply(s) }
 */
export function createSnow(o = {}) {
  const count = Math.max(120, o.count ?? 1600);
  const rng = rngFrom(o.seed ?? 20261126);
  const pos = new Float32Array(count * 3);   // 位置在 shader 里算，这里只占位
  const seed = new Float32Array(count);
  const size = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    seed[i] = rng();
    size[i] = 2.2 + rng() * 3.4;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aSize', new THREE.BufferAttribute(size, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: SNOW_VERT,
    fragmentShader: SNOW_FRAG,
    uniforms: {
      uTime:    { value: 0 },
      uFall:    { value: 0.055 },   // 比雨慢一个量级：雪是飘，不是落
      uTop:     { value: 900 },     // 抬到主峰之上，否则画面上半部（天空）一片无雪
      uDrop:    { value: 1500 },
      uArea:    { value: 700 },     // 同数量下更密：1600 / 820³ 投到画面上覆盖率不足 2%
      uDrift:   { value: 26 },
      uPaper:   { value: o.paper ?? new THREE.Color('#F8F6EF') },
      uInkMid:  { value: o.inkMid ?? new THREE.Color('#5A584F') },
      uOpacity: { value: o.opacity ?? 0.72 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
  });

  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  points.renderOrder = 3;
  points.visible = false;
  points.layers.disable(1);   // 雪不该被描边
  return {
    points,
    mat,
    apply(s) {
      // 雾天也带一点雪意（高山雾凇），雪天最密
      points.visible = s.weather === 'snow';
      if (points.visible) {
        mat.uniforms.uOpacity.value = 0.62 + 0.18 * Math.min(1.75, s.cloudK);
      }
    },
  };
}
