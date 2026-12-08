/*
 * 认证成功的动效：「剑鸣三响 · 音波荡开」
 *
 * 为什么不是钟：古钟要「看得见的钟」，就得凭空多出一个不属于这座山的物件；
 * 而「镇 山 古 剑」本身就是入口，让剑自己响，比搬一口钟更贴题。
 * 于是三层叠加，全部是代码生成、不加载任何素材：
 *
 *   ① 剑光：一道竖光从剑身荡开 → 横向扫过全屏，青白冷光，一闪即逝；
 *   ② 三响：三圈近场光晕 + 三下铜磬（WebAudio 实时合成泛音，无音频文件），
 *           每次同步给画布一记轻微震屏 —— 「震三下」是听觉与视觉同时给的；
 *   ③ 音波（§47）：每一响带出 3 圈几乎透明的同心薄环，共 9 圈，
 *           以不同延迟向外匀速荡到画面边缘，越远越淡 ——
 *           这是「声音在空气里散开」，不是实体物件，故不做钟、不做印。
 *           收尾只留一行不含「主」的小字「山 门 已 开」点明认证通过。
 *
 * 全流程只读 DOM + WebAudio，不碰 three.js，不改变任何渲染状态；
 * 没有 AudioContext（无头 / 用户禁声）时静默只放画面，不会报错。
 */

let root = null;
let ctx = null;
let timer = 0;

/**
 * 音频上下文必须由用户手势创建。剑菜单是点击打开的 ——
 * 在那里调一次 primeAudio()，等密码校验回来（异步）再发声就不会被浏览器拦。
 */
export function primeAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume().catch(() => {}); return; }
  const C = window.AudioContext || window.webkitAudioContext;
  if (!C) return;
  try { ctx = new C(); } catch { ctx = null; }
}

/* 一记铜磬：基频 196Hz + 四个泛音，指数衰减，越高的泛音越短 —— 金属味就在这。 */
function strike(delay, gain) {
  if (!ctx) return;
  const now = ctx.currentTime + delay;
  const partials = [196, 392.4, 588.6, 784.9, 1175.2];
  partials.forEach((f, i) => {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    const amp = gain / (1 + i * 1.05);
    const tail = 2.1 + i * 0.22;
    g.gain.setValueAtTime(0.0001, now);
    g.gain.exponentialRampToValueAtTime(Math.max(amp, 0.0002), now + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, now + tail);
    o.connect(g); g.connect(ctx.destination);
    o.start(now); o.stop(now + tail + 0.1);
  });
}

function ensure() {
  if (root) return root;
  root = document.createElement('div');
  root.id = 'authfx';
  root.innerHTML = `
    <div class="fx-flash"></div>
    <div class="fx-sweep"></div>
    <div class="fx-sword"></div>
    <div class="fx-rings"><i></i><i></i><i></i></div>
    <div class="fx-waves">${'<i></i>'.repeat(9)}</div>
    <div class="fx-word">山 门 已 开</div>`;
  document.body.appendChild(root);
  return root;
}

/** 播放一次认证动效。重复调用会重启动画（不会叠加多层）。 */
export function authFx() {
  const r = ensure();
  const canvas = document.querySelector('canvas');

  r.classList.remove('on');
  if (canvas) canvas.classList.remove('authshake');
  // 强制重排：不这么做，同一个元素上的动画不会重头播
  void r.offsetWidth;

  r.classList.add('on');
  if (canvas) canvas.classList.add('authshake');

  primeAudio();
  if (ctx) {
    // 三响：0 / 0.42 / 0.86 秒，一响比一响轻，像钟声远去
    strike(0, 0.085);
    strike(0.42, 0.062);
    strike(0.86, 0.045);
  }

  clearTimeout(timer);
  timer = setTimeout(() => {
    r.classList.remove('on');
    if (canvas) canvas.classList.remove('authshake');
  }, 3200);
}
