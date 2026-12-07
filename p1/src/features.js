/*
 * 功能件（零依赖版）：刻名 / 留言板
 *
 * 原则：
 *  1) 没有任何配置也必须能用 —— 刻名与留言全部落 localStorage，
 *     离线、无账号、无网络都能跑通。
 *  2) 有配置就自动上云 —— 只要页面里存在：
 *       window.XIANXIA_SUPABASE = { url, anonKey }
 *     就改用 Supabase REST（表 messages：name / body / created_at）。
 *  3) 凭证绝不写进源码。要么在 index.html 里单独放一行配置，
 *     要么干脆不配 —— 不配就是本地版，功能不残缺。
 */

import {
  cloudConfig, cloudGet, cloudPost, quiet, emitData,
} from './cloud.js';

const K_NAME  = 'xianxia.name';
const K_MSG   = 'xianxia.messages';
const K_VISIT = 'xianxia.visits';     // 签到簿：{ name, at }[]，最新在前

export function getName() {
  try { return localStorage.getItem(K_NAME) || ''; } catch { return ''; }
}

export function setName(v) {
  const s = String(v || '').trim().slice(0, 16);
  try { localStorage.setItem(K_NAME, s); } catch { /* 隐私模式：静默 */ }
  return s;
}

/* ---------------- 签到簿 ----------------
 * 「签到」与「刻名」在体验上是两件事：
 *   刻名 = 在这个世界里有个名字（身份，改了就覆盖）；
 *   签到 = 今天来过（行迹，只增不改）。
 * 碑拓上要同时读得出「你是谁」和「来过几次」，所以分开存。
 * 同一天同名只记一条：否则刷新页面就等于刷签到，数字立刻失真。
 */
export function getVisits() {
  try {
    const a = JSON.parse(localStorage.getItem(K_VISIT) || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

const dayKey = d => {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

/**
 * 签到。空名不记（无名者可看不可签 —— 碑上不能出现一排「无名」）。
 * @returns {{ok:boolean, reason?:string, name:string, total:number, people:number, today:number}}
 */
export function signIn(rawName) {
  const name = String(rawName || '').trim().slice(0, 16);
  if (!name) return { ok: false, reason: 'empty', name: '', total: 0, people: 0, today: 0 };

  setName(name);
  const now = new Date();
  const today = dayKey(now);
  const all = getVisits();

  const dup = all.some(v => v.name === name && String(v.at || '').slice(0, 10) === today);
  if (!dup) {
    all.unshift({ name, at: now.toISOString() });
    try { localStorage.setItem(K_VISIT, JSON.stringify(all.slice(0, 120))); } catch { /* ignore */ }
    // §29 上云：只在新签到时推一条，重复签到不刷云端；失败静默
    if (cloudConfig()) quiet(cloudPost('visits', [{ name, at: now.toISOString() }]));
  }
  const list = getVisits();
  return {
    ok: true,
    name,
    total: list.length,
    people: new Set(list.map(v => v.name)).size,
    today: list.filter(v => String(v.at || '').slice(0, 10) === today).length,
    already: dup,
  };
}

/** 碑拓上要用的读数 */
export function visitStats() {
  const list = getVisits();
  return {
    list,
    total: list.length,
    people: new Set(list.map(v => v.name)).size,
  };
}

function cloud() {
  // §29 统一走 cloud.js 的配置读取（留言板原有 REST 逻辑不变）
  const c = cloudConfig();
  return c ? { url: c.url, anonKey: c.key } : null;
}

/* ---------- §29 签到簿云端同步（Supabase visits 表） ----------
 * 留言板本来就是「云端优先 + 失败回退」，签到簿补上同一条链路：
 * 启动拉云端 200 条，按「同名同日」与本地合并去重后写回，再通知重绘碑拓。
 * 本地 signIn 仍是同步即时生效，POST 只是后台补一条。 */
export async function syncVisits() {
  if (!cloudConfig()) return { source: 'local', changed: false };
  try {
    const rows = await cloudGet('visits', 'select=name,at&order=at.desc&limit=200');
    if (!Array.isArray(rows)) throw new Error('bad rows');
    const all = getVisits();
    const seen = new Set(all.map(v => v.name + '|' + String(v.at || '').slice(0, 10)));
    let added = 0;
    for (const r of rows) {
      const v = {
        name: String(r.name || '无名').slice(0, 16),
        at: r.at || new Date().toISOString(),
      };
      const k = v.name + '|' + String(v.at).slice(0, 10);
      if (!seen.has(k)) { all.push(v); seen.add(k); added++; }
    }
    if (added) {
      all.sort((a, b) => String(b.at).localeCompare(String(a.at)));
      try { localStorage.setItem(K_VISIT, JSON.stringify(all.slice(0, 120))); } catch { /* ignore */ }
      emitData('visits');
    }
    return { source: 'cloud', changed: added > 0, added };
  } catch {
    return { source: 'local', failed: true, changed: false };
  }
}

function localList() {
  try {
    const a = JSON.parse(localStorage.getItem(K_MSG) || '[]');
    return Array.isArray(a) ? a : [];
  } catch { return []; }
}

function localPush(item) {
  const all = localList();
  all.unshift(item);
  const out = all.slice(0, 60);
  try { localStorage.setItem(K_MSG, JSON.stringify(out)); } catch { /* ignore */ }
  return out;
}

/** @returns {{source:'local'|'cloud', items:Array, failed?:boolean}} */
export async function loadMessages() {
  const c = cloud();
  if (!c) return { source: 'local', items: localList() };
  try {
    const r = await fetch(
      `${c.url}/rest/v1/messages?select=name,body,created_at&order=created_at.desc&limit=30`,
      { headers: { apikey: c.anonKey, Authorization: `Bearer ${c.anonKey}` } },
    );
    if (!r.ok) throw new Error('http ' + r.status);
    const items = await r.json();
    return { source: 'cloud', items: items.map(normalize) };
  } catch {
    // 云端失败不能把留言板变成空白：退回本地那份，并标记 failed
    return { source: 'local', items: localList(), failed: true };
  }
}

function normalize(m) {
  return {
    name: String(m.name || '无名').slice(0, 16),
    body: String(m.body || '').slice(0, 200),
    created_at: m.created_at || new Date().toISOString(),
  };
}

/** @returns {{source:'local'|'cloud', failed?:boolean}} */
export async function postMessage(name, body) {
  const item = normalize({ name, body, created_at: new Date().toISOString() });
  const c = cloud();
  if (!c) { localPush(item); return { source: 'local' }; }
  try {
    const r = await fetch(`${c.url}/rest/v1/messages`, {
      method: 'POST',
      headers: {
        apikey: c.anonKey,
        Authorization: `Bearer ${c.anonKey}`,
        'Content-Type': 'application/json',
        Prefer: 'return=minimal',
      },
      body: JSON.stringify({ name: item.name, body: item.body }),
    });
    if (!r.ok) throw new Error('http ' + r.status);
    return { source: 'cloud' };
  } catch {
    localPush(item);
    return { source: 'local', failed: true };
  }
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}

export function fmtTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

/** 系统时间（带分钟小数）—— 首屏据此定晨昏，不用手填 */
export function systemHour() {
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
}
