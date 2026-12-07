/*
 * 云端数据通道（Supabase REST）—— 遗留 #11
 *
 * 设计原则（沿用 features.js 一开始就定下的口径）：
 *   1) 不配置也能用：cloudConfig() 返回 null 时，所有请求直接短路，
 *      文章 / 签到 / 留言仍完整跑在 localStorage 上，功能不残缺。
 *   2) 配置了就自动上云：页面里存在
 *        window.XIANXIA_SUPABASE = { url, anonKey }
 *      即启用 REST。凭证只在 p1/supabase.config.js 这一处，不进任何源码。
 *   3) 云端只是「同步层」，不是「依赖」：所有云请求 fire-and-forget，
 *      失败、超时、断网一律静默吞掉，绝不让界面卡住或变空白。
 *
 * 三张表的建表语句见 docs/supabase.sql。
 */

const TIMEOUT = 4000;

/** @returns {{url:string,key:string}|null} */
export function cloudConfig() {
  const c = (typeof window !== 'undefined') ? window.XIANXIA_SUPABASE : null;
  if (!c || !c.url || !c.anonKey) return null;
  return {
    url: String(c.url).replace(/\/+$/, ''),
    key: String(c.anonKey),
  };
}

export function dataMode() { return cloudConfig() ? 'cloud' : 'local'; }

async function request(c, path, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(`${c.url}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: c.key,
        Authorization: `Bearer ${c.key}`,
        ...(init.headers || {}),
      },
      signal: ctrl.signal,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const txt = await r.text();
    return txt ? JSON.parse(txt) : null;
  } finally { clearTimeout(timer); }
}

/** @returns {Promise<Array|null>} null = 未配置 */
export function cloudGet(table, query = '') {
  const c = cloudConfig();
  if (!c) return Promise.resolve(null);
  return request(c, `${table}${query ? '?' + query : ''}`, { method: 'GET' });
}

/** upsert（rows 为空数组时直接跳过，不删云端数据） */
export function cloudPost(table, rows, prefer = 'return=minimal,resolution=merge-duplicates') {
  const c = cloudConfig();
  if (!c || !Array.isArray(rows) || !rows.length) return Promise.resolve(null);
  return request(c, table, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Prefer: prefer },
    body: JSON.stringify(rows),
  });
}

export function cloudPatch(table, query, patch) {
  const c = cloudConfig();
  if (!c) return Promise.resolve(null);
  return request(c, `${table}?${query}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json', Prefer: 'return=minimal' },
    body: JSON.stringify(patch),
  });
}

/** PostgREST 不允许无条件 DELETE，必须给过滤条件 */
export function cloudDelete(table, query) {
  const c = cloudConfig();
  if (!c || !query) return Promise.resolve(null);
  return request(c, `${table}?${query}`, {
    method: 'DELETE',
    headers: { Prefer: 'return=minimal' },
  });
}

/** fire-and-forget：云请求失败不影响本地功能 */
export function quiet(p) {
  Promise.resolve(p).catch(() => {});
  return p;
}

/** 云端拉回数据后通知 UI 重绘（main.js 监听） */
export function emitData(kind, extra = {}) {
  if (typeof window !== 'undefined' && window.dispatchEvent) {
    window.dispatchEvent(new CustomEvent('xianxia:data', { detail: { kind, ...extra } }));
  }
}
