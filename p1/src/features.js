/*
 * 功能件（零依赖版）：刻名 / 留言板
 *
 * 原则：
 *  1) 没有任何配置也必须能用 —— 刻名与留言全部落 localStorage，
 *     离线、无账号、无网络都能跑通。
 *  2) 有配置就自动上云 —— 页面里存在
 *       window.XIANXIA_CLOUDBASE = { envId, accessKey }   （§42，优先）
 *     或旧的 window.XIANXIA_SUPABASE = { url, anonKey }  （§29，仍兼容）
 *     即启用 REST（表 messages：name / body / created_at）。
 *  3) §42 起所有 REST 统一走 cloud.js（cloudGet / cloudPost），
 *     不再自己拼 /rest/v1 路径 —— 否则换后端时这里会漏掉。
 *  4) 凭证绝不写进源码；不配就是本地版，功能不残缺。
 */

import {
  cloudConfig, cloudGet, cloudPost, cloudRpc, quiet, emitData,
} from './cloud.js';
import { ownerToken } from './owner.js';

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

function saveVisits(list) {
  try { localStorage.setItem(K_VISIT, JSON.stringify(list.slice(0, 120))); } catch { /* ignore */ }
}

/* 云端 INSERT 成功后把返回的自增 id 贴回本地那条记录 —— 没有 id 就没法删。
 * 本地 id 一律是字符串前缀 `l`，云端是 bigint，两者混存也不会撞。 */
function attachId(key, match, id) {
  if (id == null) return;
  try {
    const a = JSON.parse(localStorage.getItem(key) || '[]');
    if (!Array.isArray(a)) return;
    for (const v of a) {
      if (v.id == null && match(v)) { v.id = id; break; }
    }
    localStorage.setItem(key, JSON.stringify(a));
  } catch { /* ignore */ }
}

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
    const at = now.toISOString();
    all.unshift({ name, at });
    saveVisits(all);
    // §29 上云：只在新签到时推一条，重复签到不刷云端；失败静默。
    // §45 取回自增 id：站主在碑拓上要能删签到，没有 id 就无从定位那一行。
    if (cloudConfig()) {
      quiet(cloudPost('visits', [{ name, at }], 'return=representation').then(rows => {
        const id = Array.isArray(rows) && rows[0] ? rows[0].id : null;
        if (id != null) { attachId(K_VISIT, v => v.name === name && v.at === at, id); emitData('visits'); }
      }));
    }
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

/* ---------- §29 签到簿云端同步（云端 visits 表） ----------
 * 留言板本来就是「云端优先 + 失败回退」，签到簿补上同一条链路：
 * 启动拉云端 200 条，按「同名同日」与本地合并去重后写回，再通知重绘碑拓。
 * 本地 signIn 仍是同步即时生效，POST 只是后台补一条。 */
export async function syncVisits() {
  if (!cloudConfig()) return { source: 'local', changed: false };
  try {
    const rows = await cloudGet('visits', 'select=id,name,at&order=at.desc&limit=200');
    if (!Array.isArray(rows)) throw new Error('bad rows');
    const all = getVisits();
    const seen = new Set(all.map(v => v.name + '|' + String(v.at || '').slice(0, 10)));
    let added = 0;
    for (const r of rows) {
      const v = {
        id: r.id,
        name: String(r.name || '无名').slice(0, 16),
        at: r.at || new Date().toISOString(),
      };
      const k = v.name + '|' + String(v.at).slice(0, 10);
      if (!seen.has(k)) { all.push(v); seen.add(k); added++; }
    }
    // 已有记录补 id（本机签到早于云端返回 / 旧版本迁移）
    for (const v of all) {
      if (v.id != null) continue;
      const hit = rows.find(r => String(r.name || '') === v.name
        && String(r.at || '').slice(0, 10) === String(v.at || '').slice(0, 10));
      if (hit) v.id = hit.id;
    }
    if (added) {
      all.sort((a, b) => String(b.at).localeCompare(String(a.at)));
      saveVisits(all);
      emitData('visits');
    } else {
      saveVisits(all);
    }
    return { source: 'cloud', changed: added > 0, added };
  } catch {
    return { source: 'local', failed: true, changed: false };
  }
}

/**
 * 站主删除一条签到（§45）。
 * 云端有 id 走 owner_delete_row 特权函数；无 id（纯本地 / 尚未回填）只删本地。
 * @returns {Promise<{ok:boolean, source?:'cloud'|'local'}>}
 */
export async function deleteVisit(item) {
  if (!item) return { ok: false };
  const tok = ownerToken();
  let source = 'local';
  if (cloudConfig() && tok && item.id != null && Number.isFinite(Number(item.id))) {
    const r = await cloudRpc('owner_delete_row',
      { p_token: tok, p_table: 'visits', p_id: Number(item.id) });
    if (!r || !r.ok) return { ok: false };
    source = 'cloud';
  }
  const all = getVisits();
  const i = all.findIndex(v => (item.id != null && v.id != null && String(v.id) === String(item.id))
    || (v.name === item.name && String(v.at || '') === String(item.at || '')));
  if (i >= 0) { all.splice(i, 1); saveVisits(all); emitData('visits'); }
  return { ok: true, source };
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

function localDrop(item) {
  const all = localList();
  const i = all.findIndex(m => (item.id != null && String(m.id) === String(item.id))
    || (m.name === item.name && String(m.created_at || '') === String(item.created_at || '')));
  if (i >= 0) all.splice(i, 1);
  try { localStorage.setItem(K_MSG, JSON.stringify(all)); } catch { /* ignore */ }
  return all;
}

/** @returns {{source:'local'|'cloud', items:Array, failed?:boolean}} */
export async function loadMessages() {
  if (!cloudConfig()) return { source: 'local', items: localList() };
  try {
    // §42 统一走 cloud.js：CloudBase / Supabase 的基址与鉴权由 cloudConfig() 决定
    const items = await cloudGet(
      'messages', 'select=id,name,body,created_at&order=created_at.desc&limit=30');
    if (!Array.isArray(items)) throw new Error('bad rows');
    return { source: 'cloud', items: items.map(normalize) };
  } catch {
    // 云端失败不能把留言板变成空白：退回本地那份，并标记 failed
    return { source: 'local', items: localList(), failed: true };
  }
}

function normalize(m) {
  return {
    id: m?.id ?? null,
    name: String(m.name || '无名').slice(0, 16),
    body: String(m.body || '').slice(0, 200),
    created_at: m.created_at || new Date().toISOString(),
  };
}

/** @returns {{source:'local'|'cloud', failed?:boolean}} */
export async function postMessage(name, body) {
  const at = new Date().toISOString();
  const localId = 'l' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
  const item = normalize({ name, body, created_at: at, id: localId });
  if (!cloudConfig()) { localPush(item); return { source: 'local' }; }
  try {
    // §42 统一走 cloud.js；created_at 交给数据库默认值，与旧 REST 行为一致
    // §45 return=representation：取回自增 id，站主才能删这一条。
    const rows = await cloudPost('messages',
      [{ name: item.name, body: item.body }], 'return=representation');
    const id = Array.isArray(rows) && rows[0] ? rows[0].id : null;
    if (id != null) item.id = id;
    return { source: 'cloud', item };
  } catch {
    localPush(item);
    return { source: 'local', failed: true, item };
  }
}

/**
 * 站主删除一条留言（§45）。云端走 owner_delete_row，本地缓存同步清掉。
 * @returns {Promise<{ok:boolean, source?:'cloud'|'local'}>}
 */
export async function deleteMessage(item) {
  if (!item) return { ok: false };
  const tok = ownerToken();
  let source = 'local';
  if (cloudConfig() && tok && item.id != null && Number.isFinite(Number(item.id))) {
    const r = await cloudRpc('owner_delete_row',
      { p_token: tok, p_table: 'messages', p_id: Number(item.id) });
    if (!r || !r.ok) return { ok: false };
    source = 'cloud';
  }
  localDrop(item);
  return { ok: true, source };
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
