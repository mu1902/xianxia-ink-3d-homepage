import * as THREE from 'three';

/*
 * 雨丝：GPU 线段粒子（LineSegments，每根两个顶点）
 *
 * 为什么不用 Points：点是方的，雨必须是一根「斜线」；
 * 为什么不用 CPU 更新：跟随相机的雨幕要每帧重算几百根线，
 * 放进顶点着色器里靠 uTime 循环，CPU 每帧零字节。
 *
 * 关键：雨幕以 cameraPosition 为中心生成 —— 观众用 R/F 升空、
 * 按 T 登顶、或御风飞到山后，雨都还在身边，不会「飞出雨区」。
 */

const RAIN_VERT = /* glsl */`
attribute float aSeed;
attribute float aEnd;      // 0 = 雨丝下端，1 = 上端

uniform float uTime;
uniform float uSpeed;
uniform float uTop;        // 相对相机 y 的起点
uniform float uDrop;       // 一生命周期的下落距离
uniform float uArea;       // 雨幕水平半径
uniform float uLen;        // 雨丝长度
uniform vec2  uWind;       // 风向（xz）

varying float vFade;
varying float vEnd;
varying float vSeed;

void main(){
  float p = fract(aSeed + uTime * uSpeed * (0.82 + 0.36 * fract(aSeed * 7.31)));
  // sx / sz 必须与 p 解耦：三者同出 aSeed 时，雨丝会落在模运算的规则直线上，
  // 画面上是一排排等距的平行雨幕（雪用同样写法时直接暴露成虚线网格）。
  float sx = fract(sin(aSeed * 127.1) * 43758.5453) - 0.5;
  float sz = fract(sin(aSeed * 311.7) * 43758.5453) - 0.5;

  vec3 base = vec3(
    cameraPosition.x + sx * uArea + uWind.x * p * uDrop,
    cameraPosition.y + uTop - p * uDrop,
    cameraPosition.z + sz * uArea + uWind.y * p * uDrop);

  // 上端：往回抬一截并逆风向偏，雨丝才是斜的。
  // 风越大雨越斜，但绝不能水平 —— 那是「飞沙」不是「雨」。
  base.y   += aEnd * uLen;
  base.x   -= aEnd * uWind.x * uLen * 0.55;
  base.z   -= aEnd * uWind.y * uLen * 0.55;

  vec4 mv = viewMatrix * vec4(base, 1.0);
  gl_Position = projectionMatrix * mv;

  vFade = smoothstep(0.0, 0.05, p) * (1.0 - smoothstep(0.90, 1.0, p));
  vEnd  = aEnd;
  vSeed = aSeed;
}`;

const RAIN_FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkMid;
uniform float uOpacity;

varying float vFade;
varying float vEnd;
varying float vSeed;

void main(){
  // 线尾更淡：雨丝是「一头重一头轻」的笔触，不是等粗的塑料丝
  float a = vFade * (1.0 - vEnd * 0.58) * uOpacity;
  // 疏密层次：每根雨丝自带权重，否则等粗等浓 = 印刷网点，不是雨
  a *= 0.45 + 0.55 * fract(vSeed * 19.37);
  // 绝大多数淡墨，少数纸色 —— 全墨是「下沙子」，全白在纸面上看不见。
  // 但掺纸色不能过 0.20：掺一半就与纸底同色，等于没画（第一版就是这么消失的）。
  float light = step(0.90, fract(vSeed * 3.71));
  vec3 col = mix(mix(uInkMid, uPaper, 0.20), uPaper, light);
  gl_FragColor = vec4(col, a);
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
 * @returns { lines, mat, apply(s), setEnabled(v) }
 */
export function createRain(o = {}) {
  const count = Math.max(60, o.count ?? 720);
  const rng = rngFrom(o.seed ?? 20261125);
  const pos = new Float32Array(count * 2 * 3);   // 位置在 shader 里算，这里只占位
  const seed = new Float32Array(count * 2);
  const end = new Float32Array(count * 2);
  for (let i = 0; i < count; i++) {
    const s = rng();
    seed[i * 2] = s;  seed[i * 2 + 1] = s;
    end[i * 2] = 0;   end[i * 2 + 1] = 1;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 1));
  geo.setAttribute('aEnd', new THREE.BufferAttribute(end, 1));

  const mat = new THREE.ShaderMaterial({
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
    uniforms: {
      uTime:    { value: 0 },
      uSpeed:   { value: 0.62 },     // 约 1.6s 落完一轮
      uTop:     { value: 620 },
      uDrop:    { value: 1280 },
      uArea:    { value: 900 },      // 收窄水平半径：同数量下更密
      uLen:     { value: 38 },       // 过长会读成「铅笔划痕」，雨是短促的
      uWind:    { value: new THREE.Vector2(0.10, 0.035) },
      uPaper:   { value: o.paper ?? new THREE.Color('#F8F6EF') },
      uInkMid:  { value: o.inkMid ?? new THREE.Color('#5A584F') },
      uOpacity: { value: o.opacity ?? 0.30 },
    },
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.NormalBlending,
  });

  const lines = new THREE.LineSegments(geo, mat);
  lines.frustumCulled = false;       // 位置在 shader 里算，包围球不可靠
  lines.renderOrder = 3;             // 山 / 云之后，最贴近镜头
  lines.visible = false;             // 只有雨天出现
  lines.layers.disable(1);           // 不参与法线通道：雨不该被描边

  return {
    lines,
    mat,
    // 雨量跟着天气走：cloudK 越大雨越密（调 opacity，不重建几何）
    apply(s) {
      const storm = s.weather === 'storm';
      lines.visible = s.weather === 'rain' || storm;
      if (lines.visible) {
        // 0.20 起步的那一版在浅纸上完全看不见：单像素线 + 半纸色 + 低 alpha，
        // 三重衰减后实际不到 0.06。实测基线要 0.46 起才读得出雨。
        mat.uniforms.uOpacity.value =
          (0.46 + 0.22 * Math.min(2.05, s.cloudK)) * (storm ? 1.08 : 1);
        // 雷雨斜得更狠一点，风大
        mat.uniforms.uWind.value.set(
          0.10 + s.cloudK * 0.018 + (storm ? 0.055 : 0), 0.035);
      }
    },
  };
}
