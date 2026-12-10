import { HQ } from '../../p0/src/hq.js';
import * as THREE from 'three';
import { NOISE_GLSL } from '../../p0/src/shaders.js';

/*
 * P1 · 竹径 / 山门 / 石碑
 *
 * 坐标约定（与 p0 共用一套世界）：
 *   群山中心 (0,0,0)，R=318，H=800；p0 验证过的最佳机位 (0,234,1500) → (0,318,-40)
 *   整条开场动线设在 y=234 的「云上石径」标高，全程相机不升降，
 *   穿门后无需任何跳变就能接上已验证的仙境构图。
 *
 * 视线收束靠材质内的强距离雾（uFogK≈0.105 → 12m 外化入纸色），
 * 而不是靠堆几何。状态机在「豁然」时把 uFogK 降到 0.001，雾散景现。
 */

/* ---------------- 曲径 ---------------- */
const smooth01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const GATE_X = -1.22;      // 石隙中轴 x（原 xAt(gateS) 的值，固定下来供路径收敛用）

export const PATH = {
  y: 234,
  z0: 1500,          // 起点（竹林深处）
  z1: 1360,          // 终点（豁然台，正对群山）
  gateS: 0.935,      // 山门位置
  width: 4.0,

  xAt(s) {
    // 两个 S 弯，用 sin(πs) 包络保证首尾回到中线
    const env = Math.sin(Math.PI * Math.min(1, Math.max(0, s)));
    const raw = env * (26.0 * Math.sin(s * Math.PI * 3.3 + 0.32)
                     + 8.5 * Math.sin(s * Math.PI * 6.6 + 1.15));
    // 门前收敛：最后 25% 把横向拉直。不拉直的话玩家是斜着对石隙的，
    // 「一线天」会退化成三个竖条并排——既透不过去，也压不住。
    // 用钟形窗，穿门之后回到中线，豁然台仍正对主峰。
    const k = smooth01(0.68, 0.930, s) * (1 - smooth01(0.930, 0.985, s));
    return raw * (1 - k) + GATE_X * k;
  },
  zAt(s) { return this.z0 + (this.z1 - this.z0) * s; },
  point(s) { return new THREE.Vector3(this.xAt(s), this.y, this.zAt(s)); },
  tangent(s) {
    const e = 0.002;
    const a = this.point(Math.max(0, s - e));
    const b = this.point(Math.min(1, s + e));
    return b.sub(a).normalize();
  },
  normal(s) {
    const t = this.tangent(s);
    return new THREE.Vector3(-t.z, 0, t.x).normalize();   // 水平右法线
  },
  place(s, lateral) {
    const p = this.point(s);
    const n = this.normal(s);
    return p.addScaledVector(n, lateral);
  },
};

export const GATE = {
  s: PATH.gateS,
  x: PATH.xAt(PATH.gateS),
  z: PATH.zAt(PATH.gateS),
  gap: 2.5,          // 石隙净宽
};

/* ---------------- 工具 ---------------- */
function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- 近景共用顶点 / 雾 ---------------- */
const NEAR_VERT = /* glsl */`
uniform float uTime, uSway, uSwayBase, uSwayH;
varying vec3  vWorld;
varying vec3  vNormalW;
varying vec2  vUv;
attribute float aTone;
varying float vTone;
void main(){
  #ifdef USE_INSTANCING
    mat4 im = instanceMatrix;
  #else
    mat4 im = mat4(1.0);
  #endif
  vec4 wp = modelMatrix * im * vec4(position, 1.0);
  /* §33 随风轻摆：只有 uSway=1 的竹竿 / 竹叶材质启用。
     位移按离地高度的平方加权（根部不动、梢部摆得多），相位取实例位置 +
     aTone，避免整片竹林同步摆动；叠一层低频阵风 gust 让它不机械。
     石头 / 石碑 / 地面 uSway=0，此分支在 GPU 上直接跳过。 */
  if (uSway > 0.0) {
    float h = clamp((wp.y - uSwayBase) / uSwayH, 0.0, 1.0);
    float ph = wp.x * 0.21 + wp.z * 0.13 + aTone * 19.0;
    float gust = 0.72 + 0.28 * sin(uTime * 0.37 + ph * 0.30);
    float k = h * h * gust * uSway;
    wp.x += sin(uTime * 1.05 + ph) * k * 0.42;
    wp.z += cos(uTime * 0.79 + ph * 1.17) * k * 0.26;
  }
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(im) * normal);
  vUv = uv;
  vTone = aTone;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const FOG_GLSL = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform float uFogK;
vec3 nearFog(vec3 col, vec3 world){
  float d = length(world - cameraPosition);
  // 指数取 2 而不是 1.25：曲线要陡。近处（5m）几乎无雾保住墨色，
  // 远处（30m）急速化进纸色 —— 这才是「近浓远淡」，缓曲线会把整片竹林冲成灰。
  float f = 1.0 - exp(-pow(d * uFogK, 2.0));
  return mix(col, uPaper, clamp(f, 0.0, 0.995));
}
`;

/* 竹竿：三阶墨 + 竹节横痕 */
const BAMBOO_FRAG = /* glsl */`
${NOISE_GLSL}
${FOG_GLSL}
varying vec3  vWorld;
varying vec3  vNormalW;
varying vec2  vUv;
varying float vTone;
void main(){
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));
  // 墨竹不靠光照立形，靠笔触浓淡：每根竹子的墨色由 vTone 决定
  float tone = 0.06 + vTone * 0.48;
  vec3 col = mix(uInkDeep, uInkMid, tone * 0.86);

  // 周向长笔：沿圆柱一周 11 道纵向笔触，墨色断续（一笔一笔画出来的）
  float stroke = fbm3(vec3(vUv.x * 11.0, vUv.y * 1.6, vTone * 17.0), 3);
  col *= 0.50 + (stroke * 0.5 + 0.5) * 0.70;
  // 飞白：只在笔触最旺处露纸，且幅度要小 ——
  // 混白 30% 会把整根竹子抬成灰塑料管，墨竹是「浓中有枯」，不是「淡」
  col = mix(col, uPaper, smoothstep(0.55, 0.95, stroke) * 0.14);

  // 圆柱感：受光侧略提，但绝不留白（留白一多就成了白管）
  col = mix(col, mix(uInkMid, uPaper, 0.30), smoothstep(0.30, 0.95, ndl) * 0.34);

  // 边缘渗化：笔触边缘化入纸色，像墨在宣纸上洇开
  float fres = 1.0 - abs(dot(N, normalize(cameraPosition - vWorld)));
  col = mix(col, uPaper, smoothstep(0.52, 1.0, fres) * 0.26);

  // 竹节：真实竹子每节 0.3~0.6m，十五米的竹就是二十来节。
  // 只画七道的话每节近两米，读成捆扎带而不是竹节。
  float ny = vUv.y * 22.0 + 0.22 * sin(vUv.y * 13.0);
  float seg = fract(ny);
  float joint = 1.0 - smoothstep(0.0, 0.048, min(seg, 1.0 - seg));
  col = mix(col, uInkDeep, joint * 0.55);

  // 整体压一档：竹在画里是「墨」，不是灰塑料。
  // 但压深量必须跟着「雾浓度」走 —— 竹径里 uFogK≈0.052，远处会化白，
  // 近处压到 0.30 才有浓墨的对比；豁然后 uFogK 降到 0.0012，
  // 雾不再帮忙分层，再压 0.30 就是两堵死黑的墙（360° 一回头就撞上）。
  // 判断区间卡在 0.004~0.020：竹径 0.052 稳落「浓墨」，open 0.0012 稳落「提亮」，
  // 中间只有穿门那 0.4s 会过渡 —— 正好是雾散、回头看的那一刻。
  float deep = mix(0.92, 0.30, smoothstep(0.004, 0.020, uFogK));
  col *= deep;
  // 豁然后仍要保住「墨」的身份：再混一点中墨+纸，让竹竿的笔触与竹节
  // 在近处读得出来，而不是一块黑。
  float openK = 1.0 - smoothstep(0.004, 0.020, uFogK);
  col = mix(col, mix(uInkMid, uPaper, 0.12), openK * 0.30);
  gl_FragColor = vec4(nearFog(col, vWorld), 1.0);
}`;

/* 竹叶：浓墨撇笔，叶尖淡出 */
const LEAF_FRAG = /* glsl */`
${NOISE_GLSL}
${FOG_GLSL}
varying vec3  vWorld;
varying vec3  vNormalW;
varying vec2  vUv;
varying float vTone;
void main(){
  vec3 col = mix(uInkDeep, uInkMid, 0.06 + vTone * 0.18);
  // 叶尖收笔：尖端化入纸色
  float taper = 1.0 - smoothstep(0.30, 0.50, abs(vUv.y - 0.5));
  // 叶缘墨晕：边缘略淡，中间浓（撇笔的中锋）
  float rim = smoothstep(0.34, 0.50, abs(vUv.x - 0.5));
  col = mix(col, uPaper, (1.0 - taper) * 0.62);
  col = mix(col, uPaper, rim * 0.28);
  col *= 0.88;
  col = mix(col, uPaper, 0.08);   // 叶不能是纯黑贴纸，要透一点墨
  gl_FragColor = vec4(nearFog(col, vWorld), 1.0);
}`;

/* 石 / 径：toon 三档 + 竖向皴 + 断续石缝 */
const STONE_FRAG = /* glsl */`
${NOISE_GLSL}
${FOG_GLSL}
uniform float uCrack;
uniform float uBase;     // 石面 0.26；石径 0.40；林下地 0.88（越接近 1 越淡）
uniform float uEdgeFade; // 1 = 两侧化入纸色
uniform float uFoot;     // 1 = 底部积墨（仅石头）
uniform float uGround;   // 1 = 苔点 / 落叶（仅林地）
uniform float uReveal;   // §33 石径显影：vUv.y > uReveal 的部分不画（默认 1 = 全显）
varying vec3  vWorld;
varying vec3  vNormalW;
varying vec2  vUv;
varying float vTone;
void main(){
  // §33 路径生长：从近端(vUv.y=0, 碑脚)向远端推进，前缘留一小段渐入
  float rev = 1.0 - smoothstep(uReveal - 0.055, uReveal + 0.005, vUv.y);
  if (rev <= 0.002) discard;
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));
  vec3 col = mix(uInkMid, uPaper, uBase);
  col = mix(uInkDeep, col, smoothstep(-0.62, 0.22, ndl));
  col = mix(col, uPaper, smoothstep(0.42, 0.82, ndl) * 0.10);

  // 竖向皴笔
  float brush = fbm3(vec3(vWorld.x * 0.22, vWorld.y * 0.014, vWorld.z * 0.22), 3);
  col *= 1.0 + brush * 0.20;
  // 苔点 / 落叶：林地若是一片均匀的灰，被雾一漂就是白地毯，要有笔才成「地」
  float moss = fbm3(vec3(vWorld.x * 1.35, vWorld.y * 1.35, vWorld.z * 1.35), 2);
  col = mix(col, uInkDeep, smoothstep(0.56, 0.84, moss) * uGround * 0.26);
  // 石缝（仅地面/门石）
  float crack = 1.0 - smoothstep(0.0, 0.055, abs(fract(vUv.y * uCrack) - 0.5));
  col = mix(col, uInkMid, crack * 0.24);

  // 底部积墨：石头扎根处更浓
  col = mix(col, uInkDeep, (1.0 - smoothstep(0.0, 0.34, vUv.y)) * uFoot * 0.38);

  // 路沿暗边：路是靠两侧的墨反衬出来的（国画的路不是画出来的，是留出来的）
  float kerb = smoothstep(0.33, 0.46, abs(vUv.x - 0.5));
  col = mix(col, uInkMid, kerb * 0.32);

  // 小径两侧化入纸色，不露出硬边
  float edge = smoothstep(0.0, 0.07, vUv.x) * smoothstep(1.0, 0.93, vUv.x);
  float endFade = 1.0 - smoothstep(0.955, 1.0, vUv.y);   // 末端化入纸色，别露断面
  col = mix(uPaper, col, mix(edge * endFade, 1.0, uEdgeFade));
  col = mix(uPaper, col, rev);                 // §33 生长前缘再化入纸色

  gl_FragColor = vec4(nearFog(col, vWorld), 1.0);
}`;

/* 崖壁：斧劈块面 + 竖向披麻皴 + 石隙透白
 * 不复用 STONE_FRAG —— 那一版带着小径专用的路沿暗边与末端化白，
 * 套到大块崖壁上会刷出「中间淡、四边暗」的抹布。 */
const CLIFF_FRAG = /* glsl */`
${NOISE_GLSL}
${FOG_GLSL}
uniform float uGapZ;      // 石隙中轴 z
uniform float uHalfD;     // 石隙进深的一半
uniform float uGapX;      // 石隙中轴 x
uniform float uGapHalf;   // 石隙半宽
uniform float uTopY;      // 崖壁顶 y
varying vec3  vWorld;
varying vec3  vNormalW;
varying vec2  vUv;
varying float vTone;
void main(){
  vec3 N = normalize(vNormalW);
  float ndl = dot(N, normalize(uLightDir));

  // ① 四档硬墨阶：一块面一个墨色。渐变一连续，石头就读成灰模。
  //    档位要密（间距 ~0.16），否则相邻面法线差十几度仍落在同一档，
  //    整面石壁就是一块平灰板。上限压到 0.54，近景必须比远山重。
  float s1 = step(-0.10, ndl);
  float s2 = step(0.14, ndl);
  float s3 = step(0.38, ndl);
  // 上限从 0.60 压到 0.50：内壁正对相机时落最亮档，
  // 0.60 会读成一块灰纸板；压深一档才像「石头」。
  vec3 col = mix(uInkDeep, uInkMid, 0.04 + s1 * 0.17 + s2 * 0.17 + s3 * 0.12);

  // ② 披麻皴：把噪声沿竖向极度拉伸 → 细长竖纹。
  //    频率必须高（波长 <0.5m）：11m 外看石壁，笔线密到只呈现「墨色不匀」，
  //    放大才见笔；波长 2m 就成虎皮纹了。
  //    横向用域扭曲打散间距，否则等距竖纹读成木纹 / 拉丝金属。
  float warp = fbm3(vec3(vWorld.x * 0.35, vWorld.y * 0.06, vWorld.z * 0.35), 2);
  float px = vWorld.x + warp * 0.38;
  float pz = vWorld.z + warp * 0.38;
  float strand = fbm3(vec3(px * 12.0, vWorld.y * 0.026, pz * 12.0), 3);
  // 浓淡沿笔触方向低频起伏，是「起笔重、收笔轻」，不是硬切
  float fade = fbm3(vec3(vWorld.x * 0.26, vWorld.y * 0.085, vWorld.z * 0.26), 2);
  float inkBrush = smoothstep(-0.06, 0.34, strand) * (0.70 + 0.30 * smoothstep(-0.35, 0.35, fade));
  col *= 0.76 + inkBrush * 0.40;

  // ③ 竖向凹槽：石壁的裂，浓墨压进去
  float groove = fbm3(vec3(vWorld.x * 2.60, vWorld.y * 0.075, vWorld.z * 2.60), 2);
  col = mix(col, uInkDeep, smoothstep(0.36, 0.74, groove) * 0.60);

  // ④ 压顶：越靠上越浓，石头才「立」得住
  col = mix(col, uInkDeep, smoothstep(uTopY - 8.0, uTopY, vWorld.y) * 0.44);

  // ⑤ 苔点：散落的焦墨短点
  float dotN = fbm3(vec3(vWorld.x * 3.2, vWorld.y * 3.2, vWorld.z * 3.2), 2);
  col = mix(col, uInkDeep, smoothstep(0.58, 0.84, dotN) * 0.48);

  // ⑥ 石隙：口部压边 + 深处透白
  //    口部浓墨把两壁「夹」起来；越往通道深处越接近纸色，
  //    这是空气透视，也是穿门之后「豁然」的伏笔。梯度要陡，
  //    否则内壁中段会先白成一条灰白竖带，把缝切成两半。
  float inner = 1.0 - smoothstep(uGapHalf + 0.30, uGapHalf + 1.30, abs(vWorld.x - uGapX));
  // 只认正面：从缝里望得见的才是内壁；背面是石头的内里，
  // 一起混白就会在画面里多出一块亮板（DoubleSide 的代价）
  inner *= gl_FrontFacing ? 1.0 : 0.0;
  float tt = clamp((uGapZ + uHalfD - vWorld.z) / (2.0 * uHalfD), 0.0, 1.0);
  // 口部压边用「深墨→中墨」而不是纯深墨：贴脸时纯深墨会把两壁读成黑板，
  // 披麻皴全丢；缝外天光本来就会把内壁提亮一档。
  col = mix(col, mix(uInkDeep, uInkMid, 0.50),
            inner * (1.0 - smoothstep(0.0, 0.34, tt)) * 0.34);
  // 「深处透白」只服务 20m 外的远看。阈值必须推到 14m 之外 ——
  // 相机穿门时贴脸的是墙，不是空气；6m 起步会让整面内壁被洗成白板。
  float farOnly = inner * smoothstep(14.0, 40.0, distance(vWorld, cameraPosition));
  col = mix(col, uPaper, farOnly * smoothstep(0.30, 0.95, tt) * 0.92);

  // 背面：从豁然台回头时看到的是两壁的内里，法线朝里 → 必落最暗档。
  // 不提一档就是两块黑板，360° 环视一转回来会吓一跳。
  col = mix(col, mix(uInkMid, uInkDeep, 0.35), (gl_FrontFacing ? 0.0 : 1.0) * 0.34);

  // 极近距离回光：豁然后（uFogK≈0.0012）回头 180°，这两壁就在 1~3m 内，
  // 全是死黑会读成「两块黑板」。让 11m 内的石壁混入一层纸色，
  // 披麻皴 / 凹槽 / 苔点才重新看得见。
  // openK 保证只在「雾已散」的阶段生效 —— 竹径里 uFogK 大，不参与。
  float openK = 1.0 - smoothstep(0.004, 0.020, uFogK);
  float closeGlow = (1.0 - smoothstep(0.0, 11.0, distance(vWorld, cameraPosition))) * openK;
  col = mix(col, mix(uInkDeep, uPaper, 0.34), closeGlow * 0.72);

  gl_FragColor = vec4(nearFog(col, vWorld), 1.0);
}`;

/* 石隙出口的天光：缝里必须有一片白，否则「豁然」没有伏笔 */
const GLOW_FRAG = /* glsl */`
uniform vec3 uPaper;
uniform vec3 uInkMid;
varying vec3  vWorld;
varying vec3  vNormalW;
varying vec2  vUv;
varying float vTone;
void main(){
  // 中心近纸、边缘略沉 —— 否则读成一块白灯箱
  float r = length((vUv - 0.5) * vec2(1.0, 1.45));
  vec3 col = mix(uPaper, mix(uPaper, uInkMid, 0.34), smoothstep(0.16, 0.62, r));
  // 缝底压一点：贴地处有石根与反光，不该和天光一样白
  col *= mix(0.88, 1.0, smoothstep(0.0, 0.42, vUv.y));
  // 缝顶也压一点：上部被两壁夹住，进光本就少，全白会像一根灯管
  col *= mix(0.90, 1.0, smoothstep(1.0, 0.58, vUv.y));
  gl_FragColor = vec4(col, 1.0);
}`;

/* 朱砂印：全画面唯一暖色，不参与墨阶 */
const SEAL_FRAG = /* glsl */`
${FOG_GLSL}
uniform vec3 uSeal;
uniform float uHover;
varying vec3 vWorld;
varying vec3 vNormalW;
varying vec2 vUv;
varying float vTone;
void main(){
  // 印泥的不匀：边缘略枯
  float r = max(abs(vUv.x - 0.5), abs(vUv.y - 0.5));
  float dry = smoothstep(0.30, 0.50, r) * 0.18;
  vec3 col = mix(uSeal, uInkDeep, dry);
  // 悬停时印泥微微提亮：没有悬浮按钮之后，反馈必须长在碑面本身
  col = mix(col, uPaper, uHover * 0.14);
  gl_FragColor = vec4(nearFog(col, vWorld), 1.0);
}`;

/* ---------------- 材质工厂 ---------------- */
function makeMat(frag, paper, inkDeep, inkMid, extra = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: NEAR_VERT,
    fragmentShader: frag,
    uniforms: {
      uPaper:    { value: paper },
      uInkDeep:  { value: inkDeep },
      uInkMid:   { value: inkMid },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uFogK:     { value: 0.026 },
      uCrack:    { value: 0 },
      uBase:     { value: 0.26 },
      uEdgeFade: { value: 1 },
      uFoot:     { value: 0 },
      uGround:   { value: 0 },
      uSeal:     { value: new THREE.Color('#B0392E') },
      uHover:    { value: 0 },
      // §33 竹林动效 / 路径显影 / 落叶（默认全关，旧版 createBambooGrove 不受影响）
      uTime:     { value: 0 },
      uSway:     { value: 0 },
      uSwayBase: { value: 0 },
      uSwayH:    { value: 11 },
      uReveal:   { value: 1 },
      uSpan:     { value: 11.5 },
      ...extra,
    },
    side: THREE.DoubleSide,
  });
}

/* ---------------- 几何辅助 ---------------- */
// 带顶点扰动的低模石块，toNonIndexed → 平面着色（与 p0 山体同一套语言）
function rockGeometry(w, h, d, seed, jit = 0.14) {
  const rng = rngFrom(seed);
  const g = new THREE.BoxGeometry(w, h, d, 3 * HQ.geomK, 3 * HQ.geomK, 3 * HQ.geomK).toNonIndexed();
  const p = g.getAttribute('position');
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // jit 越小越像「一块整石」。碑座 / 碑身 / 碑额都要低扰动：
    // 0.14 的默认值用于散石，用在碑上会读成一堆碎石。
    p.setXYZ(i,
      x + (rng() - 0.5) * w * jit,
      y + (rng() - 0.5) * h * jit * 0.78,
      z + (rng() - 0.5) * d * jit * 1.14);
  }
  g.computeVertexNormals();
  const n = p.count;
  g.setAttribute('aTone', new THREE.Float32BufferAttribute(
    Array.from({ length: n }, () => rng() * 0.6), 1));
  g.setAttribute('uv2', g.getAttribute('uv').clone());
  return g;
}

// 柳叶形：两端尖、中间宽，6 顶点双面
// 宽长比要 1:8 左右。1:4 的菱形在屏幕上就是一片黑飞镖。
function leafGeometry() {
  const g = new THREE.BufferGeometry();
  const v = new Float32Array([
     0.00, -0.50, 0,  -0.058, 0.02, 0,   0.00, 0.50, 0,
     0.00, -0.50, 0,   0.00, 0.50, 0,   0.058, 0.02, 0,
  ]);
  const uv = new Float32Array([
    0.5, 0.0,  0.0, 0.5,  0.5, 1.0,
    0.5, 0.0,  0.5, 1.0,  1.0, 0.5,
  ]);
  g.setAttribute('position', new THREE.BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aTone', new THREE.Float32BufferAttribute(new Array(6).fill(0.35), 1));
  g.computeVertexNormals();
  return g;
}

// 崖壁：竖向分段多、内面近乎不动、外面粗糙 → 一线天的「石壁」
// innerX 为内壁面在局部坐标的 x（= facing * w/2），该排顶点必须被约束，
// 否则位移会把两片崖壁推过中轴，石隙直接堵死。
function cliffGeometry(w, h, d, seed, facing, innerX) {
  const rng = rngFrom(seed);
  const g = new THREE.BoxGeometry(w, h, d, 6 * HQ.geomK, 10 * HQ.geomK, 5 * HQ.geomK);   // 竖向 10 段 → 面块不会被拉成大抹布
  const p = g.getAttribute('position');
  const halfH = h * 0.5;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);

    // 三向正弦叠加。横向波长必须小于崖壁宽度（~3m，不是 10m），
    // 否则整面石壁只有一个朝向，三档墨阶永远落在同一档 → 读成拉丝金属板；
    // y 频率压到极低，位移沿竖直拉长，形成沟壑而不是碎斑。
    const n1 = Math.sin(x * 1.90 + seed) * 0.46
             + Math.sin(y * 0.55 + z * 1.60 + seed * 2.1) * 0.32
             + Math.sin(z * 2.30 - y * 0.42 + seed * 3.7) * 0.26;

    // 内壁（靠石隙那一排）几乎不平移，只留轻微起伏
    const inner = 1 - smooth01(0.0, 1.10, Math.abs(x - innerX));

    // 顶部成峰：只有接近顶的顶点下压，上缘才参差，不是一刀切平
    const nearTop = smooth01(halfH - h * 0.24, halfH, y);
    const peak = nearTop * (Math.sin(x * 1.05 + seed * 1.3) * 0.5 + 0.5) * h * 0.17;

    // 内壁只许「向外退」：缝可以局部变宽，绝不能变窄 ——
    // 一旦变窄，玩家走到门中央时相机会切进石壁里。
    const out = -Math.sign(innerX) * Math.abs(n1) * 0.38 * inner;

    p.setXYZ(i,
      x + n1 * w * 0.135 * (1 - inner * 0.97) + out,
      y - peak + Math.sin(z * 0.70 + seed) * h * 0.010 * (1 - inner * 0.60),
      z + n1 * d * 0.125 * (1 - inner * 0.58));   // 内壁 z 位移要压制，否则会鼓成一根柱子
  }
  g.computeVertexNormals();
  const ng = g.toNonIndexed();
  ng.computeVertexNormals();                 // 平面着色：每面一块斧劈皴
  const n = ng.getAttribute('position').count;
  const tone = new Float32Array(n);
  for (let i = 0; i < n; i++) tone[i] = rng() * 0.6;
  ng.setAttribute('aTone', new THREE.BufferAttribute(tone, 1));
  return ng;
}

function strokeLine(P, a, b, w, tone) {
  // 用细长 box 拼一笔，纯几何不写字
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const mid = new THREE.Vector3().addVectors(a, b).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(
    new THREE.Vector3(0, 1, 0), dir.clone().normalize());
  const box = new THREE.BoxGeometry(w, len, w * 0.55).toNonIndexed();
  const m = new THREE.Matrix4().compose(mid, q, new THREE.Vector3(1, 1, 1));
  const pos = box.getAttribute('position');
  const tmp = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    tmp.fromBufferAttribute(pos, i).applyMatrix4(m);
    P.push(tmp.x, tmp.y, tmp.z);
  }
}

/* ---------------- 主入口 ---------------- */
export function createBambooGrove(paper, inkDeep, inkMid) {
  const group = new THREE.Group();
  const mats = [];
  const rng = rngFrom(20261125);

  const bambooMat = makeMat(BAMBOO_FRAG, paper, inkDeep, inkMid);
  const leafMat   = makeMat(LEAF_FRAG,   paper, inkDeep, inkMid);
  const stoneMat  = makeMat(STONE_FRAG,  paper, inkDeep, inkMid, { uCrack: { value: 9 }, uBase: { value: 0.12 }, uEdgeFade: { value: 1 }, uFoot: { value: 1 } });
  // 路浅、林深：国画的路是「留」出来的，靠两侧墨色反衬，不是刷一条深色带
  // 0.80 太白：近看会读成一条水泥路。0.64 才留得住「石径」的墨色，
  // 又仍然比两侧竹林浅 —— 国画的路是留出来的，不是刷出来的。
  const roadMat   = makeMat(STONE_FRAG,  paper, inkDeep, inkMid, { uCrack: { value: 22 }, uBase: { value: 0.64 }, uEdgeFade: { value: 1 } });
  const groundMat = makeMat(STONE_FRAG,  paper, inkDeep, inkMid, { uCrack: { value: 0 }, uBase: { value: 0.18 }, uEdgeFade: { value: 1 }, uGround: { value: 1 } });
  const sealMat   = makeMat(SEAL_FRAG,   paper, inkDeep, inkMid);
  const strokeMat = makeMat(SEAL_FRAG,   paper, inkDeep, inkMid);   // 白文用纸色
  strokeMat.uniforms.uSeal.value = paper.clone();

  /* --- 山门尺寸：材质与几何共用同一套数 --- */
  const GW = 9, GH = 22, GD = 9;
  const gateCY = PATH.y + GH * 0.40;

  const cliffMat = makeMat(CLIFF_FRAG, paper, inkDeep, inkMid, {
    uGapZ:    { value: GATE.z },
    uHalfD:   { value: GD * 0.5 },
    uGapX:    { value: GATE.x },
    uGapHalf: { value: GATE.gap * 0.5 },
    uTopY:    { value: gateCY + GH * 0.5 },
  });
  const glowMat = new THREE.ShaderMaterial({
    vertexShader: NEAR_VERT,
    fragmentShader: GLOW_FRAG,
    uniforms: {
      uPaper:    { value: paper },
      uInkDeep:  { value: inkDeep },
      uInkMid:   { value: inkMid },
      uLightDir: { value: new THREE.Vector3(0.86, 0.42, 0.16).normalize() },
      uFogK:     { value: 0.026 },
    },
    side: THREE.DoubleSide,
  });
  mats.push(bambooMat, leafMat, stoneMat, roadMat, groundMat, sealMat, strokeMat, cliffMat, glowMat);

  /* 石碑坐标提前定义：竹林生成时必须先知道碑在哪，才能清出碑前空地 */
  const STELE_S = 0.055;
  const stelePos = PATH.place(STELE_S, 2.72);
  const steleHit = [];
  const STELE_H = 2.72;
  const BODY_Y0 = 0.52;                          // 碑身底相对 PATH.y
  const FACE_Z  = stelePos.z + 0.33;             // 碑身正面基准
  const SEAL_Y  = PATH.y + BODY_Y0 + STELE_H * 0.56;
  const steleSealPos = new THREE.Vector3(stelePos.x, SEAL_Y, FACE_Z + 0.035);
  const HIDE_M = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -9999, 0), new THREE.Quaternion(),
    new THREE.Vector3(0.0001, 0.0001, 0.0001));
  const nearStele = (x, z) => Math.hypot(x - stelePos.x, z - stelePos.z) < 6.4;

  /* --- 1. 路面：林下地 + 石径（沿曲线挤出的带状 mesh） --- */
  function ribbon(halfFn, yOff, mat, SEG) {
    const P = [], UV = [], TONE = [], IDX = [];
    for (let i = 0; i <= SEG; i++) {
      const s = i / SEG;
      const n = PATH.normal(s), c = PATH.point(s);
      const half = halfFn(s);
      const l = c.clone().addScaledVector(n, -half);
      const r = c.clone().addScaledVector(n,  half);
      P.push(l.x, l.y + yOff, l.z, r.x, r.y + yOff, r.z);
      UV.push(0, s, 1, s);
      TONE.push(rng() * 0.5, rng() * 0.5);
      if (i < SEG) {
        const k = i * 2;
        IDX.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setAttribute('aTone', new THREE.Float32BufferAttribute(TONE, 1));
    g.setIndex(IDX);
    g.computeVertexNormals();
    const mesh = new THREE.Mesh(g, mat);
    mesh.layers.enable(1);
    return mesh;
  }
  // 林下地：宽而极淡，让竹有「地」，不在虚空里悬着
  group.add(ribbon(s => 34 * (1 - smooth01(0.93, 1.0, s) * 0.93), 0.0, groundMat, 110));
  // 石径：窄，两侧化入纸色
  group.add(ribbon(s => PATH.width * 0.5 * (1 + 0.075 * Math.sin(s * 41)), 0.05, roadMat, 170));

  /* --- 2. 竹竿 + 竹叶：全部 InstancedMesh --- */
  const STALK = 1200, LEAF = 26000;
  {
    const stalkGeo = new THREE.CylinderGeometry(0.58, 0.90, 1, 8 * HQ.geomK, 1 * HQ.geomK, false);
    const n = stalkGeo.getAttribute('position').count;
    stalkGeo.setAttribute('aTone', new THREE.Float32BufferAttribute(
      Array.from({ length: n }, () => rng() * 0.7), 1));
    const stalks = new THREE.InstancedMesh(stalkGeo, bambooMat, STALK);
    stalks.layers.enable(1);
    stalks.frustumCulled = false;

    const leafGeo = leafGeometry();
    const leaves = new THREE.InstancedMesh(leafGeo, leafMat, LEAF);
    leaves.layers.enable(1);
    leaves.frustumCulled = false;

    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(),
          QZ = new THREE.Quaternion(), QY = new THREE.Quaternion(),
          S = new THREE.Vector3(), V = new THREE.Vector3(), E = new THREE.Euler(),
          TIP = new THREE.Vector3(),
          AXIS_Y = new THREE.Vector3(0, 1, 0), AXIS_Z = new THREE.Vector3(0, 0, 1);
    let li = 0;

    for (let i = 0; i < STALK; i++) {
      // 竹林止于豁然台之前；山门前后各留 9m 空地 ——「林尽石出」，
      // 否则竹子会一路怼到石隙口，山门根本露不出来。
      let s = rng() * 0.940;
      for (let k = 0; k < 3 && Math.abs(s - PATH.gateS) < 0.062; k++) s = rng() * 0.872;
      const side = rng() < 0.5 ? -1 : 1;
      // 近路密、远处疏：幂次偏斜，多数落在 2.4~7m
      const d = 2.35 + Math.pow(rng(), 1.55) * 17.5;
      const base = PATH.place(s, side * d);
      base.x += (rng() - 0.5) * 1.3;
      base.z += (rng() - 0.5) * 1.3;
      // 碑前清场：石碑立在径首右侧，绝不能被竹子挡住（用户明确要求）。
      // InstancedMesh 不能删实例，把这根缩到零并沉到地下即可。
      if (nearStele(base.x, base.z)) {
        stalks.setMatrixAt(i, HIDE_M);
        continue;
      }
      const H = 10 + rng() * 10;
      const R = 0.145 + rng() * 0.085;

      // 16% 向路内倾，形成夹道的拱
      const inward = rng() < 0.16 ? -side * (0.14 + rng() * 0.18) : 0;
      const tiltZ = (rng() - 0.5) * 0.09 + inward;
      const tiltX = (rng() - 0.5) * 0.09;
      E.set(tiltX, rng() * 6.283, tiltZ);
      Q.setFromEuler(E);
      S.set(R, H, R);
      V.copy(base); V.y += H * 0.5;
      stalks.setMatrixAt(i, M.compose(V, Q, S));

      // 叶簇：2~3 个簇点，每簇 3~4 片，方位错开 → 成簇而不是散落
      const nClusters = rng() < 0.5 ? 4 : 3;
      for (let c2 = 0; c2 < nClusters && li < LEAF; c2++) {
        const t = c2 === 0 ? (0.26 + rng() * 0.12)
                : c2 === 1 ? (0.50 + rng() * 0.14)
                : c2 === 2 ? (0.70 + rng() * 0.14)
                :            (0.86 + rng() * 0.12);
        // 叶集中在上部：竹子下半截是光竿，叶子从头铺到脚就成了树
        const ctr = base.clone();
        ctr.x += tiltZ * H * t * 0.55;     // 跟随竹竿倾斜
        ctr.z -= tiltX * H * t * 0.55;
        ctr.y += H * t;
        const basePhi = rng() * 6.283;
        const nLeaf = 4 + Math.floor(rng() * 4);
        for (let k = 0; k < nLeaf && li < LEAF; k++) {
          const L = 0.46 + rng() * 0.44;
          const phi = basePhi + k * (1.05 + rng() * 0.45);
          const theta = Math.PI * (0.54 + rng() * 0.26);
          QZ.setFromAxisAngle(AXIS_Z, theta);
          QY.setFromAxisAngle(AXIS_Y, phi);
          Q.copy(QY).multiply(QZ);
          TIP.set(0, 1, 0).applyQuaternion(Q);           // 叶尖指向
          const c = ctr.clone().addScaledVector(TIP, L * 0.40);
          S.set(0.42 + rng() * 0.16, L * 0.75, 1);
          leaves.setMatrixAt(li++, M.compose(c, Q, S));
        }
      }
    }
    // 前景框景竹：贴近相机的粗竹，给画面左右立两根"柱"
    for (let i = 0; i < 26; i++) {
      const s = 0.13 + rng() * 0.68;
      const side = rng() < 0.5 ? -1 : 1;
      const d = 2.15 + rng() * 1.15;
      const b = PATH.place(s, side * d);
      if (nearStele(b.x, b.z)) { stalks.setMatrixAt(200 + i, HIDE_M); continue; }
      const H = 13 + rng() * 7;
      const R = 0.062 + rng() * 0.032;
      const tiltZ = -side * (0.05 + rng() * 0.10);
      E.set((rng() - 0.5) * 0.05, rng() * 6.283, tiltZ);
      Q.setFromEuler(E);
      S.set(R, H, R);
      V.copy(b); V.y += H * 0.5;
      stalks.setMatrixAt(200 + i, M.compose(V, Q, S));
    }

    // 多余额度缩到零，避免出现悬浮碎片
    for (; li < LEAF; li++) {
      leaves.setMatrixAt(li, M.compose(
        new THREE.Vector3(0, -9999, 0), new THREE.Quaternion(),
        new THREE.Vector3(0.0001, 0.0001, 0.0001)));
    }
    stalks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    group.add(stalks, leaves);
  }

  /* --- 3. 山门：两片崖壁夹出石隙，缝里透白（一线天） --- */
  let gateGlow = null;
  {
    const half = GATE.gap * 0.5;
    for (const side of [-1, 1]) {
      const g = cliffGeometry(GW, GH, GD, 4100 + (side + 1) * 77, -side, -side * GW * 0.5);
      const mesh = new THREE.Mesh(g, cliffMat);
      mesh.position.set(GATE.x + side * (half + GW * 0.5), gateCY, GATE.z);
      mesh.layers.enable(1);
      group.add(mesh);
    }
    // 石隙出口的天光片：从缝里望去必有一片白，穿门的那一刻才「豁然」
    // 必须比缝宽得多：斜看时片边会从缝里露出来，变成一块亮角
    const plane = new THREE.PlaneGeometry(GATE.gap * 3.0, GH * 1.45);
    plane.setAttribute('aTone', new THREE.Float32BufferAttribute(new Array(4).fill(0.3), 1));
    gateGlow = new THREE.Mesh(plane, glowMat);
    gateGlow.position.set(GATE.x, gateCY, GATE.z - GD * 0.5 - 0.45);
    group.add(gateGlow);
  }

  /* --- 4. 石碑：碑趺 / 碑身 / 碑额 + 嵌入碑面的朱砂印龛 --- */
  {
    const withTone = (g, v = 0.25) => {
      const n = g.getAttribute('position').count;
      g.setAttribute('aTone', new THREE.Float32BufferAttribute(new Array(n).fill(v), 1));
      return g;
    };
    const add = (geo, mat, x, y, z) => {
      const m = new THREE.Mesh(geo, mat);
      m.position.set(x, y, z);
      m.layers.enable(1);
      group.add(m);
      return m;
    };

    // ① 碑趺：两级收分的宽厚石座。有座才读作「碑」，没座就是一块竖砖。
    add(rockGeometry(2.72, 0.46, 1.26, 7701, 0.05), stoneMat, stelePos.x, PATH.y + 0.23, stelePos.z);
    add(rockGeometry(2.14, 0.26, 1.00, 7702, 0.05), stoneMat, stelePos.x, PATH.y + 0.59, stelePos.z);

    // ② 碑身：上窄下宽的收分，低扰动 → 读作整石
    const bodyGeo = rockGeometry(1.74, STELE_H, 0.62, 7777, 0.055);
    const bp = bodyGeo.getAttribute('position');
    for (let i = 0; i < bp.count; i++) {
      const k = (bp.getY(i) + STELE_H * 0.5) / STELE_H;
      bp.setX(i, bp.getX(i) * (1 - 0.07 * k));
    }
    bodyGeo.computeVertexNormals();
    add(bodyGeo, stoneMat, stelePos.x, PATH.y + BODY_Y0 + STELE_H * 0.5, stelePos.z);

    // ③ 碑额：一道檐线 + 两层压顶，读作「碑首」而不是一顶碎石帽
    const topY = PATH.y + BODY_Y0 + STELE_H;
    add(withTone(new THREE.BoxGeometry(2.26, 0.11, 0.86), 0.28), stoneMat,
        stelePos.x, topY + 0.06, stelePos.z);
    add(rockGeometry(1.94, 0.40, 0.76, 7788, 0.045), stoneMat,
        stelePos.x, topY + 0.32, stelePos.z);
    add(rockGeometry(1.40, 0.24, 0.64, 7789, 0.045), stoneMat,
        stelePos.x, topY + 0.63, stelePos.z);

    // ④ 印龛：朱砂印「嵌进」碑面，不再是浮在半空的 HTML 按钮。
    //    四道石框从碑面凸出 0.12m，朱印退在框内 0.09m —— 有了框才有「龛」，
    //    印才是压进石头里的，而不是贴上去的一张红纸。
    const recessMat = makeMat(SEAL_FRAG, paper, inkDeep, inkMid);
    recessMat.uniforms.uSeal.value = inkDeep.clone();
    mats.push(recessMat);

    const FW = 0.86, IN = 0.62, FT = 0.15;        // 框外沿 / 内沿 / 凸出厚度
                                                   // 印面 0.92 → 0.62：满涂朱砂在 2.7m 宽的碑上
                                                   // 占掉三成碑面，读作「贴了一张红纸」；
                                                   // 印章本就该是「一点朱」，不是一块红底。
    const barL = (FW - IN) * 0.5;                  // 单边条宽 = 0.12（不能取 FW-IN，
                                                   // 那样条会压住印面，侧面看多出一根黑柱）
    const off = (FW - barL) * 0.5;                 // 正好内沿 / 外沿对齐
    for (const [sx, sy, w, h] of [
      [0,  off, FW, barL],
      [0, -off, FW, barL],
      [-off, 0, barL, IN],
      [ off, 0, barL, IN],
    ]) {
      add(withTone(new THREE.BoxGeometry(w, h, FT), 0.26), stoneMat,
          stelePos.x + sx, SEAL_Y + sy, FACE_Z + FT * 0.5 - 0.02);
    }

    // 龛底压一层深墨，朱印边缘才不会和石头灰糊在一起
    add(withTone(new THREE.PlaneGeometry(IN + 0.06, IN + 0.06), 0.20), recessMat,
        stelePos.x, SEAL_Y, FACE_Z + 0.028);
    add(withTone(new THREE.PlaneGeometry(0.60, 0.60), 0.20), sealMat,
        stelePos.x, SEAL_Y, FACE_Z + 0.035);

    // 白文：一笔折线（起笔 → 折 → 收笔），纯几何不写字
    const P = [];
    const cx = stelePos.x, cy = SEAL_Y, cz = FACE_Z + 0.045;
    strokeLine(P, new THREE.Vector3(cx - 0.16, cy + 0.16, cz),
                  new THREE.Vector3(cx + 0.14, cy + 0.16, cz), 0.054, 0);
    strokeLine(P, new THREE.Vector3(cx + 0.14, cy + 0.16, cz),
                  new THREE.Vector3(cx + 0.14, cy - 0.06, cz), 0.054, 0);
    strokeLine(P, new THREE.Vector3(cx + 0.14, cy - 0.06, cz),
                  new THREE.Vector3(cx - 0.07, cy - 0.18, cz), 0.054, 0);
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    const uv = [], tone = [];
    for (let i = 0; i < P.length / 3; i++) { uv.push(0.5, 0.5); tone.push(0.2); }
    sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    sg.setAttribute('aTone', new THREE.Float32BufferAttribute(tone, 1));
    sg.computeVertexNormals();
    add(sg, strokeMat, 0, 0, 0);

    // 点击热区：罩住整碑（含碑额）的隐形薄箱。
    // 碑石是不规则碎面，直接 raycast 命中率低、手感「点不中」。
    const hit = new THREE.Mesh(
      new THREE.BoxGeometry(3.0, 4.6, 1.6),
      new THREE.MeshBasicMaterial({ visible: false })
    );
    hit.position.set(stelePos.x, PATH.y + BODY_Y0 + STELE_H * 0.5 + 0.25, stelePos.z + 0.10);
    group.add(hit);
    steleHit.push(hit);
  }

  return {
    group,
    mats,
    whiteInkMat: strokeMat,     // 白文随纸色变化
    stelePos,
    steleSealPos,
    steleHit,
    steleS: STELE_S,
    gateGlow,
    setSteleHover(on) { sealMat.uniforms.uHover.value = on ? 1 : 0; },
    hideGateGlow() { if (gateGlow) gateGlow.visible = false; },
    // 御风是从云上俯瞰群山：近景若还在，竹林会变成一团浮在云海上的黑点
    setVisible(v) { group.visible = v; },
    triangles: STALK * 20 + LEAF * 2 + 150 * 2 + 4 * 108,
    setFog(k) { for (const m of mats) m.uniforms.uFogK.value = k; },
  };
}

/* =====================================================================
 * §33 竹林独立场景
 * ---------------------------------------------------------------------
 * 用户要求：「竹林部分单独建立一个场景，不要和主场景放在一起」。
 * 上面的 createBambooGrove 是旧版「主场景里靠 visible 切换的 140m 穿林动线」，
 * 本轮起不再被 main.js 调用（保留源码仅供对照）。这里另起一套紧凑局部坐标：
 *   原点 = 石碑，+z = 相机方向，-z = 林深与门的去向，地面 y=0。
 * 不再「走过去」，所以竹林只铺 20m 纵深、半径 11m，石碑正对镜头。
 *
 * 阶段由 main.js 驱动：
 *   intro  地面无路径（roadMat.uReveal=0），碑面 S 印
 *   path   setPathReveal(0→1)：石径从碑脚向 -z 生长
 *   gate   setGate(0→1)：路径尽头浮出时空门（墨色旋涡 + 旋转刻度）
 *   open   掩卷后渲染目标切回主 scene / camera
 *
 * 动效：NEAR_VERT 的 uSway 只给竹竿与竹叶，按高度平方加权低频摆动；
 *       落叶用 FALL_VERT 按 uTime 循环下落 + 横向飘摆。
 * ===================================================================== */

/* 落叶：复用 LEAF_FRAG 的墨叶，只换顶点动画 */
const FALL_VERT = /* glsl */`
uniform float uTime, uSpan;
attribute float aTone;
attribute float aSeed;
varying vec3  vWorld;
varying vec3  vNormalW;
varying vec2  vUv;
varying float vTone;
void main(){
  #ifdef USE_INSTANCING
    mat4 im = instanceMatrix;
  #else
    mat4 im = mat4(1.0);
  #endif
  vec4 wp = modelMatrix * im * vec4(position, 1.0);
  float ph = aSeed;
  float fall = mod(uTime * (0.40 + 0.34 * ph) + ph * 13.0, uSpan);
  wp.y = 8.6 - fall;                                   // 8.6m → -2.9m 后循环
  wp.x += sin(uTime * 0.85 + ph * 31.0) * 0.62 + fall * 0.09;
  wp.z += cos(uTime * 0.62 + ph * 19.0) * 0.42;
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * mat3(im) * normal);
  vUv = uv;
  vTone = aTone;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/* 时空门：竖直圆面，墨色旋涡 + 双环刻度（与天空法阵同一套符箓语言） */
const GATE_VERT = /* glsl */`
varying vec2 vUv;
void main(){
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;
const GATE_FRAG = /* glsl */`
uniform vec3  uPaper, uInkDeep, uInkMid, uGold;
uniform float uTime, uOpen, uFlare;
varying vec2 vUv;

/* 点到线段的距离：六芒星 = 两个等边三角形共 6 条边 */
float segDist(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

void main(){
  vec2 q = (vUv - 0.5) * 2.0;
  float r = length(q);
  if (r > 1.0) discard;
  float ang = atan(q.y, q.x);

  /* §34 不再用 ang*3.0 的三叶旋涡（用户读作「三叶瓣」）：
     改成纯径向墨晕 + 六向轻纹，中心留白给六芒星。 */
  float six = 0.5 + 0.5 * cos(ang * 6.0 - uTime * 0.55 + r * 7.0);
  float tunnel = (1.0 - smoothstep(0.0, 0.86, r)) * (0.22 + 0.10 * six);
  vec3 col = mix(uPaper, uInkMid, tunnel);

  /* 双环刻度（与天空法阵同一套符箓语言） */
  float ringA = smoothstep(0.72, 0.78, r) * (1.0 - smoothstep(0.84, 0.90, r));
  float ringB = smoothstep(0.90, 0.94, r) * (1.0 - smoothstep(0.97, 1.00, r));
  float ticks = pow(0.5 + 0.5 * cos(ang * 24.0 + uTime * 0.55), 8.0);
  col = mix(col, uInkDeep, ringA * 0.62 + ringB * 0.34);
  col = mix(col, uPaper, ticks * (ringA + ringB) * 0.42);

  /* 六芒星：顶点半径 R，两组三角形分别朝上 / 朝下，缓慢自转。
     mat2 按列主序构造，保持图案不镜像。 */
  float ca = cos(uTime * 0.10), sa = sin(uTime * 0.10);
  vec2 p = mat2(ca, sa, -sa, ca) * q;
  const float R = 0.56;
  const float H = 0.8660254;
  vec2 A = vec2( 0.0,  R), B = vec2(-H * R, -0.5 * R), C = vec2(H * R, -0.5 * R);
  vec2 D = vec2( 0.0, -R), E = vec2(H * R,  0.5 * R), F = vec2(-H * R,  0.5 * R);
  float d = min(min(segDist(p,A,B), segDist(p,B,C)), segDist(p,C,A));
  d = min(d, min(min(segDist(p,D,E), segDist(p,E,F)), segDist(p,F,D)));
  float w  = 0.011 + 0.005 * (1.0 - smoothstep(0.0, 0.6, r));
  float star = 1.0 - smoothstep(w, w + 0.010, d);
  float core = 1.0 - smoothstep(0.032, 0.052, r);
  col = mix(col, uInkDeep, star * 0.92 + core * 0.55);

  float a = (ringA * 0.82 + ringB * 0.52 + tunnel * 0.80 + ticks * ringA * 0.30
             + star * 0.95 + core * 0.60) * uOpen;
  a *= 1.0 - smoothstep(0.94, 1.0, r);

  /* §35 门内柔光：不再用高幂 cos 拉出六条硬金线，改成低幂宽光羽 +
     宽过渡带的纸白光核。门只负责「亮起来」，虚化放射交给 flare 层。 */
  float petal = pow(0.5 + 0.5 * cos(ang * 6.0 - uTime * 0.12), 1.7);
  float plume = petal * (1.0 - smoothstep(0.08, 0.92 * uFlare + 0.14, r));
  float blow  = 1.0 - smoothstep(0.62 * uFlare - 0.30, 0.62 * uFlare + 0.32, r);
  col = mix(col, uGold, clamp(plume * uFlare * 0.30, 0.0, 1.0));
  col = mix(col, uPaper, clamp(blow * 0.72, 0.0, 1.0));
  a = max(a, (plume * 0.34 + blow * 0.58) * uFlare);
  gl_FragColor = vec4(col, clamp(a, 0.0, 1.0));
}`;

/* §35 光芒大显：整体换成「虚化」语言 —— 不再有边界清楚的六条硬线，
   而是宣纸洇开的暖白柔光晕 + 六向宽光羽 + 散景光斑 + 低对比浮印。
   边缘全程用高斯衰减 / 宽 smoothstep 收，越到外围越淡，像镜头虚化。 */
const FLARE_FRAG = /* glsl */`
uniform vec3  uPaper, uGold;
uniform float uFlare, uTime;
varying vec2 vUv;

float segDist(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}

void main(){
  vec2 q = (vUv - 0.5) * 2.0;
  float r0 = length(q);
  float ang = atan(q.y, q.x);

  /* 宣纸洇开：边缘轻微不规则，光晕才不像塑料圆盘 */
  float wob = 0.020 * sin(ang * 7.0 + uTime * 0.35)
            + 0.014 * sin(ang * 13.0 - uTime * 0.21);
  float r = max(0.0, r0 + wob * (0.4 + 0.6 * uFlare));

  /* 主体：一团暖白柔光，高斯衰减 + 极宽收边 */
  float R = 0.32 + 0.90 * uFlare;
  float halo = exp(-2.1 * (r / R) * (r / R));
  float veil = 1.0 - smoothstep(R * 0.50, R * 1.40, r);

  /* 六向「光羽」：低幂角向 + 径向指数衰减，宽而虚，不是六条直线 */
  float petal = pow(0.5 + 0.5 * cos(ang * 6.0 - uTime * 0.10), 1.6);
  float plume = petal * exp(-2.4 * r / R) * (1.0 - smoothstep(R * 0.85, R * 1.55, r));

  /* 散景光斑：六向各一枚柔圆 bokeh，随进度向外飘、边缘全虚 */
  float bokeh = 0.0;
  for (int i = 0; i < 6; i++) {
    float a  = float(i) * 1.0471976 + 0.12 * sin(uTime * 0.20);
    float dd = (0.22 + 0.60 * uFlare) * (0.72 + 0.28 * sin(float(i) * 2.1));
    vec2  c  = vec2(cos(a), sin(a)) * dd;
    float ra = 0.055 + 0.032 * sin(float(i) * 1.7 + 0.6);
    float d0 = length(q - c);
    bokeh += (1.0 - smoothstep(ra * 0.12, ra, d0)) * (0.28 + 0.13 * sin(float(i) * 3.1));
  }

  /* 门内六芒星在光里浮出，但柔边低对比，且随进度慢慢融进光晕 */
  float k = 1.0 + 7.0 * uFlare * uFlare;
  /* 与门内 GATE_FRAG 共用 uTime*0.10 旋转，两枚星才不会错开成 12 角菊花 */
  float ca = cos(uTime * 0.10), sa = sin(uTime * 0.10);
  vec2  s = mat2(ca, sa, -sa, ca) * (q * k);
  const float SR = 0.56, H = 0.8660254;
  vec2 A = vec2( 0.0, SR), B = vec2(-H*SR, -0.5*SR), C = vec2(H*SR, -0.5*SR);
  vec2 D = vec2( 0.0,-SR), E = vec2(H*SR,  0.5*SR), F = vec2(-H*SR,  0.5*SR);
  float d = min(min(segDist(s,A,B), segDist(s,B,C)), segDist(s,C,A));
  d = min(d, min(min(segDist(s,D,E), segDist(s,E,F)), segDist(s,F,D)));
  float star = (1.0 - smoothstep(0.010, 0.060, d)) * (1.0 - 0.55 * uFlare);

  /* 只给光羽 / 光斑 / 浮印一点赭金，主体始终纸白，竹林不被染黄 */
  vec3 col = mix(uPaper, uGold,
    clamp(halo * 0.22 + plume * 0.34 + bokeh * 0.26 + star * 0.55, 0.0, 0.72));
  float a = (halo * 0.48 + veil * 0.18 + plume * 0.26 + bokeh * 0.18 + star * 0.34)
            * smoothstep(0.0, 0.10, uFlare);
  a *= 1.0 - smoothstep(0.90, 1.16, r0);   // 平面边缘收干净
  if (a < 0.003) discard;
  gl_FragColor = vec4(col, clamp(a, 0.0, 0.94));
}`;

export function createGroveScene(paper, inkDeep, inkMid, aspect) {
  const scene = new THREE.Scene();
  scene.background = paper.clone();
  // 独立相机：石碑略偏画面右侧，左侧留出竹林纵深（沿用旧引首的构图意图）
  const camera = new THREE.PerspectiveCamera(40, aspect, 0.1, 260);
  camera.position.set(-0.90, 2.42, 9.0);
  camera.lookAt(0.10, 1.48, -1.0);

  const group = new THREE.Group();
  scene.add(group);
  const mats = [];
  const rng = rngFrom(20261127);
  const FOG = 0.052;

  const bambooMat = makeMat(BAMBOO_FRAG, paper, inkDeep, inkMid,
    { uFogK: { value: FOG }, uSway: { value: 1 }, uSwayBase: { value: 0 }, uSwayH: { value: 11 } });
  const leafMat = makeMat(LEAF_FRAG, paper, inkDeep, inkMid,
    { uFogK: { value: FOG }, uSway: { value: 1 }, uSwayBase: { value: 0 }, uSwayH: { value: 11 } });
  const stoneMat = makeMat(STONE_FRAG, paper, inkDeep, inkMid,
    { uFogK: { value: FOG }, uCrack: { value: 9 }, uBase: { value: 0.14 }, uEdgeFade: { value: 1 }, uFoot: { value: 1 } });
  const groundMat = makeMat(STONE_FRAG, paper, inkDeep, inkMid,
    { uFogK: { value: FOG }, uCrack: { value: 0 }, uBase: { value: 0.14 }, uEdgeFade: { value: 1 }, uGround: { value: 1 } });
  // §33 路径要比林下地明显更浅（国画「路是留出来的」）：地面压深一档、
  // 路面提到 0.80，两侧化白从 0 收到 0.42，避免整条路糊进纸色里。
  const roadMat = makeMat(STONE_FRAG, paper, inkDeep, inkMid,
    { uFogK: { value: FOG }, uCrack: { value: 26 }, uBase: { value: 0.80 }, uEdgeFade: { value: 0.42 }, uReveal: { value: 0 } });
  const sealMat = makeMat(SEAL_FRAG, paper, inkDeep, inkMid, { uFogK: { value: FOG } });
  const strokeMat = makeMat(SEAL_FRAG, paper, inkDeep, inkMid, { uFogK: { value: FOG } });
  strokeMat.uniforms.uSeal.value = paper.clone();      // 白文随纸色
  const recessMat = makeMat(SEAL_FRAG, paper, inkDeep, inkMid, { uFogK: { value: FOG } });
  recessMat.uniforms.uSeal.value = inkDeep.clone();

  /* --- 1. 林下地 --- */
  const withTone = (g, v = 0.25) => {
    const n = g.getAttribute('position').count;
    g.setAttribute('aTone', new THREE.Float32BufferAttribute(new Array(n).fill(v), 1));
    return g;
  };
  const add = (geo, mat, x, y, z) => {
    const m = new THREE.Mesh(geo, mat);
    m.position.set(x, y, z);
    group.add(m);
    return m;
  };
  const HIDE_M = new THREE.Matrix4().compose(
    new THREE.Vector3(0, -9999, 0), new THREE.Quaternion(),
    new THREE.Vector3(0.0001, 0.0001, 0.0001));
  {
    const g = new THREE.PlaneGeometry(34, 42, 8 * HQ.geomK, 8 * HQ.geomK);
    g.rotateX(-Math.PI / 2);
    add(withTone(g, 0.30), groundMat, 0, -0.02, -5.0);
  }

  /* --- 2. 石径：初始不可见，点碑后由 uReveal 从 0 长到 1 --- */
  {
    const SEG = 72 * HQ.geomK, P = [], UV = [], TONE = [], IDX = [];
    for (let i = 0; i <= SEG; i++) {
      const s = i / SEG;
      const z = 0.55 - 12.7 * s;
      // §33 从碑脚向画面左侧弯出去：时空门落在路径尽头，才不会被石碑挡住
      const x = -3.30 * smooth01(0.10, 0.88, s)
              + 0.30 * Math.sin(s * Math.PI * 1.7) * (1 - s * 0.35);
      const half = 0.95;
      P.push(x - half, 0.012, z, x + half, 0.012, z);
      UV.push(0, s, 1, s);
      TONE.push(rng() * 0.5, rng() * 0.5);
      if (i < SEG) { const k = i * 2; IDX.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
    g.setAttribute('aTone', new THREE.Float32BufferAttribute(TONE, 1));
    g.setIndex(IDX);
    g.computeVertexNormals();
    group.add(new THREE.Mesh(g, roadMat));
  }

  /* --- 3. 竹竿 + 竹叶：紧凑竹林，碑前与径心清场 --- */
  const STALK = Math.round(170 * HQ.bambooK), LEAF = Math.round(3000 * HQ.densityK);
  {
    const stalkGeo = new THREE.CylinderGeometry(0.58, 0.90, 1, 8 * HQ.geomK, 1 * HQ.geomK, false);
    const n = stalkGeo.getAttribute('position').count;
    stalkGeo.setAttribute('aTone', new THREE.Float32BufferAttribute(
      Array.from({ length: n }, () => rng() * 0.7), 1));
    const stalks = new THREE.InstancedMesh(stalkGeo, bambooMat, STALK);
    stalks.frustumCulled = false;
    const leaves = new THREE.InstancedMesh(leafGeometry(), leafMat, LEAF);
    leaves.frustumCulled = false;

    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), QZ = new THREE.Quaternion(),
          QY = new THREE.Quaternion(), S = new THREE.Vector3(), V = new THREE.Vector3(),
          E = new THREE.Euler(), TIP = new THREE.Vector3(),
          AY = new THREE.Vector3(0, 1, 0), AZ = new THREE.Vector3(0, 0, 1);
    let li = 0, si = 0;
    // §33 清出「相机 → 石碑」整条视线走廊：近景竹绝不能挡住碑；
    // 另外给门周围留一圈空地，否则门会被竹竿切碎。
    const clear = (x, z) => Math.hypot(x, z) < 2.9
                         || (Math.abs(x) < 2.45 && z < 8.0 && z > -14.0)
                         || Math.hypot(x + 3.30, z + 12.0) < 3.7;
    const plant = (x, z, H, R, tiltZ, tiltX, withLeaves) => {
      if (si >= STALK) return;
      E.set(tiltX, rng() * 6.283, tiltZ); Q.setFromEuler(E);
      S.set(R, H, R); V.set(x, H * 0.5, z);
      stalks.setMatrixAt(si++, M.compose(V, Q, S));
      if (!withLeaves) return;
      const nc = 3 + (rng() < 0.5 ? 1 : 0);
      for (let c = 0; c < nc && li < LEAF; c++) {
        const t = 0.28 + (c + rng() * 0.4) * 0.18;
        const ctr = new THREE.Vector3(x + tiltZ * H * t * 0.55, H * t, z - tiltX * H * t * 0.55);
        const bp = rng() * 6.283, nl = 4 + Math.floor(rng() * 3);
        for (let k = 0; k < nl && li < LEAF; k++) {
          const L = 0.44 + rng() * 0.42;
          const phi = bp + k * (1.05 + rng() * 0.45);
          const theta = Math.PI * (0.54 + rng() * 0.26);
          QZ.setFromAxisAngle(AZ, theta); QY.setFromAxisAngle(AY, phi);
          Q.copy(QY).multiply(QZ);
          TIP.set(0, 1, 0).applyQuaternion(Q);
          const c2 = ctr.clone().addScaledVector(TIP, L * 0.40);
          S.set(0.42 + rng() * 0.16, L * 0.75, 1);
          leaves.setMatrixAt(li++, M.compose(c2, Q, S));
        }
      }
    };
    for (let i = 0; i < STALK - 18; i++) {
      const x = (rng() - 0.5) * 22, z = 4.5 - rng() * 20.5;
      if (clear(x, z)) { stalks.setMatrixAt(si++, HIDE_M); continue; }
      const H = 6 + rng() * 5.5, R = 0.10 + rng() * 0.075;
      plant(x, z, H, R, (rng() - 0.5) * 0.10 - Math.sign(x) * 0.03,
            (rng() - 0.5) * 0.09, true);
    }
    // 前景框景竹：近相机左右各一列，画面有「门框」感
    for (let i = 0; i < 18; i++) {
      const side = i % 2 ? 1 : -1;
      plant(side * (4.3 + rng() * 2.4), 2.0 + rng() * 3.2,
            8 + rng() * 4, 0.055 + rng() * 0.03,
            -side * 0.06, (rng() - 0.5) * 0.05, false);
    }
    for (; si < STALK; si++) stalks.setMatrixAt(si, HIDE_M);
    for (; li < LEAF; li++) leaves.setMatrixAt(li, HIDE_M);
    stalks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    group.add(stalks, leaves);
  }

  /* --- 4. 落叶：循环下落 + 横向飘摆 --- */
  const FALL_N = Math.round(200 * HQ.densityK);
  const fallMat = makeMat(LEAF_FRAG, paper, inkDeep, inkMid,
    { uFogK: { value: FOG }, uSpan: { value: 11.5 } });
  fallMat.vertexShader = FALL_VERT;      // 材质尚未编译，直接换顶点着色器即可
  {
    const g = leafGeometry();
    const seeds = new Float32Array(FALL_N);
    for (let i = 0; i < FALL_N; i++) seeds[i] = rng();
    g.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    const falls = new THREE.InstancedMesh(g, fallMat, FALL_N);
    falls.frustumCulled = false;
    const M = new THREE.Matrix4(), Q = new THREE.Quaternion(),
          S = new THREE.Vector3(), V = new THREE.Vector3(), E = new THREE.Euler();
    for (let i = 0; i < FALL_N; i++) {
      E.set(rng() * 6.283, rng() * 6.283, rng() * 6.283); Q.setFromEuler(E);
      const k = 0.55 + rng() * 0.65;
      S.set(k, k, k);
      V.set((rng() - 0.5) * 17, 0, (rng() - 0.5) * 20 - 4);
      falls.setMatrixAt(i, M.compose(V, Q, S));
    }
    falls.instanceMatrix.needsUpdate = true;
    group.add(falls);
  }

  /* --- 5. 石碑：正面朝 +z（正对竹林相机），碑面换成 S 形白文 --- */
  const STELE_H = 2.9, BODY_Y0 = 0.55, FACE_Z = 0.33;
  const SEAL_Y = BODY_Y0 + STELE_H * 0.58;
  const stelePos = new THREE.Vector3(0, 0, 0);
  const steleSealPos = new THREE.Vector3(0, SEAL_Y, FACE_Z + 0.035);
  const steleHit = [];
  {
    add(rockGeometry(2.72, 0.46, 1.26, 7701, 0.05), stoneMat, 0, 0.23, 0);
    add(rockGeometry(2.14, 0.26, 1.00, 7702, 0.05), stoneMat, 0, 0.59, 0);
    const bodyGeo = rockGeometry(1.74, STELE_H, 0.62, 7777, 0.055);
    const bp = bodyGeo.getAttribute('position');
    for (let i = 0; i < bp.count; i++) {
      const k = (bp.getY(i) + STELE_H * 0.5) / STELE_H;
      bp.setX(i, bp.getX(i) * (1 - 0.07 * k));
    }
    bodyGeo.computeVertexNormals();
    add(bodyGeo, stoneMat, 0, BODY_Y0 + STELE_H * 0.5, 0);
    const topY = BODY_Y0 + STELE_H;
    add(withTone(new THREE.BoxGeometry(2.26, 0.11, 0.86), 0.28), stoneMat, 0, topY + 0.06, 0);
    add(rockGeometry(1.94, 0.40, 0.76, 7788, 0.045), stoneMat, 0, topY + 0.32, 0);
    add(rockGeometry(1.40, 0.24, 0.64, 7789, 0.045), stoneMat, 0, topY + 0.63, 0);

    const FW = 0.86, IN = 0.62, FT = 0.15, barL = (FW - IN) * 0.5, off = (FW - barL) * 0.5;
    for (const [sx, sy, w, h] of [
      [0, off, FW, barL], [0, -off, FW, barL],
      [-off, 0, barL, IN], [off, 0, barL, IN],
    ]) {
      add(withTone(new THREE.BoxGeometry(w, h, FT), 0.26), stoneMat,
          sx, SEAL_Y + sy, FACE_Z + FT * 0.5 - 0.02);
    }
    add(withTone(new THREE.PlaneGeometry(IN + 0.06, IN + 0.06), 0.20), recessMat,
        0, SEAL_Y, FACE_Z + 0.028);
    add(withTone(new THREE.PlaneGeometry(0.60, 0.60), 0.20), sealMat,
        0, SEAL_Y, FACE_Z + 0.035);

    // §33 S 形：一条竖直的正弦笔迹（上凸右、下凸左），逐段细笔拼出书法 S
    const P = [], cz = FACE_Z + 0.045, N = 34;
    let prev = null;
    for (let i = 0; i <= N; i++) {
      const t = i / N;
      const cur = new THREE.Vector3(
        -0.155 * Math.sin(t * Math.PI * 2.0),   // 上半凸左、下半凸右 = 标准 S
        SEAL_Y + 0.205 - 0.410 * t, cz);
      if (prev) strokeLine(P, prev, cur, 0.058, 0);
      prev = cur;
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute('position', new THREE.Float32BufferAttribute(P, 3));
    const uv = [], tone = [];
    for (let i = 0; i < P.length / 3; i++) { uv.push(0.5, 0.5); tone.push(0.2); }
    sg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    sg.setAttribute('aTone', new THREE.Float32BufferAttribute(tone, 1));
    sg.computeVertexNormals();
    add(sg, strokeMat, 0, 0, 0);

    const hit = new THREE.Mesh(new THREE.BoxGeometry(3.0, 4.6, 1.6),
      new THREE.MeshBasicMaterial({ visible: false }));
    hit.position.set(0, BODY_Y0 + STELE_H * 0.5 + 0.25, 0.10);
    group.add(hit);
    steleHit.push(hit);
  }

  /* --- 6. 时空门：路径尽头，初始不可见（§34 中心改六芒星） --- */
  const gold = new THREE.Color('#C68A32');
  const gateMat = new THREE.ShaderMaterial({
    vertexShader: GATE_VERT,
    fragmentShader: GATE_FRAG,
    uniforms: {
      uPaper:   { value: paper.clone() },
      uInkDeep: { value: inkDeep.clone() },
      uInkMid:  { value: inkMid.clone() },
      uGold:    { value: gold.clone() },
      uTime:    { value: 0 },
      uOpen:    { value: 0 },
      uFlare:   { value: 0 },
      uFogK:    { value: 0 },   // 占位：让 setFog / setColors 的统一遍历不报错
    },
    transparent: true, depthWrite: false, side: THREE.DoubleSide,
  });
  const gate = new THREE.Mesh(new THREE.PlaneGeometry(6.0, 6.0), gateMat);
  gate.position.set(-3.30, 2.25, -12.0);   // §33 与弯出去的路径尽头对齐，避开石碑
  gate.scale.setScalar(0.001);
  gate.visible = false;
  group.add(gate);

  /* --- 7. §34 光芒大显：以门心为心、扩张到整屏的赭金放射层 --- */
  const flareMat = new THREE.ShaderMaterial({
    vertexShader: GATE_VERT,          // 复用：同样是取 uv 的整平面
    fragmentShader: FLARE_FRAG,
    uniforms: {
      uPaper: { value: paper.clone() },
      uGold:  { value: gold.clone() },
      uFlare: { value: 0 },
      uTime:  { value: 0 },     // §35 洇开边缘 / 散景光斑的慢动
    },
    transparent: true, depthWrite: false, depthTest: false,
    side: THREE.DoubleSide,
  });
  const flare = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), flareMat);
  flare.position.copy(gate.position);
  flare.position.z += 0.35;               // 压在门前面
  flare.quaternion.copy(camera.quaternion); // billboard 正对竹林相机
  flare.renderOrder = 999;                // 盖住竹子 / 石碑，光才能铺满画面
  flare.scale.setScalar(0.001);
  flare.visible = false;
  group.add(flare);

  mats.push(bambooMat, leafMat, stoneMat, groundMat, roadMat,
            sealMat, strokeMat, recessMat, fallMat, gateMat, flareMat);

  return {
    scene, camera, group, mats,
    whiteInkMat: strokeMat,
    stelePos, steleSealPos, steleHit,
    steleS: 0.05,
    gateGlow: null,
    triangles: STALK * 20 + LEAF * 2 + FALL_N * 2 + 2000,

    setSteleHover(on) { sealMat.uniforms.uHover.value = on ? 1 : 0; },
    hideGateGlow() {},                        // 旧流程兼容：新场景没有天光片
    setVisible(v) { group.visible = v; },
    setFog(k) {
      for (const m of mats) if (m.uniforms.uFogK) m.uniforms.uFogK.value = k;
    },
    setColors(s) {
      for (const m of mats) {
        const u = m.uniforms;
        if (u.uPaper) u.uPaper.value.copy(s.paper);
        if (u.uInkDeep) u.uInkDeep.value.copy(s.inkDeep);
        if (u.uInkMid) u.uInkMid.value.copy(s.inkMid);
        if (u.uLightDir) u.uLightDir.value.copy(s.lightDir);
      }
      strokeMat.uniforms.uSeal.value.copy(s.paper);
      scene.background.copy(s.paper);
    },
    setPathReveal(v) { roadMat.uniforms.uReveal.value = Math.max(0, Math.min(1, v)); },
    setGate(v) {
      const e = Math.max(0, Math.min(1, v)), k = e * e * (3 - 2 * e);
      gate.visible = e > 0.002;
      gate.scale.setScalar(0.04 + 0.96 * k);
      gateMat.uniforms.uOpen.value = k;
    },
    /* §34 光芒大显：门内星芒与整屏放射层共用同一个 0→1 进度。
       平面从门面 6m 扩张到 48m（竹林相机 z≈9、门 z≈-12，48m 足够盖满画幅）。 */
    setFlare(v) {
      const e = Math.max(0, Math.min(1, v));
      gateMat.uniforms.uFlare.value = e;
      flareMat.uniforms.uFlare.value = e;
      flare.visible = e > 0.001;
      flare.scale.setScalar(6.0 + 42.0 * e * e);
    },
    update(t) {
      for (const m of mats) if (m.uniforms.uTime) m.uniforms.uTime.value = t;
    },
    resize(w, h) { camera.aspect = w / h; camera.updateProjectionMatrix(); },
  };
}
