/*
 * 站主门禁（§44）
 *
 * 目的：文稿只有站主能增删改，游客只读；而密码**不出现在任何源码里**。
 *
 * 做法：
 *   1) 在「镇 山 古 剑」的小菜单打开期间，后台监听按键：
 *      遇到第一个 # 开始收集，再遇 # 结束 -> 把这一串交给数据库函数
 *      owner_check 校验。全程没有输入框、没有提示、没有 toast。
 *
 * §46 输入状态机（用户逐条确认的四条规格，改动前先对照这里）：
 *   IDLE        菜单未开 —— 监听根本没挂，敲任何字符都与门禁无关。
 *   ARMED       已点开「镇 山 古 剑」小笺、等起始 # —— 任意字符照常输入页面，
 *               不记录、不拦截；只有第一个 # 才切到 COLLECTING（该 # 被吞掉，不回显）。
 *   COLLECTING  逐字符收进 buf（可退格改），第二个 # 立即提交校验并回到 ARMED。
 *   SUBMITTED   校验结果不改变状态：失败也一律静默、buf 清空，
 *               **必须重新输入一个 # 才能再试**，不会连着吃后面的字符。
 *   DISARM      关闭剑菜单（ESC / 点空白 / 进屋 / 换成别的建筑）→ 卸监听 + 清空 buf，
 *               半途没收完的残串一并作废，回 IDLE。
 *   # 是唯一分隔符，密码本身不能含 #；中途误按 # 会提前提交而失败，
 *   按「失败后重新输入 #」的规矩再来一遍即可。
 *
 *   2) 库里只存 sha256(salt + 密码)，校验在 PostgreSQL 里做，
 *      F12 翻源码也拿不到密码或哈希。
 *   3) 通过后返回一个 6 小时 token，只放 sessionStorage（不存密码）；
 *      写文稿走 owner_push_articles(token, rows) 特权函数，
 *      anon 仍然没有任何 articles 表写权限。
 *
 * 失败一律静默：错密码、被限流、断网，界面毫无反应 —— 这也是隐蔽性的一部分。
 */

import { cloudConfig, cloudRpc } from './cloud.js';

const K = 'xianxia.owner';
const MAX_LEN = 40;

let token = '';
let exp = 0;
let armed = false;
let collecting = false;
let buf = '';

function load() {
  try {
    const raw = sessionStorage.getItem(K);
    if (!raw) return;
    const o = JSON.parse(raw);
    if (o && o.t && o.e && Number(o.e) * 1000 > Date.now()) {
      token = String(o.t);
      exp = Number(o.e);
    } else {
      sessionStorage.removeItem(K);
    }
  } catch { /* 隐私模式 / 无 sessionStorage */ }
}

function save() {
  try {
    if (token) sessionStorage.setItem(K, JSON.stringify({ t: token, e: exp }));
    else sessionStorage.removeItem(K);
  } catch { /* 隐私模式 */ }
}

load();

/** 是否已解锁（token 未过期） */
export function isOwner() { return !!token && exp * 1000 > Date.now(); }

/** 供 articles.js 推送时使用；未解锁返回空串 */
export function ownerToken() { return isOwner() ? token : ''; }

function fire() {
  if (typeof window !== 'undefined' && window.dispatchEvent) {
    window.dispatchEvent(new CustomEvent('xianxia:owner', { detail: { owner: isOwner() } }));
  }
}

/** 主动收起权限（关标签页即失效；调试里也可用） */
export function ownerClear() {
  token = ''; exp = 0; collecting = false; buf = ''; save(); fire();
}

/**
 * 校验密码。返回 {ok, locked?, offline?}
 * 注意：这里只发用户手输的明文，HTTPS 内传输；不落任何存储。
 */
export async function ownerCheck(pass) {
  const p = String(pass || '');
  if (!p) return { ok: false };
  if (!cloudConfig()) return { ok: false, offline: true };
  const r = await cloudRpc('owner_check', { pass: p });
  if (r && r.ok && r.token) {
    token = String(r.token);
    exp = Number(r.exp) || Math.floor(Date.now() / 1000) + 6 * 3600;
    save();
    fire();
    return { ok: true };
  }
  return { ok: false, locked: !!(r && r.locked) };
}

/* ---------- 按键采集：只在剑菜单打开期间生效（§46 状态机见文件头） ---------- */
function onKey(e) {
  if (!armed) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;

  if (e.key === '#') {
    if (!collecting) {
      // ARMED -> COLLECTING：起始符之前的任何字符都没被记录，这里从空串起算
      collecting = true;
      buf = '';
    } else {
      // COLLECTING -> ARMED：提交后立刻清空，失败重试必须重新按一个 #
      collecting = false;
      const p = buf;
      buf = '';
      ownerCheck(p).catch(() => {});   // fire-and-forget，失败完全静默
    }
    e.preventDefault();                 // 两个 # 都不回显到页面
    return;
  }

  if (!collecting) return;              // ARMED：任意字符照常输入，不记录、不拦截

  // §46：打错一个字可以退格改，不必整串重来；其余控制键不进 buf，也不拦截
  if (e.key === 'Backspace') {
    buf = buf.slice(0, -1);
    e.preventDefault();
    return;
  }

  if (e.key && e.key.length === 1) {
    buf += e.key;
    if (buf.length > MAX_LEN) { collecting = false; buf = ''; }
    e.preventDefault();
  }
}

export function armOwnerEntry() {
  if (armed) return;
  armed = true;
  window.addEventListener('keydown', onKey, true);
}

export function disarmOwnerEntry() {
  armed = false;
  collecting = false;
  buf = '';
  window.removeEventListener('keydown', onKey, true);
}
