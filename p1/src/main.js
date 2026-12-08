import * as THREE from 'three';
import { createVista }       from '../../p0/src/vista.js';
import { InkPost }           from '../../p0/src/post.js';
import {
  computeWorldState, fetchWeather, WEATHER_LIST, SEASON_LIST, systemSeason,
} from '../../p0/src/worldstate.js';
import { createGroveScene, PATH } from './bamboo.js';
import { Navigator }         from './nav.js';
import { createInterior }    from './interior.js';
import {
  loadArticles, addArticle, updateArticle, deleteArticle, searchArticles, syncArticles,
} from './articles.js';
import {
  getName, setName, loadMessages, postMessage, deleteMessage,
  signIn, visitStats, syncVisits, deleteVisit,
  escapeHtml, fmtTime, systemHour,
} from './features.js';
import { dataMode } from './cloud.js';
import { isOwner, armOwnerEntry, disarmOwnerEntry, ownerCheck, ownerClear } from './owner.js';
import { authFx, primeAudio } from './authfx.js';

/* 关闭色彩管理：与 p0 一致，墨色按 sRGB 原值混合 */
THREE.ColorManagement.enabled = false;

/* ---------------- 基础环境 ---------------- */
const renderer = new THREE.WebGLRenderer({ antialias: false, stencil: false, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.6));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const paper   = new THREE.Color('#F8F6EF');
const inkDeep = new THREE.Color('#24241F');
const inkMid  = new THREE.Color('#5A584F');
scene.background = paper;

// 竹径里 FOV 收到 35°，穿门后拉开（垂直）
const camera = new THREE.PerspectiveCamera(35, window.innerWidth / window.innerHeight, 0.5, 8000);
camera.layers.enable(1);

/* ---------------- 远景：与 p0 共用同一套总装 ---------------- */
const vista = createVista(camera, { paper, inkDeep, inkMid });
scene.add(vista.group);

/* ---------------- §33 竹林：独立 Scene + 独立相机 ----------------
 * 不再是「主场景里靠 visible 切换的一组物体」。竹林有自己的坐标、
 * 雾、风与落叶；只有进入主场景时才把渲染目标换回 scene / camera。 */
const grove = createGroveScene(paper, inkDeep, inkMid,
  window.innerWidth / window.innerHeight);

const post = new InkPost(renderer);
post.setSize(window.innerWidth, window.innerHeight);

/* ---------------- 室内：独立 Scene / 独立相机 ----------------
 * 不是把外景放大，是真的另起一间屋子 —— 三件载体（碑拓/竹简/手卷）
 * 各自承载签到/留言/文章。见 interior.js 顶部注释。 */
const interior = createInterior({ paper, inkDeep, inkMid });
interior.resize(window.innerWidth, window.innerHeight);
interior.setArticles(loadArticles());

/* ---------------- 状态机 ---------------- */
const Q = new URLSearchParams(location.search);
const shotStage = Q.get('stage');          // intro | path | gate | flare | open
const isShot = !!shotStage;

const WALK_DUR = 4.6;                      // 穿林全程 ≤5s（用户要求），揭示与末段按 s 并行
const FOG_NEAR = 0.052;                    // 竹径雾：能见度 ≈19m，9m 外的石碑刚好清楚
const FOG_OPEN = 0.0012;

/* §34 阶段：intro(竹林·无路径) → path(石径生长) → gate(六芒星门) →
 * flare(光芒大显) → open(主场景)。revealOn 保留为兼容字段，不再驱动雾 / FOV。 */
const state = { stage: 'intro', revealOn: false };

const smoothstep01 = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const veil    = document.getElementById('veil');
/* §33 右上角竖排题字「豁然开朗 / 曲径通幽」彻底删除：DOM 节点已移除，
   状态机也不再写入任何题字（§31/§32 留下的兼容赋值全部清掉）。 */
const hint    = document.getElementById('hint');
const stat    = document.getElementById('stat');
const subHint = document.getElementById('subHint');

const nav = new Navigator(camera, renderer.domElement, {
  stelePos: grove.stelePos,
  onReveal: () => {},                      // §33 穿林揭示已废弃
  onSkip:   () => beginEntry(),            // E 键兜底：也可直接触发点碑
  onSummit: () => restoreView(),           // T 键：从「在此处俯览」归位（§26 移除临空俯瞰）
  onMode: m => {
    subHint.textContent = m === 'third'
      ? '御 风 360° · 拖 拽 环 绕 · 滚 轮 远 近 · V 返 回'
      : '拖 拽 环 视 · W A S D 飞 行 · R/F 升 降 · 点 亭 阁 洞 府 · 展 开 小 笺 · Esc 归 位';
  },
});

/* ---------------- §34 入山：点碑 → 石径生长 → 时空门 → 六芒光芒 → 主场景 ----------------
 * 不再有「自动穿林」：竹林是独立场景，用户不走进去，只在原地看动效。
 * §34：门动画整体放慢（1.30s → 2.80s），门成形后先「光芒大显」再掩卷换场。 */
let entryClock = 0, entering = false;
const PATH_DUR = 1.90, GATE_DUR = 2.80, FLARE_DUR = 1.45;

function beginEntry() {
  if (state.stage !== 'intro' || isShot) return;
  state.stage = 'path';
  entryClock = performance.now() / 1000;
  entering = false;
  grove.setSteleHover(false);
  grove.setFlare(0);
  startAudio();
  veil.style.opacity = '0.20';
}

function enterMain() {
  if (entering) return;
  entering = true;
  wipe.classList.add('on');
  setTimeout(() => {
    state.stage = 'open';
    setOpenImmediate();
    wipe.classList.remove('on');
    grove.setFlare(0);          // 光留在竹林里，回到 intro 时不残留
  }, 460);
}

/* §34 入场进度用「墙钟时间」而非逐帧 dt 累加：低帧率设备
   （含无头 swiftshader 约 1 帧/秒）下逐帧累加 Math.min(rawDt, 0.05)
   会把三步拖成十几秒。按 performance.now() 差值直接算进度，帧率再低也准时。 */
function advanceEntry() {
  const now = performance.now() / 1000;
  if (state.stage === 'path') {
    const v = Math.min(1, (now - entryClock) / PATH_DUR);
    grove.setPathReveal(v);
    if (v >= 1) { state.stage = 'gate'; entryClock = now; }
  } else if (state.stage === 'gate') {
    const v = Math.min(1, (now - entryClock) / GATE_DUR);
    grove.setGate(v);
    if (v >= 1) { state.stage = 'flare'; entryClock = now; }
  } else if (state.stage === 'flare') {
    const v = Math.min(1, (now - entryClock) / FLARE_DUR);
    grove.setFlare(v);
    if (v >= 1) enterMain();
  }
}

/* §33 旧的「穿林揭示」链路已整条移除（nav 在竹林阶段不启用）。 */

function setOpenImmediate() {
  state.stage = 'open';
  nav.revealed = true;
  nav.enabled = true;
  nav.freeRoam = true;
  // 视线基准仍取 0（正对主峰）：这不是「锁视角」——
  // 鼠标 / 拖拽的 yaw 叠加在基准上，照样能转 360°。
  nav.aimYaw = 0;
  nav.followYaw = 0;
  nav.yaw = 0;
  nav.freeOffset.set(PATH.xAt(0.935) - PATH.xAt(1), 0, 0);
  vista.group.visible = true;
  veil.style.opacity = '0';
  grove.setFog(FOG_OPEN);
  camera.fov = 58;
  camera.updateProjectionMatrix();
  nav.pitch = 0.24;          // 主峰 1200 高、机位近，必须抬到 0.24 才不裁神树顶
}

/* ---------------- 时刻 / 天气 ---------------- */
const timeSlider = document.getElementById('time');
const timeVal    = document.getElementById('timeVal');
const weatherSel = document.getElementById('weather');
const weatherVal = document.getElementById('weatherVal');
const seasonSel  = document.getElementById('season');
// 系统时间：没有 ?h= 就跟随本机时钟 —— 首屏就是「此刻的天光」
if (Q.get('h')) timeSlider.value = Q.get('h');
else timeSlider.value = String(systemHour());
if (Q.get('w') && WEATHER_LIST.some(w => w[0] === Q.get('w'))) weatherSel.value = Q.get('w');
// 季节跟随系统月份；?season= 可手动覆盖，无头截图靠它复现四季
if (Q.get('season') && SEASON_LIST.some(x => x[0] === Q.get('season')))
  seasonSel.value = Q.get('season');
else seasonSel.value = systemSeason();
let hour = parseFloat(timeSlider.value);
let weather = weatherSel.value;
let season = seasonSel.value;

/* 雷雨闪电：雷雨档若只有雨丝，与「雨」没有区别，等于天气档没扩。
 * 用全屏冷白罩层而非场景灯光 —— 水墨后期有描边与硬墨阶，
 * 提亮场景光只会把山体洗成白板；罩一层天光才像云里透电。 */
const flashEl = document.getElementById('flash');
let flashNext = 0;
function stormFlash(t) {
  if (weather !== 'storm') {
    flashEl.style.opacity = '0';
    return;
  }
  if (t < flashNext) return;
  flashNext = t + 2.4 + Math.random() * 4.4;
  let n = 0;
  const burst = () => {
    flashEl.style.opacity = String(0.30 + Math.random() * 0.22);
    setTimeout(() => { flashEl.style.opacity = '0'; }, 72 + Math.random() * 55);
    if (++n < 2 + Math.floor(Math.random() * 2)) setTimeout(burst, 120 + Math.random() * 130);
  };
  burst();
}
let lastHour = -999, lastWeather = '', lastSeason = '';

function applyState(h, w, seasonKey = season) {
  const s = computeWorldState(h, w, seasonKey);
  paper.copy(s.paper);
  inkDeep.copy(s.inkDeep);
  inkMid.copy(s.inkMid);
  scene.background = s.paper;
  grove.setColors(s);            // §33 竹林独立场景的纸色 / 墨色 / 门色同步
  renderer.setClearColor(s.paper, 1);

  vista.apply(s);
  // 室内共用同一套时刻/天气：窗外天光、纸色、烛火亮度都跟着走，
  // 切进屋不是「换了个游戏」，是「同一座山的屋里」。
  interior.apply(s);
  for (const m of grove.mats) {
    const u = m.uniforms;
    if (u.uPaper) u.uPaper.value.copy(s.paper);
    if (u.uInkDeep) u.uInkDeep.value.copy(s.inkDeep);
    if (u.uInkMid) u.uInkMid.value.copy(s.inkMid);
    if (u.uLightDir) u.uLightDir.value.copy(s.lightDir);
  }
  grove.whiteInkMat.uniforms.uSeal.value.copy(s.paper);   // 白文随纸色
  post.material.uniforms.uInk.value.copy(inkDeep).multiplyScalar(0.92);

  const hh = Math.floor(h), mm = Math.floor((h - hh) * 60);
  timeVal.textContent = `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
  weatherVal.textContent = s.weatherLabel;

  // 写回状态：applyState 是唯一入口，若不同步，window.__P1.season/weather
  // 会永远停在初始化值 —— 调试时读到的季节 / 天气全是错的（本轮踩过）。
  // hour 必须一起同步：否则 tick 里的状态比对会在下一帧把画面打回旧时刻，
  // 程序化设置的「傍晚」根本截不到（§21 踩坑）。
  hour = h;
  season = seasonKey;
  weather = w;
  if (timeSlider.value !== String(h)) timeSlider.value = String(h);
  if (weatherSel.value !== w) weatherSel.value = w;
  if (seasonSel.value !== seasonKey) seasonSel.value = seasonKey;
}
timeSlider.addEventListener('input', () => { hour = parseFloat(timeSlider.value); });
weatherSel.addEventListener('change', () => { weather = weatherSel.value; });
seasonSel.addEventListener('change', () => { season = seasonSel.value; });

/* 联网天气（Open-Meteo，无需 key）：
 * 只在「非截图 + 未显式指定 ?w=」时拉一次，失败静默保持晴。
 * 无头截图必须可复现 —— 所以 ?w= 的优先级永远高于网络。 */
if (!isShot && !Q.get('w')) {
  fetchWeather().then(w => {
    if (!w) return;
    weatherSel.value = w;
    weather = w;
    applyState(hour, weather, season);
    lastWeather = weather;
    lastSeason = season;
  });
}
// 跟随系统时间：每分钟对齐一次（?h= 手动覆盖时不跟）
if (!isShot && !Q.get('h')) {
  setInterval(() => {
    hour = systemHour();
    timeSlider.value = String(hour);
  }, 60000);
}

/* §34 「行步微晃 / 视野渐开」已随旧穿林方案移除：
   入场是原地看动效，不再有 head bob 与 FOV 拉开，操控板也不再放这两个开关。 */

/* ---------------- 音频：点击石碑兼任启动器 ---------------- */
let audioStarted = false;
function startAudio() {
  if (audioStarted || Q.get('audio') === '0') return;
  audioStarted = true;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true;

    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 430;
    const g = ctx.createGain(); g.gain.value = 0.055;
    src.connect(lp); lp.connect(g); g.connect(ctx.destination);
    const lfo = ctx.createOscillator(); lfo.frequency.value = 0.085;
    const lg = ctx.createGain(); lg.gain.value = 0.030;
    lfo.connect(lg); lg.connect(g.gain); lfo.start();

    const bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.frequency.value = 2700; bp.Q.value = 0.7;
    const g2 = ctx.createGain(); g2.gain.value = 0.011;
    src.connect(bp); bp.connect(g2); g2.connect(ctx.destination);
    src.start();
  } catch (_) { /* 无头浏览器或用户拒绝，静默降级 */ }
}

/* ---------------- 点击石碑入山（朱印已嵌进碑面，不再有悬浮按钮） ---------------- */
const raycaster = new THREE.Raycaster();
const ndc = new THREE.Vector2();

function steleHitAt(x, y) {
  const r = renderer.domElement.getBoundingClientRect();
  ndc.x = ((x - r.left) / r.width) * 2 - 1;
  ndc.y = -((y - r.top) / r.height) * 2 + 1;
  raycaster.setFromCamera(ndc, grove.camera);   // §33 石碑在竹林独立场景里
  return raycaster.intersectObjects(grove.steleHit, false).length > 0;
}

/* ---------- 建筑悬浮：DOM 说明卡 + 世界空间脉动金环 ----------
 * 两层提示同时给：
 *   ① 世界层（vista.setHover）：热点上浮出一枚金色双环，旋转 + 呼吸，
 *      山体随视角遮挡它 —— 是「山里的灵光」，不是网页高亮框。
 *   ② DOM 层（#hot）：跟随鼠标的说明卡，写清「点进去做什么」。
 * §29 触屏没有 hover：轻点热点时说明卡固定在中下方浮出 1.8s 后自动收，
 * §32 常驻一行 #touchTip 已按用户要求移除；点击照常弹小菜单，不多一步。 */
const hotEl   = document.getElementById('hot');
const hotName = document.getElementById('hotName');
const hotDesc = document.getElementById('hotDesc');
const hotAct  = document.getElementById('hotAct');
/* §28：所有建筑一律弹同一张小菜单，#hot 只提示「点开有菜单」；
   无功能建筑（天湖 / 观瀑台 / 剑 / 浮山平台）菜单里只有「在此处俯览」。 */
const HOT_ACT = {
  sign:     '点 击 · 择 俯 览 / 入 内 · 题 名 签 到',
  board:    '点 击 · 择 俯 览 / 入 内 · 题 一 句 留 言',
  articles: '点 击 · 择 俯 览 / 入 内 · 展 卷 读 文',
  summit:   '点 击 · 展 开 小 笺',
  about:    '点 击 · 展 开 小 笺',
};
let hotCur = null;

function clearHot() {
  if (hotCur === null && !hotEl.classList.contains('on')) return;
  hotCur = null;
  hotEl.classList.remove('on');
  vista.setHover(null);
}

function setHot(h, x, y) {
  if (!h) { clearHot(); return; }
  if (h !== hotCur) {
    hotCur = h;
    hotName.textContent = h.name || '';
    const d = String(h.desc || '');
    const cut = d.indexOf('。');
    hotDesc.textContent = cut > 0 ? d.slice(0, cut + 1) : d;
    hotAct.textContent = HOT_ACT[h.action] || '点 击';
    vista.setHover(h);
  }
  // 先挂 on 再量尺寸：display:none 时 offsetWidth 为 0，定位会算错
  hotEl.classList.add('on');
  const pad = 18;
  const bw = hotEl.offsetWidth, bh = hotEl.offsetHeight;
  let lx = x + pad, ly = y + pad;
  if (lx + bw > window.innerWidth - 10) lx = x - bw - pad;
  if (ly + bh > window.innerHeight - 10) ly = y - bh - pad;
  hotEl.style.left = Math.max(8, lx) + 'px';
  hotEl.style.top  = Math.max(8, ly) + 'px';
}

let hoverAt = 0, hoverOn = false;
renderer.domElement.addEventListener('pointermove', e => {
  if (isShot) return;
  const now = performance.now();
  if (now - hoverAt < 90) return;          // 节流：投影 + DOM 不必每帧跑
  hoverAt = now;

  if (state.stage === 'intro') {
    const on = steleHitAt(e.clientX, e.clientY);
    renderer.domElement.style.cursor = on ? 'pointer' : 'default';
    if (on !== hoverOn) { hoverOn = on; grove.setSteleHover(on); }
    clearHot();
    return;
  }
  if (state.stage === 'open') {
    if (interior.active || menuHot) { clearHot(); return; }
    const h = pickHotspot(e.clientX, e.clientY);
    renderer.domElement.style.cursor = h ? 'pointer' : 'default';
    setHot(h, e.clientX, e.clientY);
  }
});

renderer.domElement.addEventListener('pointerleave', () => {
  renderer.domElement.style.cursor = 'default';
  hoverOn = false;
  clearHot();
});
window.addEventListener('blur', clearHot);

/* §29 遗留 #9：触屏提示卡。
 * 触屏没有 hover，旧版只能靠常驻微光点盲点。现在轻点热点先浮出说明卡，
 * 1.8s 后自动收；同一次点击照常弹小菜单（不增加操作步骤）。
 * 位置由 CSS 固定在中下方，不跟随触点 —— 手指不会挡住卡。 */
let touchTipTimer = 0;
renderer.domElement.addEventListener('pointerdown', e => {
  if (!document.body.classList.contains('touch')) return;
  if (state.stage !== 'open' || interior.active || menuHot) return;
  const h = pickHotspot(e.clientX, e.clientY);
  if (!h) return;
  setHot(h, e.clientX, e.clientY);
  clearTimeout(touchTipTimer);
  touchTipTimer = setTimeout(() => clearHot(), 1800);
});

renderer.domElement.addEventListener('pointerdown', e => {
  if (state.stage !== 'intro' || isShot) return;
  if (steleHitAt(e.clientX, e.clientY)) { e.preventDefault(); beginEntry(); }
});

// 单击（无拖动）：所有建筑 → 同一张小菜单；否则锁 Pointer Lock
renderer.domElement.addEventListener('click', e => {
  if (isShot) return;
  if (menuHot) { closeBuildMenu(); return; }   // 菜单已开：先关，不吃这次点击
  if (state.stage === 'open' && !interior.active && !nav.dragMoved) {
    const h = pickHotspot(e.clientX, e.clientY);
    if (h) { activateHotspot(h, e.clientX, e.clientY); return; }
  }
  if (nav.enabled && nav.mode === 'first' && !nav.locked && !nav.dragMoved) {
    renderer.domElement.requestPointerLock?.();
  }
});

/* ================= 功能件：刻名 / 留言 / 建筑热点 / 登顶 ================= */
const panel   = document.getElementById('panel');
const pTitle  = document.getElementById('pTitle');
const pDesc   = document.getElementById('pDesc');
const pBody   = document.getElementById('pBody');
const toastEl = document.getElementById('toast');
const whoEl   = document.getElementById('who');

let toastTimer = 0;
function toast(msg) {
  if (!msg) return;
  toastEl.textContent = msg;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), 2200);
}

function renderWho() {
  const n = getName();
  whoEl.textContent = n ? `山 主 · ${n}` : '';
}
renderWho();

function closePanel() { panel.classList.remove('on'); }

function nameSection() {
  return `<div class="sec">
    <label>刻 名 于 石</label>
    <input id="nameInput" type="text" maxlength="16"
      placeholder="留 白 即 为 无 名" value="${escapeHtml(getName())}">
    <button class="btn" id="nameSave" type="button">刻 下</button>
  </div>`;
}

function boardSection() {
  return `<div class="sec">
    <label>留 言 石 壁</label>
    <input id="msgName" type="text" maxlength="16"
      placeholder="题 名（必 填）" value="${escapeHtml(getName())}">
    <textarea id="msgBody" maxlength="200" placeholder="一 句 话 ，题 在 崖 上"></textarea>
    <button class="btn" id="msgSend" type="button">题 上</button>
    <div id="msgList" class="empty">云 中 取 墨 …</div>
  </div>`;
}

async function fillMessages() {
  const list = document.getElementById('msgList');
  if (!list) return;
  const { source, items, failed } = await loadMessages();
  if (!items.length) {
    list.className = 'empty';
    list.textContent = '石 壁 尚 空 ，可 题 第 一 句';
  } else {
    list.className = '';
    list.innerHTML = items.map(m => `<div class="msg"><b>${escapeHtml(m.name || '无名')}</b>`
      + `<i>${fmtTime(m.created_at)}</i><br>${escapeHtml(m.body)}</div>`).join('');
  }
  // 云端失败必须说出来：否则用户以为留言丢了
  if (failed) toast('云 端 未 通 · 已 记 在 本 地');
}

let panelHot = null;
function openPanel(h) {
  panelHot = h;
  pTitle.textContent = h.name || '';
  pDesc.textContent  = h.desc || '';
  if (h.action === 'board') {
    pBody.innerHTML = boardSection();
    fillMessages();
  } else if (h.action === 'summit') {
    // §26：临空俯瞰移除，改成「在此处俯览」——视角定到这个热点本身
    pBody.innerHTML = `<div class="sec"><button class="btn" id="goOverlook" type="button">在 此 处 俯 览</button></div>`;
  } else if (h.action === 'about') {
    pBody.innerHTML = `<div class="sec"><button class="btn ghost" id="goOverlook" type="button">在 此 处 俯 览</button></div>`
      + nameSection();
  } else {
    pBody.innerHTML = nameSection();
  }
  panel.classList.add('on');
}

panel.addEventListener('click', async e => {
  const t = e.target;
  if (t.id === 'panelClose') { closePanel(); return; }
  if (t.id === 'goOverlook') { const h = panelHot; closePanel(); focusBuilding(h); return; }
  if (t.id === 'nameSave') {
    const v = setName(document.getElementById('nameInput').value);
    renderWho();
    toast(v ? `已 刻 名 · ${v}` : '已 抹 去 姓 名');
    return;
  }
  if (t.id === 'msgSend') {
    const nameEl = document.getElementById('msgName');
    const bodyEl = document.getElementById('msgBody');
    const name = (nameEl?.value || '').trim();
    const text = (bodyEl.value || '').trim();
    if (!name) { toast('留 言 须 先 题 名'); nameEl?.focus(); return; }
    if (!text) { toast('题 一 句 再 说'); return; }
    t.disabled = true;
    const r = await postMessage(name, text);
    t.disabled = false;
    setName(name);
    renderWho();
    bodyEl.value = '';
    await fillMessages();
    toast(r.source === 'cloud' ? '已 题 于 云 端' : '已 题 于 本 地 石 壁');
  }
});

/* ================= 室内：换场 / 三件载体 =================
 *
 * 三个功能建筑对应三件事，不再弹右侧面板：
 *   洞府石门 → 碑拓（签到）    听涛亭 → 竹简（留言）    藏经阁 → 手卷（文稿）
 * §28：其余热点（观瀑台 / 天湖 / 剑 / 另两座浮山）也改用同一张小菜单，
 * 只是没有「进入该建筑」，仅留「在此处俯览」。右侧大面板彻底停用。
 *
 * 「新场景」的执行方式：真的切 THREE.Scene + 换相机，中间用纸色掩卷转场。
 * 不是同一台相机推进去 —— 那样只会得到「糊在墙上的山」。
 */
const CHAMBER_TITLE = { sign: '洞 府 石 门', board: '听 涛 亭', articles: '藏 经 阁' };
const CHAMBER_HEAD  = { sign: '题 名 · 签 到', board: '题 壁 · 竹 简', articles: '展 卷 · 文 稿' };

const wipe    = document.getElementById('wipe');
const cPlaque = document.getElementById('cPlaque');
const cHead   = document.getElementById('cHead');
const cBody   = document.getElementById('cBody');

let cKind = 'articles';
let chamberBusy = false;
let msgs = [];
let msgsFailed = false;

/* 文稿卷匣的案头状态：view 读卷 / new 新卷 / edit 修卷 */
let artMode = 'view';
let artDraft = null;
let artQuery = '';
let artDeleteAsk = false;
/* §45 删除确认状态放在 JS 里，不放 DOM：云端 POST 的 representation 回来时会
 * 重绘案头，若「确认」只写在按钮上，新按钮会丢掉确认态，第二下就点空。 */
let delAsk = null;
/* ================= §28 建筑菜单（全站统一） =================
 * 点击任何建筑都先出这一张中式小笺：
 *   功能建筑（sign / board / articles）：「在此处俯览」+「进入该建筑」两项
 *   无功能建筑（summit / about）      ：只留「在此处俯览」一项
 * §29 文案统一：两者行为完全相同（都是 focusBuilding 定位到该建筑），
 * 名字就该一样，统一成「在 此 处 俯 览」；「浏览」名不副实，弃用。
 * 右侧 #panel 大面板彻底停用（DOM 保留但不再触发）。 */
const HAS_ROOM  = new Set(['sign', 'board', 'articles']);
const bMenu     = document.getElementById('bMenu');
const bName     = document.getElementById('bName');
const bDesc     = document.getElementById('bDesc');
const bOverlook = document.getElementById('bOverlook');
const bEnter    = document.getElementById('bEnter');
let menuHot = null;

function closeBuildMenu() {
  menuHot = null;
  bMenu.classList.remove('on');
  disarmOwnerEntry();          // §44 菜单一关就不再吃按键
}

function openBuildMenu(h, x, y) {
  if (!h) { closeBuildMenu(); return; }
  closePanel();
  clearHot();
  menuHot = h;
  bName.textContent = h.name || '';
  const d = String(h.desc || '');
  const cut = d.indexOf('。');
  bDesc.textContent = cut > 0 ? d.slice(0, cut + 1) : d;
  // §29 无功能建筑（天湖 / 观瀑台 / 剑 / 浮山平台）只留一个按钮；
  // 文案全站统一为「在 此 处 俯 览」（行为就是定位俯览该建筑）
  const room = HAS_ROOM.has(h.action);
  bEnter.style.display = room ? '' : 'none';
  bOverlook.textContent = '在 此 处 俯 览';
  bMenu.classList.add('on');
  // 先挂 on 再量尺寸：display:none / opacity:0 时量到 0，定位会算错
  const bw = bMenu.offsetWidth, bh = bMenu.offsetHeight;
  let lx = (x ?? innerWidth * 0.5) + 16, ly = (y ?? innerHeight * 0.5) + 12;
  if (lx + bw > innerWidth - 10)  lx = x - bw - 16;
  if (ly + bh > innerHeight - 10) ly = y - bh - 12;
  bMenu.style.left = Math.max(8, lx) + 'px';
  bMenu.style.top  = Math.max(8, ly) + 'px';

  // §44 门禁：只有在「镇 山 古 剑」这张笺上，后台才开始吃 #...# 之间的按键。
  // 不显示输入框、不提示、不校验回显 —— 游客完全看不出这里有东西。
  // §45 顺手在这一次点击（用户手势）里把音频上下文建好，等校验回来再响，
  // 否则浏览器会以「非手势触发」为由把钟声掐掉。
  // §46 防御：真实画布点击会先 closeBuildMenu()（已 disarm），但调试 / 未来若
  // 有别的入口直接把剑菜单换成别的建筑菜单，这里也必须立刻卸掉监听、清空 buf，
  // 保证「关闭神剑菜单就不再监控密码输入」在任何路径下都成立。
  if (h.id === 'sword') { armOwnerEntry(); primeAudio(); }
  else disarmOwnerEntry();
}

bOverlook.addEventListener('click', () => {
  const h = menuHot; closeBuildMenu(); focusBuilding(h);
});
bEnter.addEventListener('click', () => {
  const h = menuHot; closeBuildMenu(); if (h) enterChamber(h.action);
});
document.getElementById('bClose').addEventListener('click', closeBuildMenu);

function activateHotspot(h, x, y) {
  clearHot();                 // 点了就不再留悬浮环，免得进屋后残影
  // §28：所有热点一律弹同一张小菜单；无功能建筑由 openBuildMenu 隐去「进入该建筑」
  openBuildMenu(h, x, y);
}

function enterChamber(kind = 'articles', fast = false) {
  if (interior.active || chamberBusy) return;
  if (state.stage !== 'open') return;
  chamberBusy = true;

  // 挂起室外导航：室内不吃 WASD，也不该被 PointerLock 抢鼠标
  if (document.pointerLockElement) document.exitPointerLock();
  nav.enabled = false;
  nav.keys.clear();
  nav.controls.enabled = false;
  nav.dragActive = false;

  cKind = CHAMBER_TITLE[kind] ? kind : 'articles';
  // 每次进屋都从「读卷」开始，不把上一次的新卷表单带进来
  artMode = 'view';
  artDraft = null;
  artQuery = '';
  artDeleteAsk = false;
  interior.setVisits(visitStats());
  interior.setArticles(loadArticles());
  interior.enter(cKind);

  const swap = () => {
    document.body.classList.add('chamber');
    renderChamber(cKind);
    // 室内保字：Kuwahara 几乎关掉，描边压细。纸纹 / 暗角仍在，气质不断。
    post.material.uniforms.uPaint.value = 0.10;
    post.material.uniforms.uEdge.value = 0.50;
    wipe.classList.remove('on');
    chamberBusy = false;
  };

  // 留言异步到货，不挡换场。
  // 必须在 fast 分支之前发起：debug.chamber() 走 fast，若把加载放在 return 之后，
  // 调试与截图路径永远拿到空 messages —— 竹简上只剩「待题」，而不是留言。
  loadMessages().then(r => {
    msgs = r.items;
    msgsFailed = r.failed;
    interior.setMessages(msgs, interior.page);
    if (interior.active && cKind === 'board') renderDeskMessages();
    if (r.failed) toast('云 端 未 通 · 已 读 本 地 竹 简');
  });

  if (fast) { swap(); return; }
  wipe.classList.add('on');
  setTimeout(swap, 430);
}

function leaveChamber(fast = false) {
  if (!interior.active || chamberBusy) return;
  chamberBusy = true;

  const swap = () => {
    interior.leave();
    document.body.classList.remove('chamber');
    post.material.uniforms.uPaint.value = 1.0;
    post.material.uniforms.uEdge.value = 1.1;
    wipe.classList.remove('on');
    // 原机位没动过：freeOffset / yaw / pitch 都在 nav 里，直接接着走
    nav.enabled = true;
    nav.freeRoam = true;
    nav.dragActive = false;
    nav.dragMoved = false;
    // 第三人称的 OrbitControls 在进入室内时被强制关掉，出山必须解开，
    // 否则「御风 360°」回来之后拖不动（mode 仍是 third，controls 却 disabled）
    nav.controls.enabled = nav.mode === 'third';
    chamberBusy = false;
  };

  if (fast) { swap(); return; }
  wipe.classList.add('on');
  setTimeout(swap, 430);
}

function renderChamber(kind = cKind) {
  cKind = kind;
  cPlaque.textContent = CHAMBER_TITLE[kind] || '藏 经 阁';
  renderDesk();
}

function renderDesk() {
  cHead.textContent = CHAMBER_HEAD[cKind] || '案 头 笺';

  if (cKind === 'sign') {
    const st = visitStats();
    cBody.innerHTML = `
      <input id="cName" type="text" maxlength="16" placeholder="题 名（留 白 即 无 名）" value="${escapeHtml(getName())}">
      <button class="seal" id="cSign" type="button">钤 印 签 到</button>
      <div class="stat">碑 上 已 有 <b>${st.people}</b> 人 · 共 <b>${st.total}</b> 次<br>同 一 日 只 记 一 次</div>
      ${isOwner() ? `<div class="list" id="cVList">${visitListHtml()}</div>
      <div class="tip">站 主 可 抹 去 任 一 条 题 名 · 再 点 一 次 才 确 认</div>`
      : `<div class="tip">签 到 之 后，名 字 刻 上 碑 面，并 盖 一 方 朱 印。</div>`}`;
    paintDelButtons();
    return;
  }

  if (cKind === 'board') {
    cBody.innerHTML = `
      <input id="cMsgName" type="text" maxlength="16"
        placeholder="题 名（必 填）" value="${escapeHtml(getName())}">
      <textarea id="cMsg" maxlength="200" placeholder="题 一 句，系 于 简 上"></textarea>
      <button class="seal" id="cPost" type="button">题 于 简</button>
      <div class="pager">
        <button id="cPrev" type="button">‹ 前 简</button>
        <span id="cPage">1 / 1</span>
        <button id="cNext" type="button">后 简 ›</button>
      </div>
      <div class="tip">长 留 言 分 作 数 简 · 翻 页 可 读 全 文${isOwner() ? ' · 站 主 可 删' : ''}</div>
      <div class="list" id="cList"><span class="tip">云 中 取 墨 …</span></div>`;
    renderDeskMessages();
    return;
  }

  /* ---------- 文稿：读卷 / 搜卷 / 新卷 / 修卷 / 删卷 ---------- */
  if (artMode !== 'view') { renderArtForm(); return; }

  const a = interior.article;
  const preview = a ? escapeHtml((a.body || []).join('').slice(0, 48)) : '';
  cBody.innerHTML = `
    <div class="art">
      <b>${a ? escapeHtml(a.title) : '卷 匣 尚 空'}</b><i>${a ? escapeHtml(a.date) : ''}</i>
      ${a ? `<p>${preview}…</p>` : '<p>可 于 案 头 新 增 一 卷。</p>'}
    </div>
    <div class="pager">
      <button id="cAPrev" type="button">‹ 展 前 卷</button>
      <span id="cAPage">${a ? interior.articleIndex + 1 : 0} / ${interior.articleCount}</span>
      <button id="cANext" type="button">展 后 卷 ›</button>
    </div>
    ${isOwner() ? `<div class="artbar">
      <button id="cANew" type="button">新 卷</button>
      <button id="cAEdit" type="button" ${a ? '' : 'disabled'}>修 卷</button>
      <button id="cADel" type="button" ${a ? '' : 'disabled'}>${artDeleteAsk ? '确 认 删 卷' : '删 卷'}</button>
    </div>` : ''}
    <input id="cAQuery" type="text" maxlength="20" placeholder="搜 卷 名 / 正 文" value="${escapeHtml(artQuery)}">
    <div class="list" id="cAList">${artListHtml(searchArticles(artQuery))}</div>
    <div class="tip">拖 动 卷 面 · 左 右 展 读 全 卷。此 处 只 管 文 稿；题 名 去 洞 府，留 言 去 听 涛 亭。</div>`;
}

/** §45 站主视角的题名簿：最近 8 条，可逐条抹去（云端走 owner_delete_row）。 */
function visitListHtml() {
  const list = visitStats().list.slice(0, 8);
  if (!list.length) return '<span class="tip">碑 上 尚 无 名</span>';
  return list.map((v, i) =>
    `<div class="it"><button class="del" type="button" data-del-visit="${i}">删</button>`
    + `<em>${escapeHtml(v.name)}</em><i>${fmtTime(v.at)}</i></div>`).join('');
}

function delKeyOf(btn) {
  return btn.dataset.delMsg != null
    ? { kind: 'msg', key: String(btn.dataset.delMsg) }
    : { kind: 'visit', key: String(btn.dataset.delVisit) };
}
function isAsking(kind, key) {
  return !!delAsk && delAsk.kind === kind && delAsk.key === key
    && Date.now() - delAsk.at < 3200;
}
/** 只改按钮文字，不整块重绘 —— 重绘会清掉用户正在写的留言正文。 */
function paintDelButtons() {
  document.querySelectorAll('#cBody .del').forEach(b => {
    const { kind, key } = delKeyOf(b);
    const ask = isAsking(kind, key);
    b.textContent = ask ? '确 认' : '删';
    b.classList.toggle('ask', ask);
  });
}

function artListHtml(list) {
  if (!list.length) {
    return `<span class="tip">${artQuery ? '没 有 找 到 相 关 卷 目' : '卷 匣 尚 空，可 新 增 一 卷'}</span>`;
  }
  return list.map(x =>
    `<div class="it" data-art="${escapeHtml(x.id)}"><em>${escapeHtml(x.title)}</em>`
    + `<i>${escapeHtml(x.date || '')}</i></div>`).join('');
}

/** 搜索只重绘列表：整块 cBody 重绘会让输入框失焦，打一个字就断。 */
function renderArtList() {
  const el = document.getElementById('cAList');
  if (!el) return;
  el.innerHTML = artListHtml(searchArticles(artQuery));
}

function renderArtForm() {
  // §44 双重保险：没有站主 token 就退回读卷态，表单根本不会出现
  if (!isOwner()) { artMode = 'view'; artDraft = null; renderDesk(); return; }
  const d = artDraft || { title: '', date: '', seal: '文', body: '' };
  const editing = artMode === 'edit';
  cHead.textContent = editing ? '修 卷 · 稿' : '新 卷 · 稿';
  cBody.innerHTML = `
    <div class="row2">
      <input id="cATitle" type="text" maxlength="12" placeholder="卷 名 ≤12 字" value="${escapeHtml(d.title || '')}">
      <input id="cADate" type="text" maxlength="16" placeholder="落 款（如 二〇二六年 冬）" value="${escapeHtml(d.date || '')}">
    </div>
    <input id="cASeal" type="text" maxlength="2" placeholder="朱 印（一 字）" value="${escapeHtml(d.seal || '文')}">
    <textarea id="cABody" maxlength="900" placeholder="正 文，空 行 分 段">${escapeHtml(d.body || '')}</textarea>
    <div class="artbar">
      <button class="seal" id="cASave" type="button">${editing ? '存 卷' : '立 卷'}</button>
      <button id="cACancel" type="button">取 消</button>
    </div>
    <div class="tip">每 段 ≤90 字、整 篇 ≤3 段；超 了 卷 面 要 收 卷。</div>`;
}

function saveArt() {
  if (!isOwner()) return;
  const title = (document.getElementById('cATitle')?.value || '').trim();
  const date  = (document.getElementById('cADate')?.value || '').trim();
  const seal  = (document.getElementById('cASeal')?.value || '').trim() || '文';
  const raw   = document.getElementById('cABody')?.value || '';
  const body  = raw.split(/\n+/).map(s => s.trim()).filter(Boolean);

  if (!title) { toast('卷 名 不 能 空'); return; }
  if (!body.length) { toast('正 文 不 能 空'); return; }

  let savedId = '';
  if (artMode === 'edit' && interior.article) {
    const r = updateArticle(interior.article.id, { title, date, seal, body });
    if (!r.ok) { toast('修 卷 失 败'); return; }
    savedId = r.item.id;
    toast('已 存 卷');
  } else {
    const r = addArticle({ title, date, seal, body });
    savedId = r.item.id;
    toast('已 立 新 卷');
  }

  const list = loadArticles();
  interior.setArticles(list);
  const idx = list.findIndex(x => x.id === savedId);
  interior.focusArticle(idx < 0 ? 0 : idx);
  artMode = 'view';
  artDraft = null;
  artQuery = '';
  artDeleteAsk = false;
  renderDesk();
}

function deleteArt() {
  if (!isOwner()) return;
  const a = interior.article;
  if (!a) return;
  if (!artDeleteAsk) { artDeleteAsk = true; renderDesk(); return; }
  const r = deleteArticle(a.id);
  interior.setArticles(r.list);
  interior.focusArticle(0);
  artMode = 'view';
  artDraft = null;
  artDeleteAsk = false;
  renderDesk();
  toast(r.list.length ? '已 删 卷' : '卷 匣 已 空');
}

function renderDeskMessages() {
  const listEl = document.getElementById('cList');
  const pageEl = document.getElementById('cPage');
  if (!listEl) return;
  const per = 6;
  const page = interior.page;
  const pages = interior.pages;
  const slice = msgs.slice(page * per, page * per + per);
  if (!slice.length) {
    listEl.innerHTML = '<span class="tip">竹 简 尚 空，可 题 第 一 句。</span>';
  } else {
    const owner = isOwner();
    listEl.innerHTML = slice.map((m, i) => {
      const del = owner
        ? `<button class="del" type="button" data-del-msg="${page * per + i}">删</button>` : '';
      return `<div class="it">${del}<em>${escapeHtml(m.name || '无名')}</em>`
        + `<i>${fmtTime(m.created_at)}</i><br>${escapeHtml(m.body)}</div>`;
    }).join('');
  }
  if (pageEl) pageEl.textContent = `${page + 1} / ${pages}`;
  if (msgsFailed) toast('云 端 未 通 · 已 读 本 地');
  paintDelButtons();
}

function onDeleteClick(btn) {
  const { kind, key } = delKeyOf(btn);
  if (isAsking(kind, key)) {
    delAsk = null;
    if (kind === 'msg') doDeleteMsg(Number(key));
    else doDeleteVisit(Number(key));
    return;
  }
  delAsk = { kind, key, at: Date.now() };
  paintDelButtons();
  setTimeout(() => {
    if (delAsk && delAsk.kind === kind && delAsk.key === key && Date.now() - delAsk.at >= 3200) {
      delAsk = null;
    }
    paintDelButtons();
  }, 3250);
}

async function doDeleteMsg(idx) {
  const item = msgs[idx];
  if (!item) return;
  const r = await deleteMessage(item);
  if (!r.ok) { toast('删 除 未 成 · 权 限 已 失'); return; }
  const res = await loadMessages();
  msgs = res.items;
  msgsFailed = res.failed;
  interior.setMessages(msgs, 0);
  renderDesk();
  toast('已 删 此 题');
}

async function doDeleteVisit(idx) {
  const v = visitStats().list[idx];
  if (!v) return;
  const r = await deleteVisit(v);
  if (!r.ok) { toast('删 除 未 成 · 权 限 已 失'); return; }
  interior.setVisits(visitStats());
  renderDesk();
  toast('已 抹 去 此 名');
}

function doSign() {
  const el = document.getElementById('cName');
  const name = (el?.value || '').trim();
  if (!name) { toast('先 题 名，再 钤 印'); return; }
  const r = signIn(name);
  renderWho();
  interior.setVisits(visitStats());
  renderDesk();
  toast(r.already ? `今 日 已 签 · ${name}` : `已 钤 印 · 第 ${r.total} 次 入 山`);
}

async function doPost() {
  const nameEl = document.getElementById('cMsgName');
  const el = document.getElementById('cMsg');
  const name = (nameEl?.value || '').trim();
  const text = (el?.value || '').trim();
  if (!name) { toast('留 言 须 先 题 名'); nameEl?.focus(); return; }
  if (!text) { toast('题 一 句 再 说'); return; }
  const btn = document.getElementById('cPost');
  if (btn) btn.disabled = true;
  const r = await postMessage(name, text);
  if (btn) btn.disabled = false;
  setName(name);
  renderWho();
  const res = await loadMessages();
  msgs = res.items;
  msgsFailed = res.failed;
  interior.setMessages(msgs, 0);
  renderDesk();
  toast(r.source === 'cloud' ? '已 题 于 云 端 竹 简' : '已 题 于 本 地 竹 简');
}

cBody.addEventListener('click', e => {
  const t = e.target;
  if (t.classList && t.classList.contains('del')) { onDeleteClick(t); return; }
  // 点别处即取消待确认；重绘类操作自己在末尾 paintDelButtons()
  if (delAsk) { delAsk = null; paintDelButtons(); }
  if (t.id === 'cSign') doSign();
  else if (t.id === 'cPost') doPost();
  else if (t.id === 'cPrev') { interior.nextPage(-1); renderDeskMessages(); }
  else if (t.id === 'cNext') { interior.nextPage(1); renderDeskMessages(); }
  else if (t.id === 'cAPrev') { artDeleteAsk = false; interior.nextArticle(-1); renderDesk(); }
  else if (t.id === 'cANext') { artDeleteAsk = false; interior.nextArticle(1); renderDesk(); }
  else if (t.id === 'cANew') {
    artMode = 'new';
    artDraft = { title: '', date: '', seal: '文', body: '' };
    artDeleteAsk = false;
    renderDesk();
  } else if (t.id === 'cAEdit') {
    const a = interior.article;
    if (a) {
      artMode = 'edit';
      artDraft = {
        title: a.title, date: a.date, seal: a.seal,
        body: (a.body || []).join('\n\n'),
      };
      artDeleteAsk = false;
      renderDesk();
    }
  } else if (t.id === 'cADel') deleteArt();
  else if (t.id === 'cASave') saveArt();
  else if (t.id === 'cACancel') {
    artMode = 'view'; artDraft = null; artDeleteAsk = false; renderDesk();
  } else {
    // 卷目点选：跳到那一卷
    const it = t.closest && t.closest('.it[data-art]');
    if (it) {
      const id = it.dataset.art;
      const list = loadArticles();
      const idx = list.findIndex(x => x.id === id);
      if (idx >= 0) {
        interior.setArticles(list);
        interior.focusArticle(idx);
        artDeleteAsk = false;
        renderDesk();
      }
    }
  }
});

cBody.addEventListener('input', e => {
  // 搜索只重绘列表，不重建整个案头笺 —— 否则每打一个字就失焦
  if (e.target.id === 'cAQuery') {
    artQuery = e.target.value;
    renderArtList();
  }
});

cBody.addEventListener('keydown', e => {
  if (e.key !== 'Enter') return;
  if (e.target.id === 'cName') { e.preventDefault(); doSign(); return; }
  if (e.target.id === 'cMsg' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); doPost(); return; }
  // 卷名 / 落款 / 朱印回车即存；正文是 textarea，回车要留给换段
  if (['cATitle', 'cADate', 'cASeal'].includes(e.target.id)) { e.preventDefault(); saveArt(); }
});

document.getElementById('cExit').addEventListener('click', () => leaveChamber());
window.addEventListener('keydown', e => {
  if (e.key !== 'Escape') return;
  if (menuHot) { closeBuildMenu(); return; }
  if (interior.active) leaveChamber();
  else if (nav.summitView) restoreView();
});

/* 室内拖拽：默认小幅环视；§29 手卷页若按在卷面上，改为横向拖卷展读。
   不是自由飞行 —— 屋子里没有「走出去」这回事。 */
let cDrag = null, cScrollDrag = false;
renderer.domElement.addEventListener('pointerdown', e => {
  if (!interior.active) return;
  cDrag = { x: e.clientX, y: e.clientY };
  const r = renderer.domElement.getBoundingClientRect();
  const nx = ((e.clientX - r.left) / r.width) * 2 - 1;
  const ny = -((e.clientY - r.top) / r.height) * 2 + 1;
  cScrollDrag = !!interior.beginScrollDrag?.(nx, ny);
});
window.addEventListener('pointermove', e => {
  if (!interior.active || !cDrag) return;
  const dx = e.clientX - cDrag.x, dy = e.clientY - cDrag.y;
  if (cScrollDrag) interior.dragScroll(dx);
  else interior.look(dx, dy);
  cDrag = { x: e.clientX, y: e.clientY };
});
window.addEventListener('pointerup', () => {
  cDrag = null; cScrollDrag = false;
  interior.endScrollDrag?.();
});

/* ---------- §26「在此处俯览」：视角定到被点的建筑 ----------
 * 原「临空俯瞰」把相机抬到天湖上空 360m 看全景，与具体建筑无关，已移除。
 * 现在相机落在「该建筑的后上方」，俯角对准它本身；复用 nav.summitView
 * 锁住 WASD（俯览时不让用户飞走），并保存原机位供 Esc / T 一键归位。
 * 机位换算沿用 applyFirstPose：camera = PATH.place(1) + freeOffset，
 * rotation = (pitch, followYaw + yaw, 0)，故 yaw 由视线反解。 */
const SUMMIT_BASE = PATH.place(1, 0);
let viewSaved = null;
let lastFocusHot = null;

function focusBuilding(h) {
  if (!h || !h.pos || state.stage !== 'open') return;
  const b = h.pos;
  if (!nav.summitView) {
    viewSaved = {
      off: nav.freeOffset.clone(), pitch: nav.pitch, yaw: nav.yaw,
      followYaw: nav.followYaw, fov: camera.fov,
    };
  }
  lastFocusHot = h;
  // 偏移按「贴着这座建筑」取，不飞到天湖那种全景高度
  const O = new THREE.Vector3(72, 98, 196);
  const want = b.clone().add(O);
  const baseY = PATH.y + nav.eyeH;
  nav.freeOffset.set(want.x - SUMMIT_BASE.x, want.y - baseY, want.z - SUMMIT_BASE.z);
  const d = b.clone().sub(want);                 // 视线方向 = -O
  nav.followYaw = 0;
  nav.yaw = Math.atan2(-d.x, -d.z);
  nav.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z));
  camera.fov = 50;
  camera.updateProjectionMatrix();
  nav.summitView = true;
  toast('在 此 处 俯 览 · ' + (h.name || '') + ' · Esc 归 位');
}

function restoreView() {
  if (!nav.summitView) return;
  if (viewSaved) {
    nav.freeOffset.copy(viewSaved.off);
    nav.pitch = viewSaved.pitch;
    nav.yaw = viewSaved.yaw;
    nav.followYaw = viewSaved.followYaw;
    camera.fov = viewSaved.fov;
    camera.updateProjectionMatrix();
  }
  nav.summitView = false;
  toast('已 归 位');
}

/** 兼容旧调试接口：不再有临空俯瞰，只做归位。 */
function toggleSummit() { restoreView(); }

/* ---------- 建筑热点：屏幕投影距离判定 ----------
 * 不用 Raycaster：远景建筑只有十几到几十像素，射线要求「正好点中几何」，
 * 手机上几乎不可能。屏幕 74px 内取最近的一个，才是可用的交互容差。 */
const _hv = new THREE.Vector3();
function pickHotspot(x, y) {
  if (state.stage !== 'open' || nav.locked || menuHot) return null;
  const r = renderer.domElement.getBoundingClientRect();
  let best = null, bestD = 74;
  for (const h of vista.hotspots || []) {
    _hv.copy(h.pos).project(camera);
    if (_hv.z > 1 || _hv.z < -1) continue;
    const sx = (_hv.x * 0.5 + 0.5) * r.width + r.left;
    const sy = (-_hv.y * 0.5 + 0.5) * r.height + r.top;
    const d = Math.hypot(sx - x, sy - y);
    if (d < bestD) { bestD = d; best = h; }
  }
  return best;
}

/* ---------- 移动端：虚拟摇杆 + 触控按钮 ----------
 * §32 旧判定 'ontouchstart' in window || navigator.maxTouchPoints > 0 太宽：
 * Windows 触屏笔记本、带触摸屏的桌面 Chrome 都会命中，于是 body.touch
 * 把左下角 #hud 操控板整块隐藏、只剩摇杆（用户：「之前的可操控面板不见了」）。
 * 改成「主输入是手指(pointer: coarse) 且机器上一根鼠标都没有
 * (any-pointer: fine 为假)」才算纯触屏；桌面一律走键盘 + 操控板布局。
 * 纯触屏下 #hud 仍显示（见 index.html §32），只是缩小并让摇杆上移避让。 */
const mm = window.matchMedia ? window.matchMedia.bind(window) : null;
const coarseOnly = !!mm && mm('(pointer: coarse)').matches
                         && !mm('(any-pointer: fine)').matches;
if (coarseOnly) {
  document.body.classList.add('touch');
  const stick = document.getElementById('stick');
  const knob = document.getElementById('knob');
  const R = 44;
  let sid = null;

  const setStick = (dx, dy) => {
    const l = Math.hypot(dx, dy) || 1;
    const k = l > R ? R / l : 1;
    const kx = dx * k, ky = dy * k;
    knob.style.transform = `translate(${kx}px,${ky}px)`;
    nav.touch.st = kx / R;
    nav.touch.f  = -ky / R;      // 屏幕上推 = 前进
  };
  const resetStick = () => {
    sid = null;
    nav.touch.f = nav.touch.st = 0;
    knob.style.transform = 'translate(0,0)';
  };

  stick.addEventListener('touchstart', e => {
    const t = e.changedTouches[0];
    sid = t.identifier;
    const r = stick.getBoundingClientRect();
    setStick(t.clientX - (r.left + r.width / 2), t.clientY - (r.top + r.height / 2));
    e.preventDefault();
  }, { passive: false });
  stick.addEventListener('touchmove', e => {
    const t = [...e.changedTouches].find(x => x.identifier === sid);
    if (!t) return;
    const r = stick.getBoundingClientRect();
    setStick(t.clientX - (r.left + r.width / 2), t.clientY - (r.top + r.height / 2));
    e.preventDefault();
  }, { passive: false });
  stick.addEventListener('touchend', resetStick);
  stick.addEventListener('touchcancel', resetStick);

  const hold = (id, on, off) => {
    const el = document.getElementById(id);
    el.addEventListener('touchstart', e => { on(); e.preventDefault(); }, { passive: false });
    el.addEventListener('touchend', off);
    el.addEventListener('touchcancel', off);
  };
  hold('mUp',   () => { nav.touch.vert = 1; },  () => { nav.touch.vert = 0; });
  hold('mDown', () => { nav.touch.vert = -1; }, () => { nav.touch.vert = 0; });

  document.getElementById('mThird').addEventListener('click', () => nav.toggleMode());
  // §26：移动端「俯瞰」改为从俯览位归位；俯览入口统一走建筑菜单
  document.getElementById('mSummit').addEventListener('click', () => restoreView());
  // 移动端：「刻名」直接进签到室（碑拓），不再是弹面板
  document.getElementById('mName').addEventListener('click', () => enterChamber('sign'));
}

/* ---------------- §33「重走云径」改为「回到竹林」 ----------------
 * 不再重播穿林动画：把路径、时空门与光芒一起收回去，回到 intro 起点。 */
document.getElementById('replay').addEventListener('click', () => {
  state.stage = 'intro';
  state.revealOn = false;
  hoverOn = false;
  entering = false;
  entryClock = performance.now() / 1000;   // §33 墙钟口径：不再有 entryT
  grove.setSteleHover(false);
  grove.setVisible(true);
  grove.setPathReveal(0);
  grove.setGate(0);
  grove.setFlare(0);
  grove.setFog(FOG_NEAR);
  nav.resetToIntro();
  veil.style.opacity = '0.26';
  subHint.textContent = '';
  hint.textContent = '点 击 石 碑 上 的 S 印 · 入 山';
});

/* ---------------- §34 截图定点（无头浏览器） ----------------
 * intro → 竹林无路径；path → 石径全显；gate → 石径 + 六芒星门；
 * flare → 门 + 光芒（?flare= 可定格在 0..1 任一刻）；open → 直接进主场景。 */
if (isShot) {
  if (shotStage === 'open') {
    nav.steerCamera('open');
    setOpenImmediate();
    // steerCamera('open') 会把 followYaw 设回 baseYaw(1)，这里再对齐一次终态
    nav.aimYaw = 0;
    nav.followYaw = 0;
    nav.yaw = 0;
    nav.applyFirstPose(0);
  } else {
    if (shotStage === 'path') {
      state.stage = 'path';
      grove.setPathReveal(1);
      grove.setGate(0);
      grove.setFlare(0);
    } else if (shotStage === 'gate') {
      state.stage = 'gate';
      grove.setPathReveal(1);
      grove.setGate(1);
      grove.setFlare(0);
    } else if (shotStage === 'flare') {
      state.stage = 'flare';
      grove.setPathReveal(1);
      grove.setGate(1);
      grove.setFlare(Math.max(0, Math.min(1, parseFloat(Q.get('flare') || '0.65'))));
    } else {
      state.stage = 'intro';
      grove.setPathReveal(0);
      grove.setGate(0);
      grove.setFlare(0);
    }
    veil.style.opacity = '0.24';
    grove.setFog(FOG_NEAR);
    vista.group.visible = false;
    hint.textContent = '点 击 石 碑 上 的 S 印 · 入 山';
    subHint.textContent = '';
  }
  if (Q.get('third') === '1') {
    nav.mode = 'third';
    grove.setVisible(false);
    nav.controls.enabled = true;
    nav.controls.target.set(0, 520, -80);
    camera.position.set(40, 735, 1910);
    camera.lookAt(nav.controls.target);
    nav.controls.update();
  }
}

/* ---------------- 自适应 ---------------- */
window.addEventListener('resize', () => {
  const w = window.innerWidth, h = window.innerHeight;
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
  grove.resize(w, h);              // §33 竹林独立相机同步宽高比
  renderer.setSize(w, h);
  post.setSize(w, h);
  interior.resize(w, h);
});

/* ---------------- 主循环 ---------------- */
const clock = new THREE.Clock();
let frames = 0, fpsAcc = 0, fps = 0;
const totalTris = vista.triangles + grove.triangles;

function tick() {
  // rawDt 是真实帧时长；dt 钳到 0.05 只给外景（导航 / 粒子都按「小步」积分才稳）。
  const rawDt = clock.getDelta();
  const dt = Math.min(rawDt, 0.05);
  const t = clock.getElapsedTime();

  if (Math.abs(hour - lastHour) > 0.001 || weather !== lastWeather || season !== lastSeason) {
    applyState(hour, weather, season);
    lastHour = hour; lastWeather = weather; lastSeason = season;
  }

  /* 室内：独立 scene / camera，外景整条链让位。 */
  if (interior.active) {
    interior.update(Math.min(rawDt, 0.25), t);
    post.render(interior.scene, interior.camera);
    requestAnimationFrame(tick);
    return;
  }

  /* §33 按阶段选场景：竹林三阶段渲染 grove.scene / grove.camera，
     进入主场景后才渲染 scene / camera —— 两个场景完全不混放。 */
  const inGrove = state.stage !== 'open';
  if (inGrove) {
    grove.update(t);                 // 风摆 / 落叶 / 门的旋转
    /* 入场进度按墙钟时间自行取时，不依赖 dt（详见 advanceEntry 注释）。 */
    if (!isShot) advanceEntry();    // 路径 → 门 → 掩卷换场
  } else {
    vista.update(t);
    if (!isShot) stormFlash(t);
    nav.update(dt, t);
  }

  post.render(inGrove ? grove.scene : scene, inGrove ? grove.camera : camera);

  frames++; fpsAcc += dt;
  if (fpsAcc > 0.5) { fps = Math.round(frames / fpsAcc); frames = 0; fpsAcc = 0; }
  stat.textContent = `${fps} fps`;   // §31 左上角只留 fps

  requestAnimationFrame(tick);
}

applyState(hour, weather, season);
lastHour = hour; lastWeather = weather; lastSeason = season;

if (!isShot) {
  veil.style.opacity = '0.26';
  grove.setFog(FOG_NEAR);
  grove.setPathReveal(0);          // §33 初始无路径
  grove.setGate(0);
  subHint.textContent = '';
}

/* ---------- §29 云端数据：启动后台同步，覆盖本地后重绘载体 ----------
 * 不 await、不阻塞首屏；未配置 / 断网 / 超时一律静默留本地版。
 * 三类数据各自独立，互不阻塞：articles（卷匣）/ visits（签到）/ messages（留言，
 * 后者本来就云端优先，这里只补一次启动重绘）。 */
function applyCloudData(kind) {
  if (kind === 'articles') {
    interior.setArticles(loadArticles());
    if (interior.active) renderChamber();
  } else if (kind === 'visits') {
    interior.setVisits(visitStats());
    if (interior.active) renderChamber();
  } else if (kind === 'messages') {
    loadMessages().then(r => {
      msgs = r.items || [];
      interior.setMessages(msgs, interior.page);
      if (interior.active) renderChamber();
    }).catch(() => {});
  }
}
syncArticles().then(r => { if (r?.changed) applyCloudData('articles'); }).catch(() => {});
syncVisits().then(r => { if (r?.changed) applyCloudData('visits'); }).catch(() => {});
window.addEventListener('xianxia:data', e => applyCloudData(e.detail?.kind));

// §44 门禁解锁 / 失效时重绘案头：解锁多出「新卷 / 修卷 / 删卷」与留言 / 题名的删除钮，
// 失效则收回。§45 解锁成功时放一段「剑鸣三响 · 朱印落定」。
window.addEventListener('xianxia:owner', e => {
  if (e.detail?.owner) authFx();
  if (interior.active) renderDesk();
});

tick();
// §43：主模块已就绪 —— 即使看门狗曾因 CDN 慢而误报 fail，也要把遮罩退干净
setTimeout(() => {
  const L = document.getElementById('loading');
  if (L) { L.classList.remove('fail'); L.classList.add('done'); }
}, 260);

/* 调试出口：供自动化读取阶段 / 定点截帧 */
window.__P1 = {
  state, nav, grove, vista, PATH, camera,
  interior, enterChamber, leaveChamber, activateHotspot,
  features: {
    getName, setName, loadMessages, postMessage, deleteMessage,
    signIn, visitStats, syncVisits, deleteVisit, dataMode,
    // 文稿卷匣的数据层（无头验证 / 批量导入用）
    articles: { loadArticles, addArticle, updateArticle, deleteArticle, searchArticles, syncArticles },
  },
  authFx,
  // §44 站主门禁（无头验证用；真实入口是「镇 山 古 剑」菜单上的 #...# 按键）
  owner: { isOwner, ownerCheck, ownerClear, armOwnerEntry, disarmOwnerEntry },
  toggleSummit, openPanel, pickHotspot, applyState,
  openBuildMenu, closeBuildMenu, focusBuilding, restoreView,
  get menuHot() { return menuHot; },
  get hour() { return hour; },
  get weather() { return weather; },
  get season() { return season; },
  debug: {
    begin: () => beginEntry(),
    // §33 无头验证：直接定格到路径 / 时空门阶段，或立刻换场
    path: (v = 1) => { state.stage = 'path'; grove.setPathReveal(v); grove.setGate(0); grove.setFlare(0); },
    gate: (v = 1) => { state.stage = 'gate'; grove.setPathReveal(1); grove.setGate(v); grove.setFlare(0); },
    flare: (v = 1) => { state.stage = 'flare'; grove.setPathReveal(1); grove.setGate(1); grove.setFlare(v); },
    enter: () => enterMain(),
    flash(v = 0.46) { flashEl.style.opacity = String(v); },
    // 无头截图：跳过掩卷转场，并让相机直接落位
    // （低帧率下定时 tween 走不完，截图会停在门口而不是展位前）
    chamber(kind = 'articles') { enterChamber(kind, true); interior.snap(); return interior.active; },
    // 展签切换同样直接落位，避免截到中途构图
    view(kind = 'articles') { interior.setKind(kind); interior.snap(); renderChamber(kind); return interior.kind; },
    leave() { leaveChamber(true); return interior.active; },
    // 无头验证建筑悬浮：stage=open 时 isShot 会屏蔽 pointermove，
    // 这里直接按 action 找到热点、算屏幕坐标、走同一条 setHot 链路。
    hot(action = 'board') {
      const h = (vista.hotspots || []).find(x => x.action === action);
      if (!h) return null;
      const v = h.pos.clone().project(camera);
      const sx = (v.x * 0.5 + 0.5) * innerWidth;
      const sy = (-v.y * 0.5 + 0.5) * innerHeight;
      setHot(h, sx, sy);
      return { name: h.name, action, sx: Math.round(sx), sy: Math.round(sy) };
    },
    unhot() { clearHot(); return true; },
    // §26 无头验证：直接按 action 打开建筑菜单 / 触发「在此处俯览」
    menu(action = 'articles') {
      const h = (vista.hotspots || []).find(x => x.action === action);
      if (!h) return null;
      const v = h.pos.clone().project(camera);
      const sx = (v.x * 0.5 + 0.5) * innerWidth;
      const sy = (-v.y * 0.5 + 0.5) * innerHeight;
      openBuildMenu(h, sx, sy);
      return { name: h.name, action, open: bMenu.classList.contains('on') };
    },
    overlook(action = 'articles') {
      const h = (vista.hotspots || []).find(x => x.action === action);
      if (!h) return null;
      closeBuildMenu(); focusBuilding(h);
      return { pitch: +nav.pitch.toFixed(3), yaw: +nav.yaw.toFixed(3), summitView: nav.summitView };
    },
    seek(wt) {
      nav.steerCamera('intro');
      nav.holdYaw = false;
      nav.auto = { t: wt, dur: WALK_DUR, s0: 0, freeze: true, onEnd: null };
      nav.update(0, 0);
    },
  },
};
