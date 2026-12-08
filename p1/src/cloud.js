/*
 * 云端数据通道（PostgREST 双后端：腾讯云 CloudBase / Supabase）—— §29 + §42
 *
 * 设计原则（沿用 features.js 一开始就定下的口径）：
 *   1) 不配置也能用：cloudConfig() 返回 null 时，所有请求直接短路，
 *      文章 / 签到 / 留言仍完整跑在 localStorage 上，功能不残缺。
 *   2) 配置了就自动上云：页面里存在以下任一配置即启用 REST（CloudBase 优先）：
 *        window.XIANXIA_CLOUDBASE = { envId, accessKey, dataApiBase? }
 *        window.XIANXIA_SUPABASE  = { url, anonKey }        （§29 旧版，仍兼容）
 *      凭证只在 p1/cloudbase.config.js / p1/supabase.config.js，不进任何源码。
 *   3) 云端只是「同步层」，不是「依赖」：所有云请求 fire-and-forget，
 *      失败、超时、断网一律静默吞掉，绝不让界面卡住或变空白。
 *
 * 两个后端的 Data API 都是 PostgREST，只有「基址」与「鉴权头」不同：
 *   CloudBase : https://{envId}.api.tcloudbasegateway.com/v1/rdb/rest/{table}
 *               Authorization: Bearer <Publishable Key>        （anon 角色）
 *   Supabase  : {url}/rest/v1/{table}
 *               apikey + Authorization: Bearer <anon key>
 * 所以 cloudGet / cloudPost / cloudPatch / cloudDelete 四个函数完全不用改，
 * 上层 articles.js / features.js 的调用形状也保持不变。
 *
 * 建表语句：CloudBase 见 docs/cloudbase.sql，Supabase 见 docs/supabase.sql。
 */

const TIMEOUT = 4000;

/**
 * 统一配置：CloudBase 优先 → 旧 Supabase 兜底 → 都没有返回 null（纯本地版）。
 * @returns {{base:string, key:string, kind:'cloudbase'|'supabase', headers:Object}|null}
 */
export function cloudConfig() {
  if (typeof window === 'undefined') return null;

  const cb = window.XIANXIA_CLOUDBASE;
  if (cb && cb.envId && cb.accessKey) {
    const env = String(cb.envId).trim();
    const key = String(cb.accessKey);
    const base = String(cb.dataApiBase || '').trim().replace(/\/+$/, '')
      || `https://${env}.api.tcloudbasegateway.com/v1/rdb/rest`;
    return {
      base,
      key,
      kind: 'cloudbase',
      headers: { Authorization: `Bearer ${key}` },
    };
  }

  const sb = window.XIANXIA_SUPABASE;
  if (sb && sb.url && sb.anonKey) {
    const key = String(sb.anonKey);
    return {
      base: String(sb.url).replace(/\/+$/, '') + '/rest/v1',
      key,
      kind: 'supabase',
      headers: { apikey: key, Authorization: `Bearer ${key}` },
    };
  }

  return null;
}

/** 'cloud' = 已配置云端；'local' = 纯本地。返回值保持与 §29 一致，便于无头验证。 */
export function dataMode() { return cloudConfig() ? 'cloud' : 'local'; }

/** 调试用：当前后端类型，未配置返回 null */
export function cloudKind() { const c = cloudConfig(); return c ? c.kind : null; }

async function request(c, path, init = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT);
  try {
    const r = await fetch(`${c.base}/${path}`, {
      ...init,
      headers: {
        ...c.headers,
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

/**
 * 调 PostgREST 函数（RPC）：POST {base}/rpc/{fn}，body 即函数入参。
 * §44 站主门禁用它：owner_check / owner_push_articles 都在库内执行，
 * anon 只被授予 EXECUTE，没有任何表写权限。
 * 失败返回 null（不抛错），调用方按 null 判断即可。
 */
export function cloudRpc(fn, args = {}) {
  const c = cloudConfig();
  if (!c || !fn) return Promise.resolve(null);
  return request(c, `rpc/${fn}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(args || {}),
  }).catch(() => null);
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
