import * as THREE from 'three';
import { NOISE_GLSL } from './shaders.js';
import { HQ } from './hq.js';

/*
 * §38 · 云上天梯 · 山门牌坊（第二轮校准）
 *
 * §37 建成 44 级腾空石阶 + 三开间四柱牌坊 + 三联金符匾额 + 三片起翘薄檐。
 * §38 按用户四点反馈重做：
 *   1) 平台扩大 —— 原 PW=92/PD=30 远小于牌坊四柱 x=±178，牌坊悬在台外；
 *      改为半宽 205、半深 52、中心移到 GZ，整个牌坊稳稳落在月台上。
 *   2) 两侧匾额不要文字 —— 左右小匾清空符文，只留绢底与云纹金边。
 *   3) 中央匾额改道家真言云篆 —— 参考「临兵斗者皆阵列前行」九字真言符箓
 *      （朱砂细线 / 目形符头 / 贯穿中竖带朱点 / 左右对称云勾 / 下部叉环），
 *      取 6 枚独立符字横排，朱砂红、轻微呼吸明灭，刻意不组成可辨认真字。
 *   4) 屋顶改造 —— 删掉原 eave() 的下凹起翘弧线（用户嫌丑），改为直坡：
 *      两侧开间用庑殿顶（四坡 + 正脊 + 四垂脊），中央开间用重檐歇山顶
 *      （下檐一圈四坡 + 上檐悬山两坡 + 三角山花 + 两道檐口 + 戗脊/博风）。
 *      所有檐口都是水平直线，屋面是平直斜坡，绝不做下凹曲线。
 *
 * 定位（与 p1 的 open 机位实测对齐）：
 *   open 相机 (-1.2, 235.7, 1360)，朝 -z、pitch 0.24、FOV 58°。
 *   主峰神树冠在 NDC y≈0.745，落在「中央大门洞」的透视范围里 ——
 *   牌坊是一道「框景」而非挡山的墙：三门洞通透，中间大门洞把神树主峰框进来。
 *   相机位姿、群山大景一律不动，只在 open 落点前方加这一组近景门户。
 *
 * 高度预算：原中檐 y=556 实测 NDC≈0.92（不出画）。本轮屋顶最高点 y=568，
 *   调试机位留约 0.08 NDC 余量；真实入场流程落点 z≈1500 更远，余量充足。
 *   中央匾额 y=528（513~543），下檐檐口 y=546，二者不互相遮挡；
 *   上额枋底 520 保持门洞上沿，神树仍从门洞透出。
 *
 * 尺度即「渺小」：台阶每级高 ≈4.7（人 1.7），牌坊柱高 ≈140，
 *   44 级向远处收敛的双透视线本身已足够表达；§39 依用户要求删掉了
 *   平台前沿那排小人影，不再用显式人形作尺度参照。
 *   台阶/平台下方全部留白（云海），是「腾空」而不是「依山」。
 *
 * 材质全部带 uPaper/uInkDeep/uInkMid/uGlow/uNight/uTime，
 *   由 vista.apply(s) 与 vista.update(t) 统一驱动 —— 无需单独 apply/update。
 *   石构件 mesh.layers.enable(1) 进法线通道，水墨后处理才会给它勾墨线。
 *   本轮多出两种石材色调：uTone=1 瓦面（淡墨 + 瓦垄）、uTone=2 脊条（中墨）。
 *
 * §39 按用户四点反馈再校准：
 *   1) 匾额符字改回金色（不要 §38 的朱砂红）—— 用比沉金边框更亮的暖金，
 *      深墨绢底上仍可读，符箓骨架与呼吸明灭不变。
 *   2) 两侧庑殿顶抬到顶部 —— 檐口 496→540 坐到柱顶，正脊 520→562。
 *   3) 中央重檐歇山拉高且两层檐口分开 —— 不再让下檐坡面直连第二层檐口，
 *      改按古建形制加一段竖直「重檐腰身」：第一层 546 / 第二层 572（差 26），
 *      正脊 564→590，屋顶总高 18→44。二次校准把牌坊 GZ 985→965 后退 20
 *      腾出上方空间（y=594 的 NDC 由 1.039 降到 0.978，鸱吻不裁顶），并把
 *      下檐出挑 D1 34→26 —— 第一层檐口不再被透视抬到与第二层挤在一起
 *      （这是 §38「坡面与视线共线」的同源问题）。坡面仍约 23°，不退化成钢架带。
 *   4) 删除平台前沿一排 9 个墨色小人影（用户觉得突兀，问「是什么」）。
 *
 * §40 按用户三点反馈再校准：
 *   1) 「二层顶太窄，扩出去」—— 第二层檐口 W3 88→112、正脊 a3 46→76、
 *      腰身 W2 94→112，上层扁梯形向两侧展开，仍保留 21 高屋身分层。
 *   2) 「两侧不要镂空，金色方框补上去」—— 素匾由浅纸底改深墨实心底
 *      （略掺暗金），叠加「回」字加粗金方框；无文字的约定不变。
 *   3) 「镜头前雾蒙蒙的浅色板块，请去除」—— 删掉 5 片半透明纸白云气
 *      横片（CLOUD_VERT/FRAG 一并移除）；并在 atmosphere.js 给霞光
 *      时刻的天空底色掺入霞色，消除左半屏那块纯纸白「浅色板块」。
 *      #veil 是入场转场层（open 时 main.js 已置 0），不是元凶，节点保留。
 *      腾空感改由台阶透视与留白承担。
 */

/* ---------------- 极简几何构建器（合批，减少 draw call） ---------------- */
class B {
  constructor() { this.P = []; this.N = []; }
  tri(a, b, c) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    for (const p of [a, b, c]) { this.P.push(p[0], p[1], p[2]); this.N.push(nx, ny, nz); }
  }
  quad(a, b, c, d) { this.tri(a, b, c); this.tri(a, c, d); }
  /* 轴对齐长方体：cx/cy/cz 为中心，sx/sy/sz 为半尺寸 */
  box(cx, cy, cz, sx, sy, sz) {
    const x0 = cx - sx, x1 = cx + sx, y0 = cy - sy, y1 = cy + sy, z0 = cz - sz, z1 = cz + sz;
    this.quad([x0,y1,z1],[x1,y1,z1],[x1,y0,z1],[x0,y0,z1]);       // +z 正（朝相机）
    this.quad([x1,y1,z0],[x0,y1,z0],[x0,y0,z0],[x1,y0,z0]);       // -z 背
    this.quad([x0,y1,z0],[x0,y1,z1],[x0,y0,z1],[x0,y0,z0]);       // -x
    this.quad([x1,y1,z1],[x1,y1,z0],[x1,y0,z0],[x1,y0,z1]);       // +x
    this.quad([x0,y1,z0],[x1,y1,z0],[x1,y1,z1],[x0,y1,z1]);       // +y 顶
    this.quad([x0,y0,z1],[x1,y0,z1],[x1,y0,z0],[x0,y0,z0]);       // -y 底
  }
  geo() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.P, 3));
    g.setAttribute('normal',   new THREE.Float32BufferAttribute(this.N, 3));
    g.computeBoundingSphere();
    return g;
  }
}

function rngFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ---------------- §38 屋顶几何 helper ---------------- */
/* 任意方向的细方条：正脊 / 垂脊 / 戗脊 / 水平檐口 / 博风板共用。
   B 类只有轴对齐 box，屋顶斜脊必须能沿任意 p0→p1 生成。 */
function beam(Bld, a, b, r) {
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2];
  const L = Math.hypot(dx, dy, dz) || 1;
  const d = [dx / L, dy / L, dz / L];
  const ref = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0];
  let u = [d[1]*ref[2] - d[2]*ref[1], d[2]*ref[0] - d[0]*ref[2], d[0]*ref[1] - d[1]*ref[0]];
  const lu = Math.hypot(u[0], u[1], u[2]) || 1;
  u = u.map(v => v / lu);
  const v = [d[1]*u[2] - d[2]*u[1], d[2]*u[0] - d[0]*u[2], d[0]*u[1] - d[1]*u[0]];
  const C = (p, su, sv) => [
    p[0] + r * (su*u[0] + sv*v[0]),
    p[1] + r * (su*u[1] + sv*v[1]),
    p[2] + r * (su*u[2] + sv*v[2]),
  ];
  const A  = [C(a,-1,-1), C(a,1,-1), C(a,1,1), C(a,-1,1)];
  const Bp = [C(b,-1,-1), C(b,1,-1), C(b,1,1), C(b,-1,1)];
  Bld.quad(A[3], A[2], A[1], A[0]);
  Bld.quad(Bp[0], Bp[1], Bp[2], Bp[3]);
  for (let i = 0; i < 4; i++) {
    const j = (i + 1) % 4;
    Bld.quad(A[i], Bp[i], Bp[j], A[j]);
  }
}

/* 庑殿顶（四阿顶）：四坡直屋面 + 正脊 + 四垂脊 + 四边水平檐口。
   W/D 为檐口半宽/半深，yE 檐口标高，yR 正脊标高，a 正脊半长。
   全部直线，没有任何起翘或下凹弧线。 */
function hipRoof(RB, RG, cx, zc, W, D, yE, yR, a) {
  const p = (x, y, z) => [cx + x, y, zc + z];
  RB.quad(p(-W,yE, D), p( W,yE, D), p( a,yR,0), p(-a,yR,0));   // 前坡（梯形）
  RB.quad(p( W,yE,-D), p(-W,yE,-D), p(-a,yR,0), p( a,yR,0));   // 后坡
  RB.tri (p(-W,yE, D), p(-W,yE,-D), p(-a,yR,0));                // 左山坡（三角）
  RB.tri (p( W,yE,-D), p( W,yE, D), p( a,yR,0));                // 右山坡
  beam(RG, p(-a,yR,0), p(a,yR,0), 2.4);                         // 正脊
  for (const sx of [-1, 1]) for (const sz of [-1, 1])
    beam(RG, p(sx*a,yR,0), p(sx*W,yE,sz*D), 1.9);               // 四垂脊
  for (const e of [[-W,D,W,D], [-W,-D,W,-D], [-W,-D,-W,D], [W,-D,W,D]])
    beam(RG, p(e[0],yE,e[1]), p(e[2],yE,e[3]), 2.0);            // 四边檐口（水平直线）
}

/* §39 重檐歇山顶（分层重做）：
   用户反馈「中间的屋檐比较矮，请拉高，第二层屋檐和第一层屋檐没有分开」。
   §38 把下檐坡面直接从 yE 连到 yM，yM-yE 只有 10，两道檐口几乎贴成一条；
   若单纯把 yM 抬高，下檐坡度又会逼近相机仰视角（约 40°），坡面与视线
   共线退化成一条「钢架带」—— 这是 §38 四轮校准找到的根因。
   正解是古建重檐的真实形制：下檐（平缓四坡）→ 一段竖直屋身（平坐层）
   → 第二层檐口 → 上檐悬山 → 正脊。两道檐口靠「屋身高度」分开，
   而不是靠坡面高差：既把屋顶整体拉高、两层明确分层，又保住下檐坡面可见。 */
function xieshanRoof(RB, RG, cx, zc, L) {
  const { W1, D1, yE, W2, D2, yS, W3, D3, yM, yT, a3 } = L;
  const p = (x, y, z) => [cx + x, y, zc + z];

  // ① 第一层檐（下檐）：外檐口 → 内收顶，四坡平缓（坡度约 22°）
  RB.quad(p(-W1,yE, D1), p( W1,yE, D1), p( W2,yS, D2), p(-W2,yS, D2));
  RB.quad(p( W1,yE,-D1), p(-W1,yE,-D1), p(-W2,yS,-D2), p( W2,yS,-D2));
  RB.quad(p(-W1,yE,-D1), p(-W1,yE, D1), p(-W2,yS, D2), p(-W2,yS,-D2));
  RB.quad(p( W1,yE, D1), p( W1,yE,-D1), p( W2,yS,-D2), p( W2,yS, D2));
  // 第一道檐口（水平直线）
  for (const e of [[-W1,D1,W1,D1], [-W1,-D1,W1,-D1], [-W1,-D1,-W1,D1], [W1,-D1,W1,D1]])
    beam(RG, p(e[0],yE,e[1]), p(e[2],yE,e[3]), 2.2);

  // ② 重檐腰身：从内收顶竖直升到第二层檐口，一圈竖直壁（+z 面正对相机、
  //    一定可见），把两道檐口在屏幕上明确撑开，读作「两层楼」而不是一层扁顶。
  const wall = [
    [[-W2,yS, D2], [ W2,yS, D2], [ W3,yM, D3], [-W3,yM, D3]],
    [[ W2,yS,-D2], [-W2,yS,-D2], [-W3,yM,-D3], [ W3,yM,-D3]],
    [[-W2,yS,-D2], [-W2,yS, D2], [-W3,yM, D3], [-W3,yM,-D3]],
    [[ W2,yS, D2], [ W2,yS,-D2], [ W3,yM,-D3], [ W3,yM, D3]],
  ];
  for (const q of wall) RB.quad(p(...q[0]), p(...q[1]), p(...q[2]), p(...q[3]));
  // 腰身前脸几根细竖棂，读成平坐栏楯，不是一块空白板
  for (let k = -2; k <= 2; k++) {
    const x = k * W3 * 0.33;
    beam(RG, p(x, yS + 1.0, D2 + 0.7), p(x, yM - 1.0, D3 + 0.7), 1.2);
  }
  // 第二道檐口（内收平台一圈），与第一道拉开高度 = 重檐
  for (const e of [[-W3,D3,W3,D3], [-W3,-D3,W3,-D3], [-W3,-D3,-W3,D3], [W3,-D3,W3,D3]])
    beam(RG, p(e[0],yM,e[1]), p(e[2],yM,e[3]), 2.5);

  // ③ 上檐悬山两坡（含两端撒头）+ 两端三角山花
  RB.quad(p(-a3,yT,0), p( a3,yT,0), p( W3,yM, D3), p(-W3,yM, D3));
  RB.quad(p( a3,yT,0), p(-a3,yT,0), p(-W3,yM,-D3), p( W3,yM,-D3));
  for (const sx of [-1, 1])
    RB.tri(p(sx*a3,yT,0), p(sx*a3,yM,D3), p(sx*a3,yM,-D3));
  // 正脊 + 两端鸱吻
  beam(RG, p(-a3,yT,0), p(a3,yT,0), 2.6);
  for (const sx of [-1, 1]) RG.box(cx + sx*a3, yT + 2.0, zc, 4.2, 2.6, 3.0);
  // 贯通大垂脊：只画朝相机的前坡两条，避免后坡斜线与前坡叠成 X 形钢架
  for (const sx of [-1, 1])
    beam(RG, p(sx*a3,yT,0), p(sx*W1,yE,D1), 2.1);
}

/* ---------------- 石构件：焦墨枯笔，亮纸用墨 ---------------- */
const STONE_VERT = /* glsl */`
varying vec3 vWorld;
varying vec3 vNormalW;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormalW = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const STONE_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper, uInkDeep, uInkMid, uSunColor;
uniform vec3  uLightDir;
uniform float uGlow, uNight, uTime, uTone;
varying vec3 vWorld;
varying vec3 vNormalW;
void main(){
  vec3 N = normalize(vNormalW) * (gl_FrontFacing ? 1.0 : -1.0);
  float ndl = dot(N, normalize(uLightDir));
  /* §37 二次校准：首版以 uInkDeep 为主色，台阶 44 级 + 平台 + 牌坊在
     近景铺开成一大片漆黑焦墨，把留白全糊死。改回「亮纸用墨」：
     汉白玉般的纸色石材，只靠淡墨皴擦画出体积，轮廓交给 InkPost 描边。 */
  vec3 col = mix(uPaper, uInkMid, 0.10 + 0.20 * (1.0 - smoothstep(-0.6, 0.9, ndl)));
  col *= 0.90 + 0.10 * smoothstep(-0.5, 0.95, ndl);
  // 淡墨皴擦：沿石面缓慢起伏，幅度很小，只是「石有纹理」不是「石是黑的」。
  float stroke = fbm3(vec3(vWorld.x * 0.020, vWorld.y * 0.012, vWorld.z * 0.020), 3);
  col = mix(col, uInkMid, (0.5 + 0.5 * stroke) * 0.07);
  // 踏步前沿一道淡墨分缝（只对台阶/柱枋生效，屋面不叠这条）
  float seam = smoothstep(0.945, 0.995, sin(vWorld.z * 1.0472));
  float seamK = 1.0 - step(0.5, uTone);
  col = mix(col, uInkMid, seam * (1.0 - smoothstep(-0.2, 0.6, ndl)) * 0.12 * seamK);
  /* §38 屋顶三档色调：0 柱枋纸白 / 1 瓦面淡墨+瓦垄 / 2 脊条中墨勾轮廓。
     屋面只是「深一档的纸」，绝不回到焦墨；瓦垄用世界坐标细纵线，
     只在朝上的坡面生效，避免把台阶与柱子也画出瓦纹。 */
  if (uTone > 1.5) {
    /* §38 二次校准：首版 0.36 的中墨脊 + 0.24 的瓦面，叠上 InkPost 描边
       后从下方仰视糊成一条漆黑「黑帽子」。屋顶只比柱身深一点点就够，
       轮廓交给细脊线与描边，绝不再落到焦墨。 */
    col = mix(col, uInkDeep, 0.13);
  } else if (uTone > 0.5) {
    /* §38 三次校准：屋面再退到近乎纸白，只留极淡瓦垄。仰视时屋面是一大片
       背面，若填成灰面 + 内部交叉脊线就会读成「钢架雨棚」；让墨线主导、
       面融进纸里，才是水墨写意的歇山/庑殿。 */
    col = mix(col, uInkMid, 0.06);
    float tile = smoothstep(0.86, 0.98, sin(vWorld.x * 0.75 + vWorld.z * 0.22));
    col = mix(col, uInkMid, tile * 0.06 * smoothstep(0.05, 0.60, abs(N.y)));
  }
  col = mix(col, uSunColor, smoothstep(0.15, 0.95, ndl) * uGlow * 0.10);
  col = mix(col, vec3(col.r * 0.88, col.g * 0.95, min(1.0, col.b * 1.08)), uNight * 0.30);
  // 距离雾：远端台阶向纸色淡出，强化纵深
  float d = length(vWorld - cameraPosition);
  float fog = 1.0 - exp(-pow(d * 0.00042, 1.5));
  col = mix(col, uPaper, clamp(fog, 0.0, 0.50));
  gl_FragColor = vec4(col, 1.0);
}`;

function makeStoneMat(paper, inkDeep, inkMid, tone = 0) {
  return new THREE.ShaderMaterial({
    vertexShader: STONE_VERT,
    fragmentShader: STONE_FRAG,
    uniforms: {
      uPaper:    { value: paper.clone() },
      uInkDeep:  { value: inkDeep.clone() },
      uInkMid:   { value: inkMid.clone() },
      uLightDir: { value: new THREE.Vector3(0.72, 0.56, 0.42).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlow:     { value: 0 },
      uNight:    { value: 0 },
      uTime:     { value: 0 },
      uTone:     { value: tone },
    },
    side: THREE.DoubleSide,
  });
}

/* ---------------- 匾额：绢底 + 云纹金边 + 金色真言符 + 呼吸明灭 ---------------- */
const PLAQUE_VERT = /* glsl */`
varying vec2 vUv;
void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`;

const PLAQUE_FRAG = /* glsl */`
${NOISE_GLSL}
uniform sampler2D uRune;
uniform vec3  uPaper, uInkDeep, uGold, uRuneColor;
uniform float uTime, uNight, uGlow, uHasRune, uPlain;
varying vec2 vUv;

void main(){
  vec2 q = abs(vUv - 0.5) * 2.0;
  float e = max(q.x, q.y);

  // 匾底：深墨绢色，带一点纸纹
  float grain = snoise(vec3(vUv * 46.0, 3.1)) * 0.5 + 0.5;
  vec3 base = mix(uInkDeep, uPaper, 0.08 + grain * 0.05);
  /* §40：用户「牌匾两侧不要镂空，金色方框补上去」—— §38 的浅纸素匾
     与宣纸底几乎同色，远看就是两个挖空的窗洞。改回深墨实心底（略掺暗金，
     既不黑洞也不镂空），下面再叠一圈加粗的金色方框，三联匾额形制统一。 */
  base = mix(base, mix(uInkDeep, uGold * 0.52, 0.42), uPlain * 0.92);

  // 两道云纹金边（外细内粗），四角加一枚小云勾
  float b1 = smoothstep(0.855, 0.875, e) * (1.0 - smoothstep(0.895, 0.915, e));
  float b2 = smoothstep(0.955, 0.968, e) * (1.0 - smoothstep(0.980, 0.995, e));
  float corner = (1.0 - smoothstep(0.06, 0.13, length(vec2(q.x - 0.80, q.y - 0.80))))
               * step(0.72, q.x) * step(0.72, q.y);
  float frame = clamp(max(b1, b2) + corner * 0.55, 0.0, 1.0);
  /* §40 素匾金色方框：内圈细金线 + 外圈宽金带，组成「回」字方框，
     只在 uPlain=1 生效 —— 把原先那块空窗补成一块有实心金框的匾。 */
  float pin1 = smoothstep(0.690, 0.720, e) * (1.0 - smoothstep(0.745, 0.775, e));
  float pin2 = smoothstep(0.800, 0.835, e) * (1.0 - smoothstep(0.915, 0.950, e));
  frame = clamp(max(frame, max(pin1, pin2) * uPlain), 0.0, 1.0);

  // 符箓：贴图只存笔画 alpha 与亮度；每个符相位错开，像各自在明灭
  vec4  t = texture2D(uRune, vUv);
  float glyph = clamp(max(t.r, max(t.g, t.b)) * t.a, 0.0, 1.0) * uHasRune;
  float phase  = vUv.x * 11.0;
  float breath = 0.62 + 0.38 * sin(uTime * 1.35 + phase);
  float flick  = 0.88 + 0.12 * sin(uTime * 6.7 + phase * 2.3);
  float lum    = breath * flick;

  /* §39：符字改回金色（用户「牌匾上的字还是金色，不要红色」）——
     用比沉金边框更亮的暖金 uRuneColor，深墨绢底上可读又不与金边糊在一起；
     uHasRune=0 的左右小匾只剩绢底与金边 —— 「两侧不要文字」。
     §37 的呼吸明灭与符箓骨架全部保留，只换颜色。 */
  vec3 gold = uGold * (0.72 + 0.66 * uNight + 0.16 * uGlow);
  vec3 rune = uRuneColor * (0.95 + 0.45 * uNight + 0.12 * uGlow);
  vec3 col = base;
  col = mix(col, rune * (0.60 + 0.60 * lum), glyph * (0.66 + 0.34 * lum));
  col = mix(col, gold * (0.92 + 0.16 * uPlain), frame * (0.72 + 0.28 * lum));

  // 符文周围一层极淡的金晕，读成「闪烁一点光芒」而不是贴纸
  float halo = glyph * (1.0 - glyph) * 0.12 * lum;
  col += rune * halo;

  gl_FragColor = vec4(col, 1.0);
}`;

/* §38 道家真言云篆：参考「临兵斗者皆阵列前行」九字真言符箓
   （细线 / 目形符头带中横 / 贯穿中竖带符胆圆点 / 左右对称云勾弧臂 /
     下部叉或椭圆环 / 两侧外撇长脚）。取 6 枚独立符字横排。
   刻意不写可辨认真字，只要「符」的骨架与笔意；笔画按上/中/下
   三带分区，互不重叠，避免 Kuwahara 水墨后处理把细线压成一团色斑。
   §39：贴图仍只存笔画亮度/alpha，颜色交给 PLAQUE_FRAG 的 uRuneColor，
   本轮只把 uniform 从朱砂红换成亮金，符箓形状一个笔画都不动。 */
function makeRuneTexture(seed, count) {
  const W = 1200, H = 204;
  const c = document.createElement('canvas');
  // plan b · HQ：物理画布 ×TEX_K，绘制仍按逻辑 W/H（scale 一次即可）
  c.width = Math.round(W * HQ.texK); c.height = Math.round(H * HQ.texK);
  const g = c.getContext('2d');
  if (HQ.texK !== 1) g.scale(HQ.texK, HQ.texK);
  const r = rngFrom(seed);
  g.clearRect(0, 0, W, H);
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.strokeStyle = '#FFFFFF'; g.fillStyle = '#FFFFFF';
  /* §38 二次校准：首版 shadowBlur=3 + 14px 线宽 + 每符十来笔，
     经 Kuwahara 后压成六个一模一样的实心「红印章」，读不出细线云篆。
     去掉外发光、收细线宽，并让符头/中竖/弧臂/下带/长脚各自随机，
     六个字才像「六个不同的符」而不是同一个模子。 */
  g.shadowBlur = 0;
  g.lineWidth = 12;

  const slot = W / Math.max(1, count);
  const S = Math.min(slot * 0.30, H * 0.30);   // count=6 → 60
  const cy = H * 0.5;
  for (let i = 0; i < count; i++) {
    const cx = (i + 0.5) * slot;
    const head = Math.floor(r() * 3);     // 符头三型：目形 / 双弧 / 三横
    const foot = Math.floor(r() * 3);     // 下带三型：叉 / 环 / 折横
    const arm  = r() < 0.35;              // 中带弧臂有无（§38 三次校准：再稀疏）
    const curl = r() < 0.5 ? 1 : -1;     // 云勾上卷 / 下卷
    const bow  = (r() - 0.5) * 0.22;     // 中竖蜿蜒幅度
    const legs = r() < 0.32;             // 外撇长脚有无（§38 三次校准：再稀疏）

    // ① 贯穿中竖（云篆略带蜿蜒）+ 2~3 枚符胆朱点
    g.beginPath();
    g.moveTo(cx, cy - S * 1.00);
    g.bezierCurveTo(cx + S * bow, cy - S * 0.38, cx - S * bow, cy + S * 0.38, cx, cy + S * 1.00);
    g.stroke();
    const dots = 2 + Math.floor(r() * 2);
    for (let k = 0; k < dots; k++) {
      const py = -0.52 + (1.05 / Math.max(1, dots - 1)) * k;
      g.beginPath(); g.arc(cx, cy + S * py, 4.8, 0, Math.PI * 2); g.fill();
    }

    // ② 上带：符头三型 + 左右各一枚云勾
    const ty = cy - S * 0.66;
    if (head === 0) {
      g.beginPath();
      g.moveTo(cx - S * 0.22, ty - S * 0.17);
      g.lineTo(cx + S * 0.22, ty - S * 0.17);
      g.lineTo(cx + S * 0.22, ty + S * 0.17);
      g.lineTo(cx - S * 0.22, ty + S * 0.17);
      g.closePath(); g.stroke();
      g.beginPath(); g.moveTo(cx - S * 0.22, ty); g.lineTo(cx + S * 0.22, ty); g.stroke();
    } else if (head === 1) {
      for (const s of [-1, 1]) {
        g.beginPath();
        g.arc(cx + s * S * 0.22, ty, S * 0.20, Math.PI * 0.55, Math.PI * 1.95);
        g.stroke();
      }
      g.beginPath(); g.moveTo(cx, ty - S * 0.22); g.lineTo(cx, ty + S * 0.20); g.stroke();
    } else {
      for (const k of [-1, 0, 1]) {
        const ww = S * (0.30 - Math.abs(k) * 0.06);
        g.beginPath();
        g.moveTo(cx - ww, ty + k * S * 0.14); g.lineTo(cx + ww, ty + k * S * 0.14);
        g.stroke();
      }
    }
    for (const s of [-1, 1]) {
      g.beginPath();
      g.moveTo(cx + s * S * 0.34, ty + S * 0.18);
      g.bezierCurveTo(
        cx + s * S * 0.38, ty - S * 0.30 * curl,
        cx + s * S * 0.78, ty - S * 0.26 * curl,
        cx + s * S * 0.74, ty + S * 0.08);
      g.stroke();
      g.beginPath(); g.arc(cx + s * S * 0.74, ty - S * 0.26 * curl, 4.4, 0, Math.PI * 2); g.fill();
    }

    // ③ 中带：可选一对对称弧臂（不跨过中竖，端点朱点）
    if (arm) {
      const my = cy + S * 0.02;
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(cx + s * S * 0.22, my - S * 0.14);
        g.bezierCurveTo(cx + s * S * 0.48, my - S * 0.30, cx + s * S * 0.70, my - S * 0.02, cx + s * S * 0.62, my + S * 0.26);
        g.stroke();
        g.beginPath(); g.arc(cx + s * S * 0.62, my + S * 0.26, 4.4, 0, Math.PI * 2); g.fill();
      }
    }

    // ④ 下带：叉 / 椭圆环 / 折横 三型
    const by = cy + S * 0.66;
    if (foot === 0) {
      g.beginPath();
      g.moveTo(cx - S * 0.44, by - S * 0.17); g.lineTo(cx + S * 0.44, by + S * 0.17);
      g.moveTo(cx + S * 0.44, by - S * 0.17); g.lineTo(cx - S * 0.44, by + S * 0.17);
      g.stroke();
    } else if (foot === 1) {
      g.beginPath(); g.ellipse(cx, by, S * 0.28, S * 0.19, 0, 0, Math.PI * 2); g.stroke();
    } else {
      g.beginPath();
      g.moveTo(cx - S * 0.44, by - S * 0.12);
      g.lineTo(cx + S * 0.34, by - S * 0.12);
      g.lineTo(cx + S * 0.34, by + S * 0.18);
      g.stroke();
    }
    // ⑤ 两侧外撇长脚（约半数符有）
    if (legs) {
      for (const s of [-1, 1]) {
        g.beginPath();
        g.moveTo(cx + s * S * 0.28, by - S * 0.02);
        g.bezierCurveTo(cx + s * S * 0.40, by + S * 0.28, cx + s * S * 0.66, by + S * 0.38, cx + s * S * 0.82, by + S * 0.62);
        g.stroke();
      }
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = HQ.aniso;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  return tex;
}

/* ---------------- 金芒光点：缓慢上浮、明灭 ---------------- */
const MOTE_VERT = /* glsl */`
attribute float aSeed;
uniform float uTime;
uniform float uSize;
varying float vTw;
void main(){
  float p = fract(aSeed + uTime * 0.05);
  vec3 pos = position + vec3(
    sin(uTime * 0.6 + aSeed * 41.0) * 6.0,
    p * 26.0 - 8.0,
    cos(uTime * 0.5 + aSeed * 27.0) * 4.0);
  vec4 mv = modelViewMatrix * vec4(pos, 1.0);
  gl_PointSize = uSize * (0.6 + 0.8 * fract(aSeed * 7.3)) * (320.0 / max(1.0, -mv.z));
  gl_Position = projectionMatrix * mv;
  vTw = (0.35 + 0.65 * sin(uTime * 2.1 + aSeed * 63.0))
      * (1.0 - smoothstep(0.55, 1.0, p));
}`;

const MOTE_FRAG = /* glsl */`
uniform vec3 uGold;
uniform float uNight;
varying float vTw;
void main(){
  vec2 q = gl_PointCoord - 0.5;
  float d = length(q);
  if (d > 0.5) discard;
  float g = exp(-d * d * 9.0);
  vec3 col = uGold * (0.85 + 0.55 * uNight);
  gl_FragColor = vec4(col, g * vTw * 0.72);
}`;

/* §40：删除「腾空云气」5 片半透明浅色 PlaneGeometry（CLOUD_VERT / CLOUD_FRAG
   一并移除）。用户反馈「镜头前雾蒙蒙的，浅色板块是什么？请去除」—— 这些
   横片颜色是 mix(uInkMid, uPaper, 0.55+) 的纸白、alpha 最高 0.42，且
   depthWrite:false，走近后在镜头前放大就是一块雾蒙蒙的浅色板。天梯的
   「腾空」已由 44 级台阶 + 双透视线 + 下方留白表达，不需要额外雾片。
   另：#veil 只是入场转场层，open 阶段 opacity=0，不构成 open 画面的
   浅色板块，故保留节点；天空那块纯白另在 atmosphere.js 的 SKY_FRAG 处理。 */

/* ================= 组装 ================= */
export function createStairGate(opts = {}) {
  const paper     = opts.paper     ?? new THREE.Color('#F8F6EF');
  const inkDeep   = opts.inkDeep   ?? new THREE.Color('#24241F');
  const inkMid    = opts.inkMid    ?? new THREE.Color('#5A584F');
  const gold      = new THREE.Color('#C9A24A');       // 沉金：匾额金边 / 光点
  const runeGold  = new THREE.Color('#E8C66B');       // §39 亮金：真言符（比沉金边框亮，深墨底上可读）

  const group = new THREE.Group();
  const mats  = [];
  const stoneMat = makeStoneMat(paper, inkDeep, inkMid, 0);  // 柱 / 枋 / 台阶 / 平台
  const roofMat  = makeStoneMat(paper, inkDeep, inkMid, 1);  // 瓦面：淡墨 + 瓦垄
  const ridgeMat = makeStoneMat(paper, inkDeep, inkMid, 2);  // 脊条：中墨勾轮廓
  mats.push(stoneMat, roofMat, ridgeMat);

  const S  = new B();    // 主体石构件
  const RB = new B();    // 屋面坡面
  const RG = new B();    // 脊线 / 檐口 / 博风

  /* ---- 1. 腾空石阶：44 级，下宽上窄，沿 -z 爬升 ---- */
  const N     = 44;
  const Z0 = 1300, Z1 = 1035;      // 近端 → 平台前沿
  const Y0 = 195,  Y1 = 400;       // 踏面标高
  const W0 = 88,   W1 = 72;        // 半宽（近宽远窄，强化收敛）
  const dz = (Z0 - Z1) / N, dy = (Y1 - Y0) / N;
  for (let i = 0; i < N; i++) {
    const t = i / (N - 1);
    const z = Z0 - i * dz;
    const y = Y0 + i * dy;
    const w = W0 + (W1 - W0) * t;
    // 每级：踏面 + 踢面（用一块有厚度的板表现），高 dy+1.2 让相邻级留出竖向立面
    S.box(0, y - 1.6, z - dz * 0.5, w, 1.7, dz * 0.52);
  }

  /* 两侧望柱 + 连续栏板：两条向远处收敛的透视线，是「纵深感」的主角 */
  const railX = t => W0 + (W1 - W0) * t + 3.2;
  for (let side of [-1, 1]) {
    // 栏板：一条沿坡度的斜向薄带，用逐段 quad 连成
    for (let i = 0; i < N - 1; i++) {
      const t0 = i / (N - 1), t1 = (i + 1) / (N - 1);
      const z0 = Z0 - i * dz,       z1 = Z0 - (i + 1) * dz;
      const y0 = Y0 + i * dy + 6.0, y1 = Y0 + (i + 1) * dy + 6.0;
      const x0 = side * railX(t0),  x1 = side * railX(t1);
      const th = 1.5;
      S.quad([x0,y0,z0],[x1,y1,z1],[x1,y1-3.4,z1],[x0,y0-3.4,z0]);
      S.quad([x0+side*th,y0,z0],[x1+side*th,y1,z1],[x1+side*th,y1-3.4,z1],[x0+side*th,y0-3.4,z0]);
    }
    // 望柱：每 4 级一根，柱头一枚小方斗
    for (let i = 0; i < N; i += 4) {
      const t = i / (N - 1);
      const z = Z0 - i * dz, y = Y0 + i * dy + 6.0;
      const x = side * railX(t);
      S.box(x, y - 1.6, z, 2.4, 9.0, 2.4);
      S.box(x, y + 8.4, z, 3.4, 1.6, 3.4);
    }
  }

  /* ---- 2. 平台：悬空石台 + 须弥座线脚 ----
     §38：PW 92→205、PD 30→52，中心移到 GZ=985。牌坊四柱 x=±178
     （含柱础 ±190）全部落在 ±205 台面内并留 15 边距；牌坊 z=976~994
     落在台面 933~1037 内。前沿 1037 与台阶末端 1035 恰好衔接，
     不会让加宽后的台面吞掉最后几级台阶。窄踏道登上宽月台，合古建制。 */
  const PZ = 985, PW = 205, PD = 52;   // 中心 z / 半宽 / 半深
  S.box(0, 393, PZ, PW, 7, PD);                       // 台面
  S.box(0, 384, PZ, PW - 6, 2.5, PD - 3);            // 上枋
  S.box(0, 380, PZ, PW - 11, 2.0, PD - 6);           // 束腰
  S.box(0, 376, PZ, PW - 5, 2.5, PD - 3);            // 下枋
  // 台沿一圈窄边（四条），读作「砌过的石台」
  S.box(0, 400.5, PZ - PD, PW, 1.2, 1.6);
  S.box(0, 400.5, PZ + PD, PW, 1.2, 1.6);
  S.box(-PW, 400.5, PZ, 1.6, 1.2, PD);
  S.box( PW, 400.5, PZ, 1.6, 1.2, PD);

  /* ---- 3. 三开间石牌坊：四柱 / 两道额枋 / 中央高门洞 ---- */
  /* §39 二次校准：牌坊整体后退 20（平台 PZ=985 不动，台面 933~1037
     仍完整承托四柱 z=953~977）。透视缩小约 5%，给「拉高屋顶」腾出
     上方空间而不裁顶；真实落点与调试机位都实测过 NDC 余量。 */
  const GZ = 965;
  const POSTS = [-178, -92, 92, 178];
  const FOOT = 400, CAP = 540;       // 柱脚 / 柱顶
  for (const x of POSTS) {
    S.box(x, (FOOT + CAP) * 0.5, GZ, 8, (CAP - FOOT) * 0.5, 9);   // 方柱
    S.box(x, FOOT + 4, GZ, 12, 5, 12);                              // 柱础
    S.box(x, FOOT + 10, GZ, 10, 2, 10);                             // 础上收线
    S.box(x, CAP - 4, GZ, 11, 4, 11);                               // 柱头
  }
  // 下额枋（只跨两个侧门洞），中央门洞保持通透
  for (const [a, b] of [[-178, -92], [92, 178]]) {
    S.box((a + b) * 0.5, 486, GZ, (b - a) * 0.5 + 8, 8, 8);
    S.box((a + b) * 0.5, 470, GZ, (b - a) * 0.5 + 6, 2.5, 7);    // 枋下细线
  }
  // 上额枋贯通：底 520（门洞上沿），神树冠从门洞透出，不被挡
  S.box(0, 530, GZ, 186, 10, 9);
  S.box(0, 542, GZ, 190, 2.5, 10);

  /* ---- 3b. §39 屋顶：两侧庑殿顶抬到顶部 + 中央重檐歇山分层拉高 ---- */
  /* 用户「牌面两侧的屋檐太低了放到顶部」：檐口从 496 抬到柱顶 CAP=540
     （屋檐真正坐在柱顶上），正脊 520→562，与中央下檐齐平；仍为四坡
     直坡，没有下凹起翘弧线，也不遮挡 y=478 的左右素匾。 */
  hipRoof(RB, RG, -135, GZ, 54, 26, 540, 562, 22);
  hipRoof(RB, RG,  135, GZ, 54, 26, 540, 562, 22);
  /* 用户「中间的屋檐比较矮，请拉高，第二层屋檐和第一层屋檐没有分开」：
     ① 下檐出挑 D1 34→26：第一层檐口 (y546,z991) 的 NDC≈0.86，不再被
        透视抬到与第二层 (y572,z979)≈0.95 挤在一起，两线相隔约 41px；
     ② 中间 21 高的竖直腰身带平坐竖棂，明确读成「两层楼」；
     ③ 正脊 564→590，屋顶总高 18→44，鸱吻顶 592 的 NDC≈0.97 不裁顶。
     下檐坡度约 23°，不与仰视视线共线，不会退化回 §38 的「钢架带」。 */
  /* §40：用户「牌匾中间，二层顶太窄，扩出去」—— 第二层檐口 W3 88→112
     （与下檐 W1=122 只差 10，几乎齐宽）、正脊 a3 46→76（+65%），腰身
     W2 同步 112、D3 14→16。红框里那层扁梯形向两侧展开，不再缩成一窄条；
     两道檐口仍靠 21 高的竖直屋身分层，正脊/鸱吻高度不变、不裁顶。 */
  xieshanRoof(RB, RG, 0, GZ, {
    W1: 122, D1: 26, yE: 546,     // 第一道檐口（下檐）
    W2: 112, D2: 14, yS: 551,     // 下檐内收顶（坡高 5，坡度约 23°）
    W3: 112, D3: 16, yM: 572,     // 第二道檐口 / 腰身顶（§40 扩宽）
               yT: 590, a3: 76,   // 上檐悬山与正脊（§40 正脊加长）
  });

  /* ---- 4. §39 删除平台前沿一排小人影 ----
     用户截图红框圈出「台阶上到平台上，有一排东西是什么？请去除」：
     那是 §37 加的 9 个墨色小人影（头 + 袍身 + 袍摆），本作尺度参照，
     但在平台前沿读成一排小石墩/小拱门，很突兀。这里整段移除，
     平台、台阶、望柱、匾额一律不动；「人很渺小」改由 44 级踏步
     每级 ≈4.7（人 1.7）、牌坊柱高 ≈140 与双透视线本身表达。 */

  const stone = new THREE.Mesh(S.geo(), stoneMat);
  stone.layers.enable(1);
  group.add(stone);
  const roof = new THREE.Mesh(RB.geo(), roofMat);
  roof.layers.enable(1);
  group.add(roof);
  const ridge = new THREE.Mesh(RG.geo(), ridgeMat);
  ridge.layers.enable(1);
  group.add(ridge);

  /* ---- 5. 三联匾额：中匾 6 枚金色真言符 / 左右小匾无字 ---- */
  const plaques = [
    { x:   0, y: 527, w: 190, h: 32, z: GZ + 11, seed: 3801, runes: 6, has: 1, plain: 0 }, // 中匾：6 金符（与上额枋齐宽，z≈1500 落点更醒目）
    { x:-135, y: 478, w:  74, h: 22, z: GZ + 14, seed: 3802, runes: 0, has: 0, plain: 1 }, // 左素匾：无字
    { x: 135, y: 478, w:  74, h: 22, z: GZ + 14, seed: 3803, runes: 0, has: 0, plain: 1 }, // 右素匾：无字
  ];
  for (const p of plaques) {
    const mat = new THREE.ShaderMaterial({
      vertexShader: PLAQUE_VERT,
      fragmentShader: PLAQUE_FRAG,
      uniforms: {
        uRune:      { value: makeRuneTexture(p.seed, p.runes) },
        uPaper:     { value: paper.clone() },
        uInkDeep:   { value: inkDeep.clone() },
        uGold:      { value: gold.clone() },
        uRuneColor: { value: runeGold.clone() },
        uHasRune:   { value: p.has },
        uPlain:     { value: p.plain },
        uTime:      { value: 0 },
        uNight:     { value: 0 },
        uGlow:      { value: 0 },
      },
      side: THREE.DoubleSide,
    });
    mats.push(mat);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(p.w, p.h), mat);
    m.position.set(p.x, p.y, p.z);       // 贴在额枋正面（朝 +z / 相机）
    group.add(m);
    // 匾额外框一圈薄石边，读成「嵌进额枋的匾」
    const fb = new B();
    fb.box(p.x, p.y, p.z - 1.5, p.w * 0.5 + 2.4, p.h * 0.5 + 2.4, 1.4);
    const frameMesh = new THREE.Mesh(fb.geo(), stoneMat);
    frameMesh.layers.enable(1);
    group.add(frameMesh);
  }

  /* ---- 6. 金芒光点：匾额前方与门洞周围，缓慢上浮明灭 ---- */
  {
    const n = Math.round(26 * HQ.densityK);
    const pos = new Float32Array(n * 3);
    const seed = new Float32Array(n);
    const r = rngFrom(3804);
    for (let i = 0; i < n; i++) {
      const nearPlaque = i < 18;
      const px = nearPlaque
        ? (r() - 0.5) * 320
        : (r() - 0.5) * 190;
      const py = nearPlaque ? 505 + r() * 38 : 430 + r() * 90;
      pos[i * 3]     = px;
      pos[i * 3 + 1] = py;
      pos[i * 3 + 2] = GZ + 14 + r() * 10;
      seed[i] = r();
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aSeed',    new THREE.BufferAttribute(seed, 1));
    const mat = new THREE.ShaderMaterial({
      vertexShader: MOTE_VERT,
      fragmentShader: MOTE_FRAG,
      uniforms: {
        uGold:  { value: gold.clone() },
        uNight: { value: 0 },
        uTime:  { value: 0 },
        uSize:  { value: 9 },
      },
      transparent: true, depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    mats.push(mat);
    group.add(new THREE.Points(g, mat));
  }

  /* ---- 7. §40 已删除腾空云气横片（见文件头说明） ---- */

  return { group, mats, gold, runeGold };
}
