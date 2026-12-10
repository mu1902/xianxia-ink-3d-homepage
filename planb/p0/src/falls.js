import { HQ } from './hq.js';
import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';

/*
 * 瀑布布片：留白为体，淡墨勾边。主峰豁口瀑与悬浮山瀑共用同一生成器。
 * 在国画里水不是「白色物体」，是「纸上没落墨的地方」——
 * 所以主体恒等于纸色，只靠两侧墨晕和纵向水丝显形。
 */

const FALL_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vWorld;
void main(){
  vUv = uv;
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FALL_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform vec3  uSunDir;
uniform float uGlow;
uniform float uTime;
uniform float uSeed;
uniform float uWidth;    // 1 = 常规，>1 更宽（用于主峰大瀑）
uniform float uFadeB;    // 底部淡出高度：0.16 = 散入云海；0.42 = 云中断
varying vec2 vUv;
varying vec3 vWorld;

void main(){
  float x = vUv.x;

  // 水身半宽（占 uv 的比例）。瀑布自由下落时宽度基本不变，
  // 越落越宽会读成「基座 / 台座」而不是水。
  float w = (0.84 + 0.10 * (1.0 - vUv.y)) * uWidth;
  float wob = fbm3(vec3(vUv.y * 3.2, 7.0 + uSeed, 0.0), 2) * 0.055;
  // dx 必须在「画面内」归一化（0 = 中轴，1 = 两边）。
  // 除以宽度是错的：下段宽度大于 1 之后 dx 永远够不到墨边区，
  // 整条水帘会退化成一块硬边白条 —— 悬浮山下面那两根「白柱子」就是这么来的。
  float dx = abs(x - 0.5 + wob) * 2.0;

  float body = 1.0 - smoothstep(w * 0.70, w * 1.02, dx);
  // 双钩：水的两侧必须有一条明确墨线，中间留白 —— 白水对白天只有这一招。
  // 原来墨带只有 0.16w（约 2~3px），远景直接消失，水身就与山体的浅色竖纹混同。
  // 加宽到 0.24w 并内移，让「白心 + 黑边」在任何距离都成立。
  float rim = smoothstep(w * 0.62, w * 0.86, dx) * (1.0 - smoothstep(w * 0.90, w * 1.12, dx));

  // 水帘分股：笔直一片就是白胶带，纵向噪声必须真的切出几股浓淡。
  // 滚动系数原来只有 0.16 —— 三秒才挪一个噪点，肉眼看等于静止；
  // 「瀑布要动起来」的第一层就在这里。
  float strands = fbm3(vec3(x * 9.0, vUv.y * 1.5 - uTime * 0.62, uSeed), 3);
  // 水股必须影响 alpha，不能只影响颜色：只调颜色时 body 仍是实心 1.0，
  // 远看就是一条边缘整齐的白胶带（主峰正面那道白竖条）。
  // 让 alpha 在 0.5~1.0 之间随纵向纹理起伏，水才有「股」、才透气。
  float flowMask = 0.62 + 0.38 * smoothstep(-0.42, 0.34, strands);
  body *= flowMask;

  // 横向分股：整片不透明的水身正视就是一条白胶带（§17.5 遗留）。
  // 用 7 股窄水帘切开水身：股心实、股缝半透，股缝随高度轻微游走，
  // 每股再给一个独立强度 —— 远看是「几股水」，不是一块布。
  // 只做纵向起伏不够：flowMask 在同一高度上处处相等，边缘仍是两条直线。
  float bx = (x + wob * 0.30) * 7.0 + uSeed * 1.7;
  float sway = sin(vUv.y * 5.0 - uTime * 0.42 + uSeed) * 0.20;
  float band = 0.5 + 0.5 * sin((bx + sway) * 6.28318);
  float strandMask = smoothstep(0.14, 0.70, band);
  float gid = floor(bx + sway);
  float gvar = fract(sin(gid * 12.9898 + uSeed * 3.1) * 43758.5453);
  // 股缝 0.26 → 0.50：0.26 时整条瀑布被打散成几条细线，远看像山体裂缝。
  // 分股只负责破掉「白胶带的平」，不能把水本身破没。
  // 混合强度 0.55 → 0.40：再压下去水身 alpha 只剩 0.33，与山体竖纹彻底混同。
  float strandBody = mix(0.50, 1.0, strandMask) * (0.80 + 0.20 * gvar);
  body *= mix(1.0, strandBody, 0.40);

  // 纵向水丝：只取正向，避免白练被拉灰
  float streak = max(0.0, fbm3(vec3(x * 26.0, vUv.y * 3.0 - uTime * 1.05, uSeed), 3));
  // 水珠颗粒：高频 + 快速下移，水才有「重量」而不是一块飘动的布
  float drops = smoothstep(-0.08, 0.34,
                  fbm3(vec3(x * 68.0, vUv.y * 9.0 - uTime * 2.30, uSeed + 5.0), 2));

  // 水身再白一档（0.15 → 0.11 → 0.08）：它压在深色山体上，
  // 而山体本身有大量浅色竖向 fbm 纹理；水若只比山亮 5%，就读成「山在流水痕」。
  // 白到 0.08 才与山体的灰面真正分层，同时仍有淡墨不回成死白。
  vec3 col = mix(uPaper, uInkMid, 0.08 + streak * 0.16 + rim * 0.22);
  col = mix(col, uPaper, drops * 0.26 * body);
  col = mix(col, uInkDeep, rim * 0.95);
  // 水口积墨：豁口必须有一块明确的深墨，指示「水从这里出来」
  col = mix(col, uInkDeep, smoothstep(0.88, 1.0, vUv.y) * 0.72);
  // 霞光染水：晚霞里白练会带暖，但绝不能染成橙色布
  col = mix(col, uSunColor, uGlow * 0.14);

  // 墨边必须完全不透明，否则半透的纸色压在纸上仍然看不见
  float a = max(body, rim);
  a *= smoothstep(-0.03, uFadeB, vUv.y);        // 底部散入云海 / 云中断
  a *= 1.0 - smoothstep(0.965, 1.0, vUv.y) * 0.15;
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
}`;

/**
 * @param {object} o
 *  paper / inkMid, x, yTop, yBot, zTop, zBot, width, seed, widthScale
 * @returns { mesh, mat }
 */
export function makeFallRibbon(o) {
  const H = Math.max(20, o.yTop - o.yBot);
  const geo = new THREE.PlaneGeometry(o.width ?? 42, H, 8 * HQ.geomK, 36 * HQ.geomK);
  const pos = geo.getAttribute('position');
  const dz = (o.zBot ?? o.zTop) - o.zTop;
  // curve < 1 = 顶部急速外扩、底部趋缓 —— 这才是「贴着外扩崖壁」的曲线。
  // 线性外推会让瀑布上段陷进山体，画面里只剩山腰以下的一截白带。
  const curve = o.curve ?? 1.0;
  for (let i = 0; i < pos.count; i++) {
    // k 必须夹紧到 [0,1]：float32 存储下顶行顶点可能算出 1+1e-7，
    // 而 Math.pow(负数, 0.7) = NaN —— 一个 NaN 顶点就让包围球失效，
    // 整条瀑布会被 three.js 当成不可见几何直接剔掉（表现为「瀑布凭空消失」）。
    const k = Math.min(1, Math.max(0, (pos.getY(i) + H / 2) / H));  // 0 底 → 1 顶
    pos.setZ(i, Math.pow(1 - k, curve) * dz + Math.sin(k * 7.0 + (o.seed ?? 0)) * 2.4);
    // 顶部略收窄，几何上也做出「束口」
    pos.setX(i, pos.getX(i) * (0.80 + 0.20 * (1 - k)));
  }
  geo.computeVertexNormals();

  const mat = new THREE.ShaderMaterial({
    vertexShader: FALL_VERT,
    fragmentShader: FALL_FRAG,
    uniforms: {
      uPaper:    { value: o.paper },
      uInkDeep:  { value: o.inkDeep ?? new THREE.Color('#24241F') },
      uInkMid:   { value: o.inkMid },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunDir:   { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlow:     { value: 0 },
      uTime:     { value: 0 },
      uSeed:     { value: o.seed ?? 0 },
      uWidth:    { value: o.widthScale ?? 1 },
      uFadeB:    { value: o.fadeBottom ? 0.44 : 0.16 },
    },
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.position.set(o.x, (o.yTop + o.yBot) / 2, o.zTop);
  mesh.renderOrder = 1;      // 山之后、云之前 → 下端自然没入云海
  return { mesh, mat };
}
