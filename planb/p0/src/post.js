import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';
import { HQ, EDGE_DIRS_GLSL } from './hq.js';

/* plan b · HQ：shader 按档位在编译期展开（GLSL 循环边界必须是常量）。
 * STD 档生成的 GLSL 与原版逐字等价；ULTRA 档把
 *   3×3 四象限 → 5×5 四象限（36 → 100 次采样/像素）
 *   4 邻域描边 → 8 邻域
 *   2 层纸纹   → 4 层 fBm 纸纹 + 墨洇扩散
 * 细节量提升约 3×，且完全不改变 uPaint / uEdge / 描边淡出等画质语义。 */
const KUWA_N   = HQ.kuwaN;
const KUWA_SUM = (KUWA_N * KUWA_N).toFixed(1);
// STD 档必须逐字复刻原版的 -0.5 偏移（i=0..2 → -0.5/0.5/1.5）；
// ULTRA 档改为居中对称（i=0..4 → -2..2），窗口才不会偏向一侧。
const KUWA_MID = HQ.std ? '0.5' : ((KUWA_N - 1) / 2).toFixed(1);

const PAPER_GLSL = HQ.stdPaper ? `
  // 纸纤维（原版 2 层）
  float grain = snoise(vec3(vUv * uRes * 0.35, 11.0));
  float fiber = snoise(vec3(vUv * uRes * vec2(0.015, 0.85), 5.0));
  col *= 1.0 + grain * 0.055 + fiber * 0.032;
` : `
  // 宣纸四层 fBm：粗颗粒 / 中颗粒 / 纵向长纤维 / 极细帘纹
  // 分辨率提高后高频层才不会糊成噪点，纸面由「有颗粒」变成「有纤维」。
  float p1 = snoise(vec3(vUv * uRes * 0.35, 11.0));
  float p2 = snoise(vec3(vUv * uRes * 0.90, 23.0));
  float p3 = snoise(vec3(vUv * uRes * vec2(0.015, 0.85), 5.0));
  float p4 = snoise(vec3(vUv * uRes * vec2(0.006, 1.70), 31.0));
  col *= 1.0 + p1 * 0.055 + p2 * 0.020 + p3 * 0.032 + p4 * 0.012;
`;

const BLEED_GLSL = HQ.bleed ? `
  // 墨洇：极轻的四向扩散，让墨块边缘有「吃进纸里」的毛边，而非硬切线
  vec3 bl = vec3(0.0);
  bl += texture2D(tColor, vUv + vec2( 1.6,  0.0) * t).rgb;
  bl += texture2D(tColor, vUv + vec2(-1.6,  0.0) * t).rgb;
  bl += texture2D(tColor, vUv + vec2( 0.0,  1.6) * t).rgb;
  bl += texture2D(tColor, vUv + vec2( 0.0, -1.6) * t).rgb;
  bl *= 0.25;
  base = mix(base, base * 0.84 + bl * 0.16, 0.22 * uPaint);
` : '';

const COMPOSE_FRAG = /* glsl */`
${NOISE_GLSL}
uniform sampler2D tColor;
uniform sampler2D tNormal;
uniform sampler2D tDepth;
uniform vec2  uRes;
uniform float uNear;
uniform float uFar;
uniform vec3  uInk;
uniform float uEdge;
uniform float uPaint;     // 1 = 全水墨（外景）；≈0 = 保真（室内，文字优先）
uniform vec2  uJitter;
varying vec2 vUv;

float linD(float d){
  float z = d * 2.0 - 1.0;
  return (2.0 * uNear * uFar) / (uFar + uNear - z * (uFar - uNear));
}

// 四象限取方差最小者 → 保边平滑，形成"墨块"
vec3 quad(vec2 uv, vec2 t, vec2 dir, out float varr){
  vec3 m = vec3(0.0), m2 = vec3(0.0);
  for(int i = 0; i < ${KUWA_N}; i++){
    for(int j = 0; j < ${KUWA_N}; j++){
      vec2 o = vec2(float(i) - ${KUWA_MID}, float(j) - ${KUWA_MID}) * dir * t * 1.0;
      vec3 s = texture2D(tColor, uv + o).rgb;
      m += s; m2 += s * s;
    }
  }
  m /= ${KUWA_SUM}; m2 /= ${KUWA_SUM};
  varr = dot(m2 - m * m, vec3(0.333));
  return m;
}

vec3 kuwahara(vec2 uv, vec2 t){
  float v0, v1, v2, v3;
  vec3 a = quad(uv, t, vec2(-1.0, -1.0), v0);
  vec3 b = quad(uv, t, vec2( 1.0, -1.0), v1);
  vec3 c = quad(uv, t, vec2(-1.0,  1.0), v2);
  vec3 d = quad(uv, t, vec2( 1.0,  1.0), v3);
  float m = min(min(v0, v1), min(v2, v3));
  if(m == v0) return a;
  if(m == v1) return b;
  if(m == v2) return c;
  return d;
}

void main(){
  vec2 t = 1.0 / uRes;
  vec3 nC = texture2D(tNormal, vUv).xyz * 2.0 - 1.0;
  float dC = linD(texture2D(tDepth, vUv).x);

  float nEdge = 0.0;
  float dEdge = 0.0;
${EDGE_DIRS_GLSL}
  // 线宽随位置起伏：毛笔的提按
  float w = 1.35 + (snoise(vec3(vUv * uRes * 0.009, 7.0)) * 0.5 + 0.5) * 2.3;
  for(int i = 0; i < ${HQ.edgeDirs}; i++){
    vec2 uv = vUv + dirs[i] * t * w;
    vec3 n = texture2D(tNormal, uv).xyz * 2.0 - 1.0;
    nEdge = max(nEdge, 1.0 - dot(nC, n));
    float d = linD(texture2D(tDepth, uv).x);
    dEdge = max(dEdge, abs(d - dC) / max(dC, 1.0));
  }

  float eN = smoothstep(0.055, 0.30, nEdge);
  float dTh = 0.012 + dC * 0.0022;
  float eD = smoothstep(dTh, dTh * 2.4, dEdge);
  float edge = max(eN, eD);

  // 远山不描边：随距离淡出
  edge *= 1.0 - smoothstep(900.0, 2900.0, dC);
  // 近景弱描边：竹林的墨块不该被轮廓线框住（山体在千米外，不受影响）
  edge *= smoothstep(5.5, 46.0, dC) * 0.70 + 0.30;
  edge = clamp(edge * uEdge * uPaint, 0.0, 0.95);

  // 飞白：长尺度断笔 + 短尺度抖动，模拟枯笔的提按
  float dryLong = snoise(vec3(vUv * uRes * 0.0125, 3.7));
  float dryShort = snoise(vec3(vUv * uRes * 0.075, 19.1));
  float dry = dryLong * 0.75 + dryShort * 0.25;
  edge *= smoothstep(-0.50, -0.02, dry) * 0.72 + 0.28;

  /* ---- Kuwahara：把渐变压成墨块，这一步决定了"画"还是"渲染" ---- */
  vec3 sharp = texture2D(tColor, vUv).rgb;
  vec3 base = mix(sharp, kuwahara(vUv, t), uPaint);
${BLEED_GLSL}

  // 越接近纸色越不描边
  float lumBase = dot(base, vec3(0.299, 0.587, 0.114));
  edge *= smoothstep(0.92, 0.58, lumBase);

  vec3 col = mix(base, uInk, edge * 0.86);
${PAPER_GLSL}

  // 墨的对比：把中间灰拉开，避免整片发闷（室内弱化，别把字拉爆）
  col = (col - 0.5) * (1.0 + 0.18 * uPaint) + 0.5;
  // 高光软肩：亮脊仍有层次，但不会变成白板
  vec3 hi = max(vec3(0.0), col - 0.86);
  col = min(col, vec3(0.86) + vec3(0.14) * (vec3(1.0) - exp(-hi * 5.0)));
  col = clamp(col, 0.0, 1.0);

  // 极轻暗角
  float vig = smoothstep(1.05, 0.30, length(vUv - 0.5));
  col = mix(col * 0.945, col, vig);

  gl_FragColor = vec4(col, 1.0);
}
`;

const QUAD_VERT = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

export class InkPost {
  constructor(renderer) {
    this.renderer = renderer;
    this.rtColor = null;
    this.rtNormal = null;

    this.normalMat = new THREE.MeshNormalMaterial();

    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), null);
    this.quad.frustumCulled = false;
    this.quadScene = new THREE.Scene();
    this.quadScene.add(this.quad);
    this.quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    this.material = new THREE.ShaderMaterial({
      vertexShader: QUAD_VERT,
      fragmentShader: COMPOSE_FRAG,
      uniforms: {
        tColor:  { value: null },
        tNormal: { value: null },
        tDepth:  { value: null },
        uRes:    { value: new THREE.Vector2(1, 1) },
        uNear:   { value: 0.5 },
        uFar:    { value: 4000 },
        uInk:    { value: new THREE.Color('#1A1A18') },
        uEdge:   { value: 1.1 },
        uPaint:  { value: 1.0 },
        uJitter: { value: new THREE.Vector2() },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.quad.material = this.material;
  }

  setSize(w, h) {
    // 三处 DPR 必须同步：renderer.setPixelRatio / 这里 / uRes
    const dpr = Math.min(window.devicePixelRatio || 1, HQ.dprCap);
    const W = Math.max(2, Math.floor(w * dpr));
    const H = Math.max(2, Math.floor(h * dpr));
    if (this.rtColor) { this.rtColor.dispose(); this.rtNormal.dispose(); }

    const depthTex = new THREE.DepthTexture(W, H);
    depthTex.type = THREE.UnsignedIntType;
    depthTex.format = THREE.DepthFormat;

    // plan b：WebGL2 multisampled render target —— 真正的几何边缘 MSAA。
    // 原先 antialias:false 且渲染先进 RT，MSAA 无从谈起，全靠 Kuwahara 掩盖锯齿。
    this.rtColor = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.HalfFloatType,
      depthTexture: depthTex,
      depthBuffer: true,
      samples: HQ.msaa,
    });
    this.rtNormal = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.UnsignedByteType,
      depthBuffer: true,
      samples: HQ.msaa,
    });

    this.material.uniforms.uRes.value.set(W, H);
  }

  render(scene, camera) {
    const r = this.renderer;
    const u = this.material.uniforms;

    // --- Pass 1: 正常渲染（color + depth） ---
    r.setRenderTarget(this.rtColor);
    r.clear();
    r.render(scene, camera);

    // --- Pass 2: 法线通道（仅 layer 1） ---
    const mask = camera.layers.mask;
    const prevOverride = scene.overrideMaterial;
    const prevBg = scene.background;
    const prevClear = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();

    scene.overrideMaterial = this.normalMat;
    scene.background = null;
    camera.layers.set(1);
    r.setClearColor(0x000000, 1);
    r.setRenderTarget(this.rtNormal);
    r.clear();
    r.render(scene, camera);

    scene.overrideMaterial = prevOverride;
    scene.background = prevBg;
    camera.layers.mask = mask;
    r.setClearColor(prevClear, prevAlpha);

    // --- Pass 3: 合成 ---
    u.tColor.value = this.rtColor.texture;
    u.tNormal.value = this.rtNormal.texture;
    u.tDepth.value = this.rtColor.depthTexture;
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;

    r.setRenderTarget(null);
    r.render(this.quadScene, this.quadCam);
  }
}
