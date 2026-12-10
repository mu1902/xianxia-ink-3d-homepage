import * as THREE from 'three';
import { NOISE_GLSL } from '../../p0/src/shaders.js';
import { HQ } from '../../p0/src/hq.js';

/*
 * 室内：一间书斋（独立 Scene，不是把外景拉近）
 *
 * 为什么要另起一套场景：
 *   外景是「看一座山」，室内是「走进山里的一间屋子」。前者靠远、靠雾、靠留白，
 *   后者靠近、靠物、靠灯。同一台相机推进去只会得到「糊在墙上的山」——
 *   这正是用户明确否掉的方案（"新场景，而不是放大"）。
 *
 * 三件载体（对应三个建筑，形态刻意拉开，避免三个页面长得一样）：
 *   碑拓（签到）  墨底白文、竖立、沉
 *   竹简（留言）  编绳成册、一片一条、密
 *   手卷（文章）  横轴展开、卷首题签、长
 *
 * 文字为什么用 CanvasTexture：
 *   纯 three.js 无字体资源，3D 里显示真中文只有这条路。楷体走系统字体，
 *   canvas 画完直接贴到几何上，改内容 = 重画一张，不需要重新建场景。
 *
 * 与水墨后期的关系：
 *   室内走同一个 InkPost，但把 uPaint 压到很低 —— Kuwahara 会把 2~3px 的
 *   笔画平均成墨团（前几轮反复踩过）。室内只保留纸纹/暗角/景深边，
 *   文字必须清晰可读。
 */

/* ================= 画布工具 ================= */

const SANS = '"KaiTi","STKaiti","Songti SC","SimSun",serif';
const font = (px, weight = '') => `${weight}${px}px ${SANS}`;

/* plan b · HQ：贴图物理分辨率 ×TEX_K，但绘制坐标仍按「逻辑尺寸」工作。
 * 做法是给 2D context 加一次 scale(TEX_K)，并把逻辑宽高挂在 canvas 上；
 * 所有 paint*() 读 cv._lw/_lh 而不是 cv.width。这样字号、渐变、排版
 * 一个字都不用改，笔画边缘却多了 TEX_K² 倍的像素（ULTRA 档 = 16×）。 */
function make2d(w, h) {
  const c = document.createElement('canvas');
  c.width = Math.round(w * HQ.texK);
  c.height = Math.round(h * HQ.texK);
  c._lw = w; c._lh = h;
  const ctx = c.getContext('2d');
  if (HQ.texK !== 1) ctx.scale(HQ.texK, HQ.texK);
  return { c, ctx };
}

/* 统一的高质量采样：各向异性 + 三线性 mipmap（原版只设了 anisotropy） */
function hqTex(tex) {
  tex.anisotropy = HQ.aniso;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  return tex;
}

/* 固定种子随机：碑拓的斑驳每帧重画都不同会「跳」，必须稳定 */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 竖排单列（逐字下排）。y 为顶部，返回实际占用高度 */
function vcol(ctx, text, x, top, size, gap = 1.16) {
  ctx.font = font(size);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  let y = top + size * 0.55;
  for (const ch of String(text)) {
    if (ch === '\n') { y += size * gap; continue; }
    ctx.fillText(ch, x, y);
    y += size * gap;
  }
  return y - top;
}

/** 竖排多列，从右往左。cols: string[] */
function vcols(ctx, cols, { right, top, size, gap = 1.16, colGap = 1.75 }) {
  let x = right, h = 0;
  for (const col of cols) {
    h = Math.max(h, vcol(ctx, col, x, top, size, gap));
    x -= size * colGap;
  }
  return h;
}

const PAPER_ON_INK = '#F1EDDD';   // 拓片白文
const INK_ON_PAPER = '#2A2A24';

/* ================= 碑拓（签到） ================= */

const STELE_W = 1024, STELE_H = 1792;

function paintStele(cv, stats) {
  const ctx = cv.getContext('2d');
  const W = cv._lw, H = cv._lh;
  const rnd = seeded(20261126);

  // 拓片底：不是纯黑，是有纸纤维感的焦墨。
  // 纯 #1C1C18 在室内光下会塌成一片死黑，斑驳与统计全被吃掉；
  // 提到 #2A2A24 才留得住拓包层次。
  ctx.fillStyle = '#2A2A24';
  ctx.fillRect(0, 0, W, H);

  /* §28 用户：「石碑的纹理是一个个小圆，不太好，请换一个方案」。
   * 旧版 260 个 ctx.arc 规则圆斑，远看就是一片「小圆点墙」——既不像石头也不像拓片。
   * 碑面质感是「线」不是「点」：长年风雨沿碑面竖向走水，留下细长深浅纹。
   * 换成四层：① 纵向风化凿痕（贝塞尔细线，深浅交错）② 少量断续横向层理
   *          ③ 大尺寸柔和渐变墨渍（拓包浓淡，无硬边小圆）
   *          ④ 边缘残损改不规则多边形，不再方方正正。 */
  /* §29 遗留 #3：§28 的 130 条竖贝塞尔线全宽均匀铺开，远看像竖条纹布。
   * 碑面风化不是「满版平行线」：是几条走水带 + 带间大片素面 + 斜向裂痕。
   * ① 7 条走水带，每带 8~12 条短竖痕（带位置/宽度随机，带间留素面）
   * ② 26 条斜向短裂痕，打破单一方向
   * ③ 12 团不规则多边形剥落（片状，不是圆点）
   * ④ 横层理与大尺寸柔和墨渍保留。 */
  ctx.lineCap = 'round';
  for (let band = 0; band < 7; band++) {
    const bx = rnd() * W, bw = 24 + rnd() * 70;
    const n = 8 + Math.floor(rnd() * 5);
    for (let i = 0; i < n; i++) {
      const x = bx + (rnd() - 0.5) * bw;
      const len = 90 + rnd() * (H * 0.52);
      const y0 = rnd() * H;
      const sway = 2 + rnd() * 11;
      ctx.strokeStyle = rnd() > 0.55
        ? `rgba(238,233,214,${0.020 + rnd() * 0.045})`
        : `rgba(0,0,0,${0.030 + rnd() * 0.065})`;
      ctx.lineWidth = 0.6 + rnd() * 2.2;
      ctx.beginPath();
      ctx.moveTo(x, y0);
      ctx.bezierCurveTo(x + sway, y0 + len * 0.33,
                        x - sway, y0 + len * 0.66,
                        x + (rnd() - 0.5) * 12, y0 + len);
      ctx.stroke();
    }
  }
  // 斜向短裂痕：角度 ±40°，长度 40~180，破坏「竖」的单一方向
  for (let i = 0; i < 26; i++) {
    const x = rnd() * W, y = rnd() * H;
    const a = (rnd() - 0.5) * 1.4, L = 40 + rnd() * 140;
    ctx.strokeStyle = rnd() > 0.5
      ? `rgba(238,233,214,${0.020 + rnd() * 0.040})`
      : `rgba(0,0,0,${0.030 + rnd() * 0.060})`;
    ctx.lineWidth = 0.5 + rnd() * 1.6;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + Math.sin(a) * L, y + Math.cos(a) * L);
    ctx.stroke();
  }
  for (let i = 0; i < 18; i++) {
    const y = rnd() * H, x0 = rnd() * W * 0.5, w = 140 + rnd() * W * 0.5;
    ctx.strokeStyle = `rgba(0,0,0,${0.018 + rnd() * 0.030})`;
    ctx.lineWidth = 0.5 + rnd();
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.quadraticCurveTo(x0 + w * 0.5, y + (rnd() - 0.5) * 14,
                         x0 + w, y + (rnd() - 0.5) * 8);
    ctx.stroke();
  }
  // 片状剥落：不规则多边形，边缘比圆点更像石面
  for (let i = 0; i < 12; i++) {
    const x = rnd() * W, y = rnd() * H, rr = 22 + rnd() * 68;
    ctx.beginPath();
    for (let k = 0; k < 7; k++) {
      const a = (k / 7) * Math.PI * 2;
      const rad = rr * (0.6 + rnd() * 0.7);
      const px = x + Math.cos(a) * rad, py = y + Math.sin(a) * rad * 0.7;
      if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = rnd() > 0.6
      ? `rgba(238,233,214,${0.030 + rnd() * 0.050})`
      : `rgba(0,0,0,${0.040 + rnd() * 0.060})`;
    ctx.fill();
  }
  // 大尺寸柔和墨渍：拓包浓淡，无硬边小圆
  for (let i = 0; i < 16; i++) {
    const x = rnd() * W, y = rnd() * H, r = 90 + rnd() * 230;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rnd() > 0.72
      ? `rgba(238,233,214,${0.05 + rnd() * 0.05})`
      : `rgba(0,0,0,${0.06 + rnd() * 0.07})`);
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  ctx.lineCap = 'butt';

  // 边缘残损：不规则多边形缺口（旧版是方矩形，太规整）
  ctx.fillStyle = 'rgba(244,240,229,0.88)';
  for (let i = 0; i < 18; i++) {
    const side = Math.floor(rnd() * 4);
    const t = rnd(), s = 20 + rnd() * 58;
    let bx, by;
    if (side === 0) { bx = t * W; by = 0; }
    else if (side === 1) { bx = t * W; by = H; }
    else if (side === 2) { bx = 0; by = t * H; }
    else { bx = W; by = t * H; }
    ctx.beginPath();
    ctx.moveTo(bx - s * 0.6, by - s * 0.2);
    for (let k = 0; k < 5; k++) {
      ctx.lineTo(bx + (rnd() - 0.5) * s * 1.8, by + (rnd() - 0.5) * s * 1.1);
    }
    ctx.closePath();
    ctx.fill();
  }

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = PAPER_ON_INK;

  // 碑额：篆书意味的横排大字（不写「径」，此处是功能额）
  ctx.font = font(104, 'bold ');
  ctx.fillText('入 山 题 名', W / 2, 132);

  // 额下双线
  ctx.strokeStyle = 'rgba(241,237,221,0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(W * 0.14, 214); ctx.lineTo(W * 0.86, 214); ctx.stroke();
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(W * 0.14, 226); ctx.lineTo(W * 0.86, 226); ctx.stroke();

  const list = (stats?.list || []).slice(0, 9);
  const total = stats?.total || 0;
  const people = stats?.people || 0;

  if (!list.length) {
    // 空碑：留一句邀请，不要写「暂无数据」
    ctx.fillStyle = 'rgba(241,237,221,0.42)';
    ctx.font = font(58);
    vcols(ctx, ['碑 上 尚 无 名', '可 题 第 一 笔'], { right: W * 0.62, top: 330, size: 58, gap: 1.5, colGap: 1.9 });
  } else {
    // 名册：从右往左，每条一列；名大、日期小
    let x = W * 0.845;
    for (const v of list) {
      const name = String(v.name || '无名').slice(0, 8);
      const d = new Date(v.at || Date.now());
      const ds = `${d.getFullYear()}.${String(d.getMonth() + 1).padStart(2, '0')}.${String(d.getDate()).padStart(2, '0')}`;
      ctx.fillStyle = PAPER_ON_INK;
      vcol(ctx, name, x, 296, 64, 1.0);
      ctx.fillStyle = 'rgba(241,237,221,0.72)';
      vcol(ctx, ds, x, 296 + 64 * name.length + 40, 30, 1.0);
      x -= 108;
      if (x < W * 0.13) break;
    }
  }

  // 底部统计
  ctx.fillStyle = 'rgba(241,237,221,0.86)';
  ctx.font = font(46);
  ctx.fillText(`${people} 人 曾 至 · 共 ${total} 次`, W / 2, H - 168);

  // 朱印：不是装饰，是「这块碑活着」的凭据
  const sx = W - 250, sy = H - 330, ss = 150;
  ctx.fillStyle = '#B0392E';
  ctx.fillRect(sx, sy, ss, ss);
  ctx.strokeStyle = 'rgba(241,237,221,0.55)';
  ctx.lineWidth = 4;
  ctx.strokeRect(sx + 12, sy + 12, ss - 24, ss - 24);
  ctx.fillStyle = PAPER_ON_INK;
  ctx.font = font(88, 'bold ');
  ctx.fillText('山', sx + ss / 2, sy + ss / 2 + 4);
}

/* ================= 竹简（留言） ================= */

const SLIP_W = 256, SLIP_H = 1024;
const SLIP_MAXC = 11;     // 一片简的可读上限：150 + 12×56×1.18 ≈ 944 < 1024

/** §29 遗留 #7：全文不再砍到 11 字。
 *  一条留言按 SLIP_MAXC 拆成若干「简片」，编绳成册依次排开、按 5 片一页翻。
 *  @param {{msg:object, part:number, parts:number, text:string}|null} chunk */
function paintSlip(cv, chunk) {
  const ctx = cv.getContext('2d');
  const W = cv._lw, H = cv._lh;

  // 竹黄：中间亮、两侧压深，才有「圆竹片」的转折
  const g = ctx.createLinearGradient(0, 0, W, 0);
  g.addColorStop(0.00, '#8A7044');
  g.addColorStop(0.16, '#B69A63');
  g.addColorStop(0.50, '#A88B57');
  g.addColorStop(0.84, '#B69A63');
  g.addColorStop(1.00, '#8A7044');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  // 竹节：三道横向深线 + 两侧题线
  ctx.strokeStyle = 'rgba(78,62,38,0.34)';
  ctx.lineWidth = 5;
  for (const y of [H * 0.20, H * 0.55, H * 0.86]) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(W * 0.3, y - 6, W * 0.7, y + 6, W, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(60,46,28,0.55)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(10, H); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(W - 10, 0); ctx.lineTo(W - 10, H); ctx.stroke();

  ctx.fillStyle = INK_ON_PAPER;

  if (!chunk) {
    // 空简：不能真留白（远看等于没做），留两字淡笔读作「待题」
    ctx.fillStyle = 'rgba(42,42,36,0.34)';
    ctx.font = font(52);
    ctx.textAlign = 'center';
    ctx.fillText('待', W / 2, H * 0.44);
    ctx.fillText('题', W / 2, H * 0.56);
    return;
  }

  const { msg, part, parts, text } = chunk;
  const d = new Date(msg.created_at || Date.now());
  const ds = `${d.getMonth() + 1}.${String(d.getDate()).padStart(2, '0')}`;
  ctx.fillStyle = 'rgba(42,42,36,0.70)';
  ctx.font = font(34);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  // 首片写「名 · 月日」；续片写「承 前 · 片号」，一册简读完就是全文
  ctx.fillText(part === 0 ? String(msg.name || '无名').slice(0, 6) : '承 前', W / 2, 64);
  ctx.fillText(part === 0 ? ds : `${part + 1} / ${parts}`, W / 2, 112);

  ctx.fillStyle = INK_ON_PAPER;
  vcol(ctx, text, W / 2, 150, 56, 1.18);
}

/* ================= 手卷（文章） ================= */

const SCROLL_W = 2048, SCROLL_H = 672;

function paintScroll(cv, article, index, total) {
  const ctx = cv.getContext('2d');
  const W = cv._lw, H = cv._lh;
  const rnd = seeded(77001 + index * 131);

  // 米纸底
  ctx.fillStyle = '#F1E7CD';
  ctx.fillRect(0, 0, W, H);

  // 纸纤维 + 极淡的霉点（旧卷的味道，不能多）
  for (let i = 0; i < 220; i++) {
    const x = rnd() * W, y = rnd() * H;
    ctx.fillStyle = `rgba(120,96,56,${0.015 + rnd() * 0.03})`;
    ctx.fillRect(x, y, 1 + rnd() * 26, 1 + rnd() * 2);
  }

  // 天头地脚：两道淡墨线，把卷面「框住」但不做死边框
  ctx.strokeStyle = 'rgba(70,60,42,0.35)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(70, 54); ctx.lineTo(W - 54, 54); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(70, H - 54); ctx.lineTo(W - 54, H - 54); ctx.stroke();

  // 卷首题签（右侧竖条）
  const tagW = 86;
  ctx.fillStyle = 'rgba(58,48,34,0.90)';
  ctx.fillRect(W - 148, 92, tagW, H - 184);
  ctx.fillStyle = PAPER_ON_INK;
  vcol(ctx, '山 居 文 稿', W - 148 + tagW / 2, 120, 34, 1.42);

  // 标题：最大一列，紧贴题签左侧
  ctx.fillStyle = '#1F1F1A';
  vcol(ctx, article.title, W - 300, 116, 72, 1.06);

  /* 正文：古籍一行 12 字 —— 不能「一段一列」。
   * 段落展开是按行文写的（一段 50~70 字），整段塞进一列会直接画出画布底，
   * 表现成「卷面空白」。先按 12 字断列，再从右往左排。 */
  ctx.fillStyle = '#2C2C25';
  const CH = 8;
  const cols = [];
  for (const p of article.body || []) {
    const s = String(p).replace(/\s+/g, '');
    for (let i = 0; i < s.length; i += CH) cols.push(s.slice(i, i + CH));
  }
  vcols(ctx, cols, { right: W - 430, top: 116, size: 46, gap: 1.24, colGap: 1.60 });

  // 落款：卷尾（最左），日期一列 + 朱印
  const sealX = 152, sealS = 92, sealY = H - 232;
  ctx.fillStyle = 'rgba(44,44,37,0.72)';
  vcol(ctx, article.date || '', sealX + sealS + 36, H - 300, 26, 1.20);

  ctx.fillStyle = '#B0392E';
  ctx.fillRect(sealX, sealY, sealS, sealS);
  ctx.fillStyle = PAPER_ON_INK;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font(54, 'bold ');
  ctx.fillText(article.seal || '文', sealX + sealS / 2, sealY + sealS / 2 + 2);

  // 卷次
  ctx.fillStyle = 'rgba(44,44,37,0.50)';
  ctx.font = font(24);
  ctx.textAlign = 'left';
  ctx.fillText(`${index + 1} / ${total}`, 96, H - 26);
}

/* 空卷匣：删完最后一卷时卷面不能停在上一张（那会让人以为没删掉），
 * 也不能留一块白布。画一张「空卷」——纸、天头地脚都在，只是没有字。 */
function paintEmptyScroll(cv) {
  const ctx = cv.getContext('2d');
  const W = cv._lw, H = cv._lh;
  const rnd = seeded(9091);

  ctx.fillStyle = '#F1E7CD';
  ctx.fillRect(0, 0, W, H);
  for (let i = 0; i < 180; i++) {
    ctx.fillStyle = `rgba(120,96,56,${0.012 + rnd() * 0.026})`;
    ctx.fillRect(rnd() * W, rnd() * H, 1 + rnd() * 26, 1 + rnd() * 2);
  }

  ctx.strokeStyle = 'rgba(70,60,42,0.30)';
  ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(70, 54); ctx.lineTo(W - 54, 54); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(70, H - 54); ctx.lineTo(W - 54, H - 54); ctx.stroke();

  ctx.fillStyle = 'rgba(60,58,50,0.58)';
  vcols(ctx, ['卷 匣 尚 空', '案 头 可 新 增 一 卷'],
    { right: W - 210, top: 150, size: 52, gap: 1.34, colGap: 1.72 });
}

/* ================= 材质 ================= */

const INK_VERT = /* glsl */`
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

/* 室内通用墨材质：tone 0=深墨木构，1=纸墙。
 * 与室外 SOLID_FRAG 同一套纸/墨思路，但雾更近、对比更柔 —— 屋里没有千米纵深。 */
const INK_FRAG = /* glsl */`
${NOISE_GLSL}
uniform vec3  uPaper;
uniform vec3  uInkDeep;
uniform vec3  uInkMid;
uniform vec3  uLightDir;
uniform vec3  uSunColor;
uniform float uGlow;
uniform float uTone;      // 0 木 / 1 纸
uniform float uGrain;     // 木纹 / 纸纹强度
uniform float uSeam;      // 1 = 画地砖缝
uniform float uFog;
varying vec3 vWorld;
varying vec3 vN;
varying vec2 vUv;

void main(){
  vec3 N = normalize(vN);
  float ndl = dot(N, normalize(uLightDir));
  vec3 col = mix(uInkDeep, uInkMid, uTone);
  /* 纸面材质（墙 / 地）必须有「环境亮度」，否则背光墙 = 焦墨，
     屋里像两面黑幕。木构仍吃 ndl，保持深墨与转折。
     基础项 0.38 是「墙不会比纸暗太多」的下限：后墙永远背光（法线 +z，
     光来自 -z），只靠 lit 的话它会塌到 0.28，与受光左墙的 0.48 形成
     一道生硬的黑白分界 —— 截图里像右半边贴了块黑纸。 */
  float lit = smoothstep(-0.30, 0.95, ndl);
  col = mix(col, uPaper, uTone * (0.38 + 0.42 * lit));

  // 纹理：木用竖长噪声（顺纹），纸用细颗粒
  float g = uTone < 0.5
    ? fbm3(vec3(vWorld.x * 3.2, vWorld.y * 0.55, vWorld.z * 3.2), 2)
    : fbm3(vWorld * 1.9, 3);
  col *= 1.0 + g * uGrain;

  // 地砖缝
  if (uSeam > 0.5) {
    float bx = abs(fract(vWorld.x / 1.15) - 0.5);
    float bz = abs(fract(vWorld.z / 1.15) - 0.5);
    float seam = smoothstep(0.465, 0.500, max(bx, bz));
    col = mix(col, uInkMid, seam * 0.42);
  }

  // 窗光落进来的暖调（只在受光面）
  col = mix(col, uSunColor, smoothstep(0.10, 0.95, ndl) * uGlow * 0.10);

  // 室内空气：近距离也要有一点纸雾，否则墙角会像贴纸
  float d = length(vWorld - cameraPosition);
  col = mix(col, uPaper, smoothstep(7.0, 24.0, d) * uFog);
  gl_FragColor = vec4(col, 1.0);
}`;

/* 载体材质：贴 CanvasTexture，明暗只做很轻一层，文字优先级最高 */
const MAP_VERT = /* glsl */`
varying vec2 vUv;
varying vec3 vN;
void main(){
  vUv = uv;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const MAP_FRAG = /* glsl */`
uniform sampler2D uMap;
uniform vec3  uPaper;
uniform vec3  uLightDir;
uniform float uLift;      // 环境亮度：夜里靠烛火，压暗一点
varying vec2 vUv;
varying vec3 vN;
void main(){
  vec3 tx = texture2D(uMap, vUv).rgb;
  float ndl = dot(normalize(vN), normalize(uLightDir));
  float sh = 0.94 + 0.06 * max(ndl, 0.0);
  vec3 col = tx * sh * uLift;
  col = mix(col, uPaper, 0.035);      // 极淡纸雾，避免「贴图糊在空气里」
  gl_FragColor = vec4(col, 1.0);
}`;

/* 窗光：不参与明暗计算的自发光片，天空什么色它就什么色 */
const LIGHT_FRAG = /* glsl */`
uniform vec3  uPaper;
uniform vec3  uSunColor;
uniform float uGlow;
uniform float uLift;
uniform float uNight;
varying vec2 vUv;
void main(){
  vec3 col = mix(uPaper, uSunColor, 0.18 + uGlow * 0.22);
  col *= uLift;
  // 窗纸的横向纤维：几条极淡的暗纹，避免整片死白
  float fib = sin(vUv.y * 220.0) * 0.008 + sin(vUv.x * 26.0) * 0.006;
  col *= 1.0 + fib;
  col = mix(col, col * 0.92, uNight * 0.55);
  gl_FragColor = vec4(col, 1.0);
}`;

function makeInkMat(paper, inkDeep, inkMid, opt = {}) {
  return new THREE.ShaderMaterial({
    vertexShader: INK_VERT,
    fragmentShader: INK_FRAG,
    uniforms: {
      uPaper:    { value: paper },
      uInkDeep:  { value: inkDeep },
      uInkMid:   { value: inkMid },
      uLightDir: { value: new THREE.Vector3(0.18, 0.62, -0.76).normalize() },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlow:     { value: 0.4 },
      uTone:     { value: opt.tone ?? 0.2 },
      uGrain:    { value: opt.grain ?? 0.10 },
      uSeam:     { value: opt.seam ? 1 : 0 },
      uFog:      { value: opt.fog ?? 0.22 },
    },
    side: THREE.DoubleSide,
  });
}

function makeMapMat(tex, paper) {
  return new THREE.ShaderMaterial({
    vertexShader: MAP_VERT,
    fragmentShader: MAP_FRAG,
    uniforms: {
      uMap:      { value: tex },
      uPaper:    { value: paper },
      uLightDir: { value: new THREE.Vector3(0.18, 0.62, -0.76).normalize() },
      uLift:     { value: 1.0 },
    },
    side: THREE.DoubleSide,
  });
}

/* ================= 主构建 ================= */

const UP = new THREE.Vector3(0, 1, 0);

/** 三个展位：相机位置 / 注视点（米） */
const VIEWS = {
  // 碑拓：4.35m 平视。碑面 1.48m 宽在 1600px 屏上约 360px，
  // 46px 的统计字落到 ~16px 才读得出；再退就只剩一片黑底。
  sign:     { pos: new THREE.Vector3(-2.30, 1.72, 0.95), tgt: new THREE.Vector3(-5.30, 1.72, -2.20) },
  // 竹简：拉近到 ~3.7m，一片简占屏幕 ~110px，字才立得住
  board:    { pos: new THREE.Vector3(2.55, 1.56, 0.28), tgt: new THREE.Vector3(5.30, 1.44, -2.24) },
  // 手卷是平铺的，必须俯视读；斜倚会让卷面在屏幕上被压扁成一条
  articles: { pos: new THREE.Vector3(0.00, 2.60, -1.02), tgt: new THREE.Vector3(0.00, 0.88, -2.68) },
  door:     { pos: new THREE.Vector3(0.00, 1.68, 4.30), tgt: new THREE.Vector3(0.00, 1.55, -3.60) },
};

export function createInterior(opts = {}) {
  const paper   = opts.paper   ?? new THREE.Color('#F8F6EF');
  const inkDeep = opts.inkDeep ?? new THREE.Color('#24241F');
  const inkMid  = opts.inkMid  ?? new THREE.Color('#5A584F');

  const scene = new THREE.Scene();
  // §26：三套房间各自换背景色，必须 clone —— paper 是外景共用对象，改了会污染群山纸色
  scene.background = paper.clone();

  const camera = new THREE.PerspectiveCamera(46, 16 / 9, 0.05, 70);
  camera.position.copy(VIEWS.door.pos);

  const group = new THREE.Group();
  scene.add(group);

  const mats = [];
  const disposables = [];

  /* §26：把陈设按「书斋专属 / 三载体」分桶，enter(kind) 时整组显隐，
   * 于是洞府、水榭、书斋是三间真正不同的屋子，不是同一间屋换机位。 */
  const studyOnly = [], steleParts = [], slipParts = [], scrollParts = [];
  let bucket = null;

  const add = (mesh, x = 0, y = 0, z = 0) => {
    mesh.position.set(x, y, z);
    group.add(mesh);
    if (bucket) bucket.push(mesh);
    return mesh;
  };

  const box = (w, h, d, mat, x, y, z) => add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat), x, y, z);

  /* ---------- 材质 ---------- */
  // 木构别再压成纯黑：0.16 的 tone 在室内近景里就是「黑色方框」，
  // 架子、梁柱一黑，整间屋子像线框模型。抬到 0.22 / 0.40 才有木色。
  const matWood   = makeInkMat(paper, inkDeep, inkMid, { tone: 0.22, grain: 0.12, fog: 0.20 });
  const matWood2  = makeInkMat(paper, inkDeep, inkMid, { tone: 0.40, grain: 0.10, fog: 0.20 });
  const matWall   = makeInkMat(paper, inkDeep, inkMid, { tone: 0.92, grain: 0.045, fog: 0.26 });
  // 地板不能比案面还亮：80 的 tone 在俯视机位里会变成一块「白地」，桌子反成暗影
  const matFloor  = makeInkMat(paper, inkDeep, inkMid, { tone: 0.66, grain: 0.055, seam: true, fog: 0.24 });
  const matCeil   = makeInkMat(paper, inkDeep, inkMid, { tone: 0.05, grain: 0.06, fog: 0.10 });
  const matStone  = makeInkMat(paper, inkDeep, inkMid, { tone: 0.18, grain: 0.16, fog: 0.18 });
  /* §26：三套房间各换墙 / 地 / 顶材质 —— 不再是「同一间屋转身」。
     洞府压成暗岩、亭子提亮成临水纸壁，书斋保持原木构暖墨。 */
  const matWallCave  = makeInkMat(paper, inkDeep, inkMid, { tone: 0.14, grain: 0.34, fog: 0.16 });
  const matWallPav   = makeInkMat(paper, inkDeep, inkMid, { tone: 0.96, grain: 0.02, fog: 0.30 });
  const matFloorCave = makeInkMat(paper, inkDeep, inkMid, { tone: 0.30, grain: 0.20, seam: false, fog: 0.20 });
  const matFloorPav  = makeInkMat(paper, inkDeep, inkMid, { tone: 0.74, grain: 0.03, seam: true, fog: 0.28 });
  const matCeilCave  = makeInkMat(paper, inkDeep, inkMid, { tone: 0.03, grain: 0.14, fog: 0.08 });
  mats.push(matWood, matWood2, matWall, matFloor, matCeil, matStone,
            matWallCave, matWallPav, matFloorCave, matFloorPav, matCeilCave);

  const winMat = new THREE.ShaderMaterial({
    vertexShader: MAP_VERT,
    fragmentShader: LIGHT_FRAG,
    uniforms: {
      uPaper:    { value: paper },
      uSunColor: { value: new THREE.Color('#E9CE96') },
      uGlow:     { value: 0.5 },
      uLift:     { value: 1.0 },
      uNight:    { value: 0 },
    },
    side: THREE.DoubleSide,
  });
  mats.push(winMat);

  /* ---------- 房间 ---------- */
  // 地面 / 顶 / 四壁
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(12, 10), matFloor);
  floor.rotation.x = -Math.PI / 2;
  add(floor, 0, 0, 0);

  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(12, 10), matCeil);
  ceil.rotation.x = Math.PI / 2;
  add(ceil, 0, 4.80, 0);

  const back = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.8), matWall);
  add(back, 0, 2.4, -5);

  const front = new THREE.Mesh(new THREE.PlaneGeometry(12, 4.8), matWall);
  front.rotation.y = Math.PI;
  add(front, 0, 2.4, 5);

  const left = new THREE.Mesh(new THREE.PlaneGeometry(10, 4.8), matWall);
  left.rotation.y = Math.PI / 2;
  add(left, -6, 2.4, 0);

  const right = new THREE.Mesh(new THREE.PlaneGeometry(10, 4.8), matWall);
  right.rotation.y = -Math.PI / 2;
  add(right, 6, 2.4, 0);

  /* 后墙窗：不是真开洞，是「贴在墙上的一片天光 + 棂格」。
     外景在千米之外，真做洞口反而要在窗外再搭一层山，成本与收益不成比例。 */
  bucket = studyOnly;
  const WIN_X = 0, WIN_Y = 2.48, WIN_W = 4.4, WIN_H = 2.6;
  const winPane = new THREE.Mesh(new THREE.PlaneGeometry(WIN_W, WIN_H), winMat);
  add(winPane, WIN_X, WIN_Y, -4.965);

  // 窗框 + 棂格
  box(WIN_W + 0.34, 0.14, 0.10, matWood, WIN_X, WIN_Y + WIN_H / 2 + 0.07, -4.94);
  box(WIN_W + 0.34, 0.14, 0.10, matWood, WIN_X, WIN_Y - WIN_H / 2 - 0.07, -4.94);
  box(0.14, WIN_H + 0.28, 0.10, matWood, WIN_X - WIN_W / 2 - 0.07, WIN_Y, -4.94);
  box(0.14, WIN_H + 0.28, 0.10, matWood, WIN_X + WIN_W / 2 + 0.07, WIN_Y, -4.94);
  // 棂格：7×5 才像中式窗。5×3 的格子在近景里是「落地玻璃幕墙」
  for (let i = 1; i < 7; i++) {
    box(0.050, WIN_H, 0.050, matWood,
      WIN_X - WIN_W / 2 + (WIN_W / 7) * i, WIN_Y, -4.93);
  }
  for (let i = 1; i < 5; i++) {
    box(WIN_W, 0.050, 0.050, matWood,
      WIN_X, WIN_Y - WIN_H / 2 + (WIN_H / 5) * i, -4.93);
  }

  /* 柱与梁 */
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(0.26, 4.8, 0.26, matWood, sx * 5.62, 2.4, sz * 4.32);
      box(0.40, 0.18, 0.40, matStone, sx * 5.62, 0.09, sz * 4.32);  // 柱础
    }
    box(11.5, 0.24, 0.24, matWood, 0, 4.58, sx * 4.32);   // 前后横梁（sz 已出作用域）
    box(0.24, 0.24, 9.0, matWood, sx * 5.62, 4.58, 0);
  }

  /* ---------- 案几（三件载体的中心） ---------- */
  const DESK_Y = 0.80, DESK_Z = -2.70;
  box(4.40, 0.14, 1.60, matWood2, 0, DESK_Y, DESK_Z);
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      box(0.16, 0.78, 0.16, matWood2, sx * 1.96, 0.39, DESK_Z + sz * 0.62);
    }
    box(0.10, 0.12, 1.30, matWood2, sx * 1.96, 0.16, DESK_Z);   // 枨
  }

  /* ---------- 载体一：碑拓（签到） ---------- */
  bucket = steleParts;
  const steleCv = make2d(STELE_W, STELE_H);
  const steleTex = hqTex(new THREE.CanvasTexture(steleCv.c));
  const steleMat = makeMapMat(steleTex, paper);
  mats.push(steleMat);

  const SX = -5.36, SZ = -2.20;
  box(0.52, 0.26, 2.10, matStone, SX, 0.13, SZ);                 // 碑座
  box(0.18, 2.92, 1.72, matStone, SX, 1.72, SZ);                 // 碑身
  box(0.26, 0.30, 1.94, matStone, SX, 3.30, SZ);                 // 碑首
  const steleFace = new THREE.Mesh(new THREE.PlaneGeometry(1.48, 2.58), steleMat);
  steleFace.rotation.y = Math.PI / 2;                            // 法线 +x
  add(steleFace, SX + 0.095, 1.74, SZ);

  /* ---------- 载体二：竹简（留言） ----------
   * 5 片、每片 0.40m 宽。6 片 × 0.30m 的版本在 4m 外每片只占 ~78px 屏幕宽，
   * 38px 的字落上去只剩 6~7px —— 表现为「简上无字」。加宽 + 减片 + 拉近机位，
   * 才能让一片简读出十来个字；全文仍在案头笺里读。 */
  bucket = slipParts;
  const SLIP_N = 5;
  const slipMeshes = [];
  for (let i = 0; i < SLIP_N; i++) {
    const cv = make2d(SLIP_W, SLIP_H);
    const tex = hqTex(new THREE.CanvasTexture(cv.c));
    const mat = makeMapMat(tex, paper);
    mats.push(mat);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(0.40, 2.00), mat);
    m.rotation.y = -Math.PI / 2;                                  // 法线 -x
    add(m, 5.32, 1.32, -3.12 + i * 0.44);
    slipMeshes.push({ mesh: m, cv, tex, mat });
  }

  // 竹简架：两柱 + 上下梁 + 两道编绳（随简片加宽同步放大）
  box(0.10, 2.66, 0.10, matWood2, 5.46, 1.33, -3.44);
  box(0.10, 2.66, 0.10, matWood2, 5.46, 1.33, -1.04);
  box(0.10, 0.12, 2.50, matWood2, 5.46, 2.64, -2.24);
  box(0.10, 0.12, 2.50, matWood2, 5.46, 0.06, -2.24);
  for (const y of [2.06, 0.62]) {
    box(0.035, 0.035, 2.26, matWood2, 5.26, y, -2.24);
  }

  /* ---------- 载体三：手卷（文章） ---------- */
  bucket = scrollParts;
  const scrollCv = make2d(SCROLL_W, SCROLL_H);
  const scrollTex = hqTex(new THREE.CanvasTexture(scrollCv.c));
  /* §29 遗留 #8：手卷可横向拖动展卷。
   * 2048 宽画布当作「完整长卷」，默认只开 0.62 的视窗 —— 字被放大约 1.6 倍，
   * 反而比整卷压在 2.2m 平面上更好读；左右拖 offset.x 看卷首题签 / 卷尾落款。
   * 用纹理 repeat/offset 而不是移动 mesh：卷轴与案面不动，才像「展卷」不像「推纸」。 */
  const SCROLL_VIEW = 0.62;
  const SCROLL_HOME = (1 - SCROLL_VIEW) * 0.5;
  scrollTex.wrapS = THREE.RepeatWrapping;
  scrollTex.repeat.set(SCROLL_VIEW, 1);
  let scrollOff = SCROLL_HOME;
  scrollTex.offset.set(scrollOff, 0);
  const scrollRC = new THREE.Raycaster();
  const scrollNDC = new THREE.Vector2();
  function hitScroll(nx, ny) {
    scroll.updateWorldMatrix(true, false);
    scrollNDC.set(nx, ny);
    scrollRC.setFromCamera(scrollNDC, camera);
    return scrollRC.intersectObject(scroll, false).length > 0;
  }
  function setScrollOff(v) {
    scrollOff = Math.max(0, Math.min(1 - SCROLL_VIEW, v));
    scrollTex.offset.x = scrollOff;
    return scrollOff;
  }
  const scrollMat = makeMapMat(scrollTex, paper);
  mats.push(scrollMat);

  /* 手卷：平铺在案上、俯视阅读。
   * 之前斜倚（rotX=-0.40）时卷面被透视压扁到屏幕上约 130px，
   * 2048px 纹理里的字全挤成墨点 —— 文章页一个字都读不出，等于没做。
   * 手卷本来的看法是「案上展卷」，平铺才对：卷面能占满视野，字才立得住。 */
  const SCROLL_W_M = 2.20, SCROLL_H_M = 0.72;
  const scroll = new THREE.Mesh(new THREE.PlaneGeometry(SCROLL_W_M, SCROLL_H_M), scrollMat);
  scroll.rotation.x = -Math.PI / 2;                              // 水平，法线 +y
  add(scroll, 0, 0.885, DESK_Z + 0.02);

  // 卷轴：两端各一根，沿 z 向（手卷的收卷方向），带轴头
  for (const sx of [-1, 1]) {
    const rod = new THREE.Mesh(
      new THREE.CylinderGeometry(0.048, 0.048, SCROLL_H_M + 0.20, 12 * HQ.geomK), matWood2);
    rod.rotation.x = Math.PI / 2;                                 // 圆柱默认沿 y → 沿 z
    add(rod, sx * (SCROLL_W_M / 2 + 0.05), 0.895, DESK_Z + 0.02);
    for (const dz of [-1, 1]) {
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.060, 10 * HQ.geomK, 8 * HQ.geomK), matWood2);
      add(knob, sx * (SCROLL_W_M / 2 + 0.05), 0.895, DESK_Z + 0.02 + dz * (SCROLL_H_M / 2 + 0.10));
    }
  }

  /* ---------- 点景：香炉 / 烛台 / 屏风 ---------- */
  bucket = studyOnly;
  // 香炉：放在案面后部。原来在 z=-2.16（离俯视机位只有 1.1m），
  // 会在手卷页右下角放大成一团黑块，把卷尾压掉。
  add(new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.10, 0.18, 14 * HQ.geomK), matStone), 1.46, 0.96, -3.02);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.10, 6 * HQ.geomK), matStone);
    add(leg, 1.46 + Math.cos(a) * 0.085, 0.85, -3.02 + Math.sin(a) * 0.085);
  }
  // 一线香烟（细长半透明面片，正对相机方向由 update 处理）
  const smokeCv = make2d(64, 512);
  {
    const ctx = smokeCv.ctx;
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, 'rgba(240,238,228,0)');
    g.addColorStop(0.4, 'rgba(120,118,110,0.20)');
    g.addColorStop(1, 'rgba(240,238,228,0)');
    ctx.fillStyle = g;
    ctx.fillRect(18, 0, 28, 512);
  }
  const smokeTex = hqTex(new THREE.CanvasTexture(smokeCv.c));
  const smokeMat = new THREE.MeshBasicMaterial({
    map: smokeTex, transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide,
  });
  const smoke = new THREE.Mesh(new THREE.PlaneGeometry(0.30, 1.5), smokeMat);
  add(smoke, 1.46, 1.85, -3.02);

  // 烛台 ×2
  // 夜里只留一个「小黄点」是不够的：纸色转冷之后屋里需要一个暖光源，
  // 否则「点烛读书」只剩一句文案。光晕用径向渐变面片，比真点光便宜，
  // 也不会把墙面洗出一块塑料光斑（水墨纸底经不起点光）。
  const glowCv = make2d(128, 128);
  {
    const ctx = glowCv.ctx;
    const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
    g.addColorStop(0.00, 'rgba(255,228,166,0.95)');
    g.addColorStop(0.35, 'rgba(246,206,140,0.42)');
    g.addColorStop(1.00, 'rgba(240,200,130,0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 128, 128);
  }
  const glowTex = hqTex(new THREE.CanvasTexture(glowCv.c));

  const flames = [];
  for (const sx of [-1.34, -1.02]) {
    box(0.075, 0.05, 0.075, matWood2, sx, 0.87, -2.30);
    const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.028, 0.30, 8 * HQ.geomK), matWood2);
    add(rod, sx, 1.02, -2.30);
    const flameMat = new THREE.MeshBasicMaterial({
      color: 0xF3D9A0, transparent: true, opacity: 0.85, depthWrite: false,
    });
    const fl = new THREE.Mesh(new THREE.PlaneGeometry(0.055, 0.12), flameMat);
    add(fl, sx, 1.23, -2.30);

    // Sprite 永远面向相机：俯视读书与平视看碑都能拿到圆形光晕。
    // 竖直面片在俯视机位下会被压成一条竖向亮带，不像光。
    const glowMat = new THREE.SpriteMaterial({
      map: glowTex, transparent: true, opacity: 0.38,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const gl = new THREE.Sprite(glowMat);
    gl.scale.set(0.56, 0.56, 1);
    add(gl, sx, 1.24, -2.29);
    flames.push({ mesh: fl, mat: flameMat, seed: sx * 7.3, glowMat, baseGlow: 0.38 });
  }

  // 屏风（贴左后墙角，三折）。原先离墙 1.1m、正对碑拓机位，
  // 在签到页右侧形成一大块纯黑遮挡；贴墙并压低后只余一道背景墨。
  for (let i = 0; i < 3; i++) {
    const p = box(0.05, 1.72, 0.96, matWood, -5.48 + i * 0.02, 0.86, -3.80 - i * 0.58);
    p.rotation.y = (i - 1) * 0.14;
  }

  /* ================= §26 另外两间屋：洞府石窟 / 临水亭榭 =================
   * 三个建筑各自成屋，不再共用书斋陈设（用户：「其他两个功能也要有室内场景」）：
   *   洞府 (sign)      —— 暗岩、钟乳、火把、碎石，碑拓嵌在岩壁里
   *   听涛亭 (board)   —— 通透无顶、栏杆竹帘、后墙一片湖光，竹简悬于亭柱
   *   藏经阁 (articles) —— 原木构书斋（studyOnly）
   * 陈设刻意只落在各自机位能看到的一侧，掩卷揭开时第一眼就是「另一间屋」。 */
  bucket = null;
  const caveDecor = new THREE.Group();
  const pavilionDecor = new THREE.Group();
  group.add(caveDecor, pavilionDecor);
  const cAdd = (g, mesh, x, y, z) => { mesh.position.set(x, y, z); g.add(mesh); return mesh; };
  const cBox = (g, w, h, d, mat, x, y, z) =>
    cAdd(g, new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat), x, y, z);

  /* ---- 洞府：岩壁块 + 钟乳 + 火把 + 碎石 ---- */
  const rock = new THREE.IcosahedronGeometry(1, HQ.geomK - 1);
  const CAVE_ROCKS = [
    [-4.30, 2.40, -4.30, 1.30, 1.90, 0.85],
    [-3.35, 1.10, -4.55, 0.95, 1.20, 0.75],
    [-5.95, 3.20, -3.30, 1.10, 1.50, 0.80],
    [-4.90, 3.85, -4.60, 1.60, 0.90, 0.70],
    [-3.10, 3.30, -2.10, 0.80, 1.30, 0.65],
    [-5.70, 0.55, -1.00, 1.05, 0.55, 0.85],
    [-4.20, 0.30, -0.60, 0.70, 0.30, 0.60],
  ];
  for (const [x, y, z, sx, sy, sz] of CAVE_ROCKS) {
    const m = cAdd(caveDecor, new THREE.Mesh(rock, matWallCave), x, y, z);
    m.scale.set(sx, sy, sz);
    m.rotation.set(x * 0.7, y * 0.9, z * 0.5);
  }
  // 钟乳：从洞顶垂下的细锥，尖朝下
  for (let i = 0; i < 9; i++) {
    const x = -5.8 + (i % 5) * 0.72 + Math.sin(i * 3.1) * 0.18;
    const z = -4.2 + Math.floor(i / 5) * 1.65 + Math.cos(i * 2.3) * 0.35;
    const h = 0.45 + (i % 3) * 0.26;
    const s = cAdd(caveDecor,
      new THREE.Mesh(new THREE.ConeGeometry(0.10 + (i % 2) * 0.04, h, 6 * HQ.geomK), matStone),
      x, 4.42 - h / 2, z);
    s.rotation.x = Math.PI;
  }
  // 石笋（地面对位）
  for (let i = 0; i < 5; i++) {
    cAdd(caveDecor,
      new THREE.Mesh(new THREE.ConeGeometry(0.13, 0.42 + (i % 3) * 0.18, 6 * HQ.geomK), matStone),
      -5.5 + i * 0.66, 0.22 + (i % 3) * 0.08, -0.55 - (i % 2) * 0.45);
  }
  // 洞口天光：一片淡纸色透光，放在碑的侧后方，读作「洞外有光」
  {
    const cv = make2d(256, 512);
    const ctx = cv.ctx;
    const g = ctx.createLinearGradient(0, 0, 256, 0);
    g.addColorStop(0, 'rgba(248,246,239,0)');
    g.addColorStop(0.55, 'rgba(248,246,239,0.52)');
    g.addColorStop(1, 'rgba(248,246,239,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 512);
    const tex = hqTex(new THREE.CanvasTexture(cv.c));
    const ml = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    cAdd(caveDecor, new THREE.Mesh(new THREE.PlaneGeometry(1.5, 3.1), ml), -3.05, 2.30, -4.90);
  }
  /* §29 遗留 #6：火把光晕偏硬（旧版火焰本体是 0.11×0.22 的硬边矩形亮条，
   * 暗岩上一眼假）。改成径向渐变的柔光 Sprite：中心暖白 → 边缘全透，
   * 与外层光晕同一套语言；外层光晕放大、降不透明度，边界化开。 */
  const flameCv = make2d(64, 128);
  {
    const g = flameCv.ctx.createRadialGradient(32, 70, 2, 32, 70, 58);
    g.addColorStop(0.00, 'rgba(255,244,214,0.95)');
    g.addColorStop(0.35, 'rgba(233,185,106,0.58)');
    g.addColorStop(1.00, 'rgba(233,185,106,0)');
    flameCv.ctx.fillStyle = g;
    flameCv.ctx.fillRect(0, 0, 64, 128);
  }
  const flameTex = hqTex(new THREE.CanvasTexture(flameCv.c));
  for (const [x, z] of [[-3.30, -1.05], [-5.95, -3.55]]) {
    cBox(caveDecor, 0.10, 0.62, 0.10, matWood2, x, 1.55, z);
    const fm = new THREE.SpriteMaterial({ map: flameTex, transparent: true, opacity: 0.92,
      depthWrite: false, blending: THREE.AdditiveBlending });
    const fl = new THREE.Sprite(fm); fl.scale.set(0.26, 0.52, 1);
    cAdd(caveDecor, fl, x, 1.96, z);
    const gm = new THREE.SpriteMaterial({ map: glowTex, transparent: true, opacity: 0.48,
      depthWrite: false, blending: THREE.AdditiveBlending });
    const sp = new THREE.Sprite(gm); sp.scale.set(1.45, 1.45, 1);
    cAdd(caveDecor, sp, x, 1.99, z);
  }
  // 地面碎石
  for (let i = 0; i < 8; i++) {
    const m = cAdd(caveDecor, new THREE.Mesh(rock, matStone),
      -5.6 + (i % 4) * 0.82 + Math.sin(i * 5.1) * 0.2, 0.10,
      -3.9 + Math.floor(i / 4) * 1.55 + Math.cos(i * 2.7) * 0.3);
    m.scale.set(0.22, 0.12, 0.20);
  }

  /* ---- 听涛亭：栏杆 / 亭柱 / 竹帘 / 湖光 / 石凳 ---- */
  // 左前柱离 board 机位 (2.55,1.56,0.28) 仅 ~0.8m，会糊成画面中央一根大黑柱、
  // 把竹简挡掉一半。只留后排两根 + 右前一根，敞轩才通透。
  for (const [x, z] of [[3.05, -3.85], [5.85, -3.85], [5.85, -0.35]]) {
    cBox(pavilionDecor, 0.16, 3.50, 0.16, matWood2, x, 1.75, z);
    cBox(pavilionDecor, 0.24, 0.10, 0.24, matStone, x, 0.05, z);
  }
  cBox(pavilionDecor, 3.10, 0.16, 0.16, matWood, 4.45, 3.52, -3.85);
  cBox(pavilionDecor, 3.10, 0.16, 0.16, matWood, 4.45, 3.52, -0.35);
  // 栏杆：低矮，不挡竹简（简心 y≈1.32）
  for (const z of [-3.85, -0.35]) {
    cBox(pavilionDecor, 2.85, 0.09, 0.09, matWood2, 4.45, 0.92, z);
    for (let i = 0; i <= 4; i++) {
      cBox(pavilionDecor, 0.07, 0.92, 0.07, matWood2, 3.05 + i * 0.70, 0.46, z);
    }
  }
  // 竹帘：竖条从檐下垂到半腰，半透明淡墨（帘外就是湖光）
  {
    const cm = new THREE.MeshBasicMaterial({ color: 0x6E7A70, transparent: true,
      opacity: 0.20, depthWrite: false, side: THREE.DoubleSide });
    for (let i = 0; i < 14; i++) {
      cAdd(pavilionDecor, new THREE.Mesh(new THREE.PlaneGeometry(0.055, 1.75), cm),
        3.10 + i * 0.205, 2.55, -4.86);
    }
    cBox(pavilionDecor, 2.95, 0.07, 0.07, matWood2, 4.45, 3.40, -4.86);
  }
  // 后墙一片湖光：淡青渐变 + 几道水纹横线，替代书斋的窗
  {
    const cv = make2d(1024, 512);
    const ctx = cv.ctx;
    const g = ctx.createLinearGradient(0, 0, 0, 512);
    g.addColorStop(0, '#F2F5F0'); g.addColorStop(0.45, '#D7E4E2'); g.addColorStop(1, '#B9CCC9');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 1024, 512);
    ctx.strokeStyle = 'rgba(90,110,110,0.22)'; ctx.lineWidth = 2;
    for (let i = 0; i < 9; i++) {
      const y = 150 + i * 34;
      ctx.beginPath();
      ctx.moveTo(60 + (i % 3) * 40, y);
      ctx.bezierCurveTo(300, y - 5, 620, y + 6, 960 - (i % 2) * 60, y);
      ctx.stroke();
    }
    const tex = hqTex(new THREE.CanvasTexture(cv.c));
    const lm = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
    cAdd(pavilionDecor, new THREE.Mesh(new THREE.PlaneGeometry(4.6, 2.6), lm), 3.90, 2.40, -4.93);
  }
  cBox(pavilionDecor, 0.90, 0.42, 0.42, matStone, 3.55, 0.21, -1.55);
  cBox(pavilionDecor, 0.34, 0.50, 0.34, matWood2, 4.65, 0.25, -1.35);
  cBox(pavilionDecor, 0.62, 0.08, 0.48, matWood2, 4.65, 0.53, -1.35);

  /* ---------- 场景切换：材质 / 显隐 ---------- */
  function applyScene(kind) {
    const isSign = kind === 'sign', isBoard = kind === 'board';
    const wallMat  = isSign ? matWallCave  : isBoard ? matWallPav  : matWall;
    const floorMat = isSign ? matFloorCave : isBoard ? matFloorPav : matFloor;
    const ceilMat  = isSign ? matCeilCave  : matCeil;
    for (const w of [back, front, left, right]) w.material = wallMat;
    floor.material = floorMat;
    ceil.material = ceilMat;
    // 亭子通透：拆掉顶与前墙，才像临水敞轩
    ceil.visible = !isBoard;
    front.visible = !isBoard;
    for (const o of studyOnly)   o.visible = !isSign && !isBoard;
    for (const o of steleParts)  o.visible = isSign;
    for (const o of slipParts)   o.visible = isBoard;
    for (const o of scrollParts) o.visible = !isSign && !isBoard;
    caveDecor.visible = isSign;
    pavilionDecor.visible = isBoard;
    scene.background.set(isSign ? '#AEB4AA' : isBoard ? '#E4EDEA' : '#F8F6EF');
  }

  /* ---------- 浮尘（室内空气的「活」） ---------- */
  bucket = null;             // 浮尘三间屋共有：空气中的尘，不属于任何陈设
  const DUST_N = Math.round(90 * HQ.densityK);
  const dustPos = new Float32Array(DUST_N * 3);
  const dustSeed = new Float32Array(DUST_N);
  const rnd = seeded(31415);
  for (let i = 0; i < DUST_N; i++) {
    dustPos[i * 3 + 0] = (rnd() - 0.5) * 10.4;
    dustPos[i * 3 + 1] = 0.3 + rnd() * 3.9;
    dustPos[i * 3 + 2] = -4.6 + rnd() * 9.0;
    dustSeed[i] = rnd();
  }
  const dustGeo = new THREE.BufferGeometry();
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  dustGeo.setAttribute('aSeed', new THREE.BufferAttribute(dustSeed, 1));
  const dustMat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      uniform float uTime;
      attribute float aSeed;
      varying float vA;
      void main(){
        vec3 p = position;
        // 极慢上浮 + 横向微摆：幅度必须小，否则像下雪
        p.y = mod(p.y + uTime * (0.012 + aSeed * 0.016), 4.1) + 0.25;
        p.x += sin(uTime * 0.35 + aSeed * 21.0) * 0.10;
        p.z += cos(uTime * 0.28 + aSeed * 17.0) * 0.08;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        // 浮尘是「空气的证据」，不是「墙上的脏点」：必须极淡极小
        vA = 0.06 + 0.22 * (0.5 + 0.5 * sin(uTime * 0.9 + aSeed * 33.0));
        gl_PointSize = (1.0 + aSeed * 1.5) * (300.0 / -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */`
      uniform vec3 uColor;
      varying float vA;
      void main(){
        float d = length(gl_PointCoord - 0.5);
        if (d > 0.5) discard;
        gl_FragColor = vec4(uColor, vA * (1.0 - d * 2.0));
      }`,
    uniforms: {
      uTime:  { value: 0 },
      uColor: { value: new THREE.Color('#6E6A5E') },
    },
    transparent: true,
    depthWrite: false,
  });
  const dust = new THREE.Points(dustGeo, dustMat);
  group.add(dust);
  mats.push(dustMat);

  /* ---------- 文字重绘 ---------- */
  let visits = { list: [], total: 0, people: 0 };
  let messages = [];
  let articles = [];
  let artIndex = 0;
  let slipPage = 0;

  function redrawStele() {
    paintStele(steleCv.c, visits);
    steleTex.needsUpdate = true;
  }

  /* §29 竹简分页：一条留言按 SLIP_MAXC 拆成若干「简片」，编绳成册，
   * 再按 5 片一页翻 —— 全文都落在简上，不再只露开头 11 字。 */
  function slipChunks() {
    const out = [];
    for (const m of messages) {
      const body = String(m.body || '').replace(/\s+/g, ' ').trim() || '（无 字）';
      const n = Math.max(1, Math.ceil(body.length / SLIP_MAXC));
      for (let i = 0; i < n; i++) {
        out.push({
          msg: m, part: i, parts: n,
          text: body.slice(i * SLIP_MAXC, (i + 1) * SLIP_MAXC),
        });
      }
    }
    return out;
  }
  function slipPages() {
    return Math.max(1, Math.ceil(slipChunks().length / SLIP_N));
  }

  function redrawSlips() {
    const chunks = slipChunks();
    const start = slipPage * SLIP_N;
    for (let i = 0; i < SLIP_N; i++) {
      paintSlip(slipMeshes[i].cv.c, chunks[start + i] || null);
      slipMeshes[i].tex.needsUpdate = true;
    }
  }

  function redrawScroll() {
    setScrollOff(SCROLL_HOME);      // §29 换卷回到卷心，不带着上一卷的拖动位置
    const a = articles[artIndex];
    if (!a) {
      paintEmptyScroll(scrollCv.c);
      scrollTex.needsUpdate = true;
      return;
    }
    paintScroll(scrollCv.c, a, artIndex, articles.length);
    scrollTex.needsUpdate = true;
  }

  /* ---------- 相机调度 ---------- */
  const cur = {
    pos: VIEWS.door.pos.clone(),
    tgt: VIEWS.door.tgt.clone(),
    fromPos: VIEWS.door.pos.clone(),
    fromTgt: VIEWS.door.tgt.clone(),
    wantPos: VIEWS.door.pos.clone(),
    wantTgt: VIEWS.door.tgt.clone(),
    t: 1, dur: 1,        // 定时 tween：低帧率下也按「秒」走完，不是按帧
  };
  const view = { yaw: 0, pitch: 0, yawT: 0, pitchT: 0 };
  const easeInOut = u => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2);

  const api = {
    scene, camera, group,
    active: false,
    kind: 'articles',
    ready: false,

    setVisits(v) { visits = v || { list: [], total: 0, people: 0 }; redrawStele(); },
    setMessages(list, page = 0) {
      messages = Array.isArray(list) ? list : [];
      slipPage = Math.max(0, Math.min(slipPages() - 1, page));
      redrawSlips();
    },
    setArticles(list) {
      // 空数组必须生效：删掉最后一卷时卷面要变成「卷匣尚空」，
      // 旧版 `&& list.length` 会保留上一张卷，看起来像删除失败。
      articles = Array.isArray(list) ? list : articles;
      artIndex = Math.min(artIndex, Math.max(0, articles.length - 1));
      redrawScroll();
    },
    get article() { return articles[artIndex]; },
    get articleIndex() { return artIndex; },
    get articleCount() { return articles.length; },
    nextArticle(step = 1) {
      if (!articles.length) return null;
      artIndex = (artIndex + step + articles.length) % articles.length;
      redrawScroll();
      return articles[artIndex];
    },
    /** 直接翻到第 i 卷（卷目点选 / 新增后定位用）。 */
    focusArticle(i = 0) {
      if (!articles.length) return null;
      artIndex = Math.max(0, Math.min(articles.length - 1, i | 0));
      redrawScroll();
      return articles[artIndex];
    },
    get page() { return slipPage; },
    nextPage(step = 1) {
      const pages = slipPages();
      slipPage = (slipPage + step + pages) % pages;
      redrawSlips();
      return slipPage;
    },
    get pages() { return slipPages(); },

    /* §29 手卷横拖：main.js 在室内 pointerdown 时先问「是否点在卷面上」，
     * 命中就拖卷、否则仍走 look() 小幅环视。nx/ny 为归一化设备坐标。 */
    beginScrollDrag(nx, ny) {
      if (!api.active || api.kind !== 'articles') return false;
      return hitScroll(nx, ny);
    },
    dragScroll(dxPx) { return setScrollOff(scrollOff - dxPx * 0.0011); },
    endScrollDrag() {},
    resetScrollView() { return setScrollOff(SCROLL_HOME); },
    get scrollView() { return scrollOff; },

    /** 进入室内：直接落在本建筑对应的展位。
     * §25 去掉了「先从门口推到展位」的 tween —— 那 1 秒会把整间屋子扫一遍，
     * 于是「洞府 / 亭 / 阁」看起来像同一间屋子转了个身。现在掩卷揭开时
     * 人已经站在展位前，只看到自己这一面：碑、简、卷各归各的建筑。 */
    enter(kind = 'articles') {
      api.active = true;
      api.ready = true;
      const v = VIEWS[kind] || VIEWS.articles;
      api.kind = VIEWS[kind] ? kind : 'articles';
      // §26：掩卷之前先把整间屋换成该建筑的形态（材质 + 陈设显隐）
      applyScene(api.kind);
      cur.pos.copy(v.pos);
      cur.tgt.copy(v.tgt);
      cur.fromPos.copy(v.pos);
      cur.fromTgt.copy(v.tgt);
      cur.wantPos.copy(v.pos);
      cur.wantTgt.copy(v.tgt);
      cur.t = 1;
      view.yaw = view.pitch = view.yawT = view.pitchT = 0;
    },

    /** 直接落到目标机位：无头截图 / 低帧率设备用，避免 tween 走不完 */
    snap() {
      cur.t = 1;
      cur.pos.copy(cur.wantPos);
      cur.tgt.copy(cur.wantTgt);
      view.yaw = view.yawT;
      view.pitch = view.pitchT;
    },

    leave() {
      api.active = false;
      view.yaw = view.pitch = view.yawT = view.pitchT = 0;
    },

    /** 展位切换：只动相机，不动陈设 —— 一间屋子三面看 */
    setKind(kind, delay = 0, dur = 1.05) {
      const v = VIEWS[kind] || VIEWS.articles;
      api.kind = VIEWS[kind] ? kind : 'articles';
      const apply = () => {
        cur.fromPos.copy(cur.pos);
        cur.fromTgt.copy(cur.tgt);
        cur.wantPos.copy(v.pos);
        cur.wantTgt.copy(v.tgt);
        cur.t = 0;
        cur.dur = dur;
      };
      if (delay > 0) setTimeout(apply, delay); else apply();
    },

    /** 拖拽环视：小幅视差，不是自由飞行（室内没有「走出去」这回事） */
    look(dx, dy) {
      view.yawT = Math.max(-0.13, Math.min(0.13, view.yawT - dx * 0.0011));
      view.pitchT = Math.max(-0.07, Math.min(0.07, view.pitchT - dy * 0.0009));
    },

    apply(s) {
      for (const m of mats) {
        const u = m.uniforms;
        if (!u) continue;
        if (u.uPaper) u.uPaper.value.copy(s.paper);
        if (u.uInkDeep) u.uInkDeep.value.copy(s.inkDeep);
        if (u.uInkMid) u.uInkMid.value.copy(s.inkMid);
        if (u.uSunColor) u.uSunColor.value.copy(s.sunColor);
        if (u.uGlow) u.uGlow.value = s.glow;
      }
      // 窗光：白天是主光源，夜里只剩月色；阴雨压灰
      winMat.uniforms.uLift.value = 0.82 + 0.30 * s.day;
      winMat.uniforms.uNight.value = s.night;
      // 载体：夜里靠烛火，不能跟着窗外一起黑掉
      for (const m of [steleMat, scrollMat, ...slipMeshes.map(x => x.mat)]) {
        m.uniforms.uLift.value = 0.90 + 0.10 * s.day + (1 - s.day) * 0.06;
      }
      // 室内光照方向：窗外（-z）为主，随日/月方位稍微偏一点
      const lx = -s.lightDir.x * 0.30;
      const ly = 0.45 + 0.28 * Math.max(0, s.lightDir.y);
      const dir = new THREE.Vector3(lx, ly, -1).normalize();
      for (const m of mats) if (m.uniforms && m.uniforms.uLightDir) m.uniforms.uLightDir.value.copy(dir);
      // 烛火：夜里更亮（火焰本体与光晕一起抬）。白天光晕几乎归零，
      // 否则正午还挂着两团暖光，一眼假。
      for (const f of flames) {
        f.mat.opacity = 0.55 + 0.40 * s.night;
        f.baseGlow = 0.06 + 0.74 * s.night;
      }
      dustMat.uniforms.uColor.value.copy(s.inkMid).lerp(s.paper, 0.35);
    },

    update(dt, t) {
      // 相机：定时 tween（按秒，不按帧）。指数 lerp 在 2fps 的无头环境里
      // 2.6 秒只走完六成，截图会停在「门口」，与实际观感不符。
      if (cur.t < 1) {
        cur.t = Math.min(1, cur.t + dt / Math.max(0.001, cur.dur));
        const e = easeInOut(cur.t);
        cur.pos.lerpVectors(cur.fromPos, cur.wantPos, e);
        cur.tgt.lerpVectors(cur.fromTgt, cur.wantTgt, e);
      }
      // 视差
      const vk = 1 - Math.exp(-dt * 5.0);
      view.yaw += (view.yawT - view.yaw) * vk;
      view.pitch += (view.pitchT - view.pitch) * vk;

      const fwd = cur.tgt.clone().sub(cur.pos).normalize();
      const right = new THREE.Vector3().crossVectors(fwd, UP).normalize();
      const up = new THREE.Vector3().crossVectors(right, fwd).normalize();
      camera.position.copy(cur.pos)
        .addScaledVector(right, view.yaw * 1.5)
        .addScaledVector(up, view.pitch * 1.0);
      camera.lookAt(cur.tgt);

      // 烛火抖动
      for (const f of flames) {
        const s = 0.88 + 0.12 * Math.sin(t * 9.0 + f.seed) + 0.06 * Math.sin(t * 23.0 + f.seed * 2.1);
        f.mesh.scale.set(s, 1.0 + (s - 0.88) * 1.6, 1);
        // 光晕跟着呼吸，但幅度小于火焰 —— 光照是慢的，火苗才是快的
        if (f.glowMat) f.glowMat.opacity = f.baseGlow * (0.86 + 0.14 * Math.sin(t * 7.1 + f.seed));
      }
      // 香烟：轻微摆动 + 呼吸
      smoke.position.x = 1.46 + Math.sin(t * 0.7) * 0.035;
      smoke.rotation.z = Math.sin(t * 0.5) * 0.05;
      smokeMat.opacity = 0.36 + 0.10 * Math.sin(t * 1.3);

      dustMat.uniforms.uTime.value = t;
    },

    resize(w, h) {
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
    },

    dispose() {
      for (const d of disposables) d.dispose?.();
      scene.traverse(o => {
        o.geometry?.dispose?.();
        if (o.material && o.material.uniforms) {
          for (const u of Object.values(o.material.uniforms)) {
            if (u?.value?.isTexture) u.value.dispose();
          }
        }
        o.material?.dispose?.();
      });
    },

    get triangles() {
      let n = 0;
      scene.traverse(o => {
        if (o.geometry?.index) n += o.geometry.index.count / 3;
        else if (o.geometry?.attributes?.position) n += o.geometry.attributes.position.count / 3;
      });
      return Math.round(n);
    },
  };

  // 初始内容
  articles = opts.articles || [];
  if (articles.length) redrawScroll(); else redrawScroll();
  redrawSlips();
  redrawStele();
  applyScene('articles');      // 默认书斋，避免首次 enter 之前出现混搭陈设

  return api;
}
