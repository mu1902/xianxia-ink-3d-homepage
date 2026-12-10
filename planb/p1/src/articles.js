/*
 * 文稿数据（「我的文章」展项）
 *
 * 这里放的是**示例文稿**，用来把「手卷」这条展陈链路跑通 ——
 * 换上自己的文章只需要改这个文件，或在页面里先定义：
 *
 *   window.XIANXIA_ARTICLES = [
 *     { id:'m1', title:'标题', date:'2026-11-26', seal:'印', body:['第一段','第二段'] },
 *   ];
 *
 * 字段约定：
 *   title  卷首大题（建议 2~6 字，竖排一行放得下）
 *   date   落款日期，原样显示
 *   seal   落款朱印里的字（1 字最好，2 字也放得下）
 *   body   段落数组；每段建议 ≤ 90 字，整篇 ≤ 3 段 ——
 *          卷面一屏约 8 列 × 18 字，超了要「收卷」，不如一开始就写短
 *
 * 可选：接 Supabase 表 articles（title/date/seal/body jsonb），
 * 未配置凭证时静默用本地这份，不阻塞任何功能。
 */

import {
  cloudConfig, cloudGet, cloudRpc, quiet, emitData,
} from './cloud.js';
import { ownerToken } from './owner.js';

const K_ARTICLES = 'xianxia.articles';

export const DEFAULT_ARTICLES = [
  {
    id: 'm1',
    title: '山居初记',
    date: '二〇二六年 秋',
    seal: '山',
    body: [
      '自竹径入山，行数百步，闻水声而不见水。石隙一开，群山忽至，云在其下，如覆絮。',
      '主峰之顶有湖，湖心一树，四时异色。居山者不言山高，只言云深 —— 盖高可量，深不可量也。',
    ],
  },
  {
    id: 'm2',
    title: '读画记',
    date: '二〇二六年 秋',
    seal: '墨',
    body: [
      '看山水画，先看它不画什么。满纸皆山者，多是地图；留白处能呼吸的，才是画。',
      '墨分五色，其实是水在说话。笔不到处，意到；墨不浓处，气生。此语可移而论事。',
    ],
  },
  {
    id: 'm3',
    title: '观市如观山',
    date: '二〇二六年 冬',
    seal: '观',
    body: [
      '山有远势，市有远势。近看一日之涨跌，如近看一石之纹理，愈看愈乱；退百步，脊脉自见。',
      '雾起时不必急于辨峰。等风来，山自己会显形 —— 等，也是一种研究。',
    ],
  },
  {
    id: 'm4',
    title: '岁末札记',
    date: '二〇二六年 冬',
    seal: '岁',
    body: [
      '春看花，夏听瀑，秋扫叶，冬拥炉。山中四时，皆有事可做，无一日是闲的。',
      '一年将尽，把未读完的卷收起来，把未走完的路记下来。留一点未完成，明年才有地方去。',
    ],
  },
];

function normalize(a, i) {
  const body = Array.isArray(a?.body)
    ? a.body.map(x => String(x || '').trim()).filter(Boolean).slice(0, 6)
    : [String(a?.body || '').trim()].filter(Boolean);
  return {
    id: String(a?.id || `m${i + 1}`),
    title: String(a?.title || '无 题').slice(0, 12),
    date: String(a?.date || '').slice(0, 24),
    seal: String(a?.seal || '文').slice(0, 2),
    body,
  };
}

/* ---------- 增删查改（localStorage 持久化） ----------
 * 读优先顺序改成「本地 > window 种子 > 内置示例」，并且**空数组也算有效数据**：
 * 旧版 `if (saved.length)` 会让「删掉最后一卷」回退成示例，删了又长出来。
 * 首次访问（没有本地键）时把种子写回本地，之后 add/update/delete 才有稳定落点。
 */

function readLocal() {
  try {
    const raw = localStorage.getItem(K_ARTICLES);
    if (raw === null) return null;
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(normalize) : null;
  } catch { return null; }
}

function writeLocal(list) {
  try { localStorage.setItem(K_ARTICLES, JSON.stringify(list)); } catch { /* 隐私模式 */ }
}

/** 同步取文稿：本地 > window 种子 > 内置示例 */
export function loadArticles() {
  const local = readLocal();
  if (local) return local;                 // [] 也是合法值，不回退
  const w = typeof window !== 'undefined' ? window.XIANXIA_ARTICLES : null;
  const seed = Array.isArray(w) && w.length ? w : DEFAULT_ARTICLES;
  const list = seed.map(normalize);
  writeLocal(list);
  return list;
}

/** 整体覆盖写入（外部批量导入用）。返回规范化后的列表。 */
export function saveArticles(list) {
  const norm = (Array.isArray(list) ? list : []).map(normalize);
  writeLocal(norm);
  pushAll(norm);                       // §29 云端同步
  return norm;
}

export function getArticle(id) {
  return loadArticles().find(a => a.id === id) || null;
}

/** 新卷 id：时间戳 + 随机尾巴，避免同毫秒连续新增撞号。 */
function newId() {
  return 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
}

/** 新增：放在卷首（最新一卷展开时先看到）。 */
export function addArticle(a = {}) {
  const list = loadArticles();
  const item = normalize({ ...a, id: a.id || newId() }, list.length);
  list.unshift(item);
  writeLocal(list);
  pushAll(list);                       // §29 云端同步
  return { item, list };
}

/** 修改：按 id 替换，patch 里未给的字段保留原值。 */
export function updateArticle(id, patch = {}) {
  const list = loadArticles();
  const i = list.findIndex(a => a.id === id);
  if (i < 0) return { ok: false, item: null, list };
  list[i] = normalize({ ...list[i], ...patch, id }, i);
  writeLocal(list);
  pushAll(list);                       // §29 云端同步
  return { ok: true, item: list[i], list };
}

/** 删除：允许删到空（空卷匣由 interior 画「卷匣尚空」占位）。 */
export function deleteArticle(id) {
  const list = loadArticles().filter(a => a.id !== id);
  writeLocal(list);
  pushAll(list);                       // §29 云端同步（删到空也同步）
  return { ok: true, list };
}

/** 恢复内置示例（设置里「重置卷匣」用）。 */
export function resetArticles() {
  const list = DEFAULT_ARTICLES.map(normalize);
  writeLocal(list);
  pushAll(list);                       // §29 云端同步
  return list;
}

/** 查：按卷名 / 落款 / 正文过滤。空串返回全部。 */
export function searchArticles(q) {
  const s = String(q || '').trim();
  const list = loadArticles();
  if (!s) return list;
  return list.filter(a =>
    a.title.includes(s) || a.date.includes(s) || a.body.join('').includes(s));
}

/* ---------- §29 / §44 云端同步（CloudBase articles 表） ----------
 * 对外 API 全部保持同步返回（interior.js / main.js 依赖这一点），
 * 云端只做两件事：
 *   · 启动拉取：云端有数据 → 覆盖本地 + 通知重绘（游客也能读到站主的文稿）。
 *   · 写后推送：只有拿到站主 token 才推，且走 owner_push_articles 特权函数。
 *
 * §44 变更：以前是「DELETE 全表 + 整表 POST」，anon 没有写权限，必然 401 并静默
 * 失败 —— 也就是「编辑只在本机」。现在改为：未解锁 = 不推（游客本来就没有编辑
 * 入口）；已解锁 = 调库内 SECURITY DEFINER 函数代写，anon 的表权限仍然只有 SELECT。
 * 多设备同时编辑以「最后一次写入」为准 —— 个人主页的最终一致性取舍。 */

function toRow(a, i) {
  return {
    id: a.id, title: a.title, date: a.date, seal: a.seal,
    body: a.body, ord: i, updated_at: new Date().toISOString(),
  };
}

let pushSeq = Promise.resolve();
function pushAll(list) {
  if (!cloudConfig()) return;
  const tok = ownerToken();
  if (!tok) return;                    // 未解锁：只写本机，不发请求
  // 串行化：连续快速增改删不会让两次整表替换交错成脏数据
  pushSeq = pushSeq.then(async () => {
    const r = await cloudRpc('owner_push_articles', {
      p_token: tok,
      p_rows: list.map(toRow),
    });
    if (!r || !r.ok) throw new Error('push rejected');
  }).catch(() => {});
  quiet(pushSeq);
}

/**
 * 启动时后台拉一次云端。不 await，不阻塞首屏。
 * @returns {Promise<{source:string, changed:boolean, failed?:boolean, count?:number}>}
 */
export async function syncArticles() {
  if (!cloudConfig()) return { source: 'local', changed: false };
  try {
    const rows = await cloudGet('articles', 'select=id,title,date,seal,body,ord&order=ord.asc');
    if (!Array.isArray(rows)) throw new Error('bad rows');
    if (rows.length) {
      const list = rows.map((r, i) => normalize({ ...r, id: r.id }, i));
      writeLocal(list);
      emitData('articles', { source: 'cloud' });
      return { source: 'cloud', changed: true, count: list.length };
    }
    // 空表 = 尚未初始化。只有站主能初始化（游客没有写权限，硬推只会 401）
    if (ownerToken()) pushAll(loadArticles());
    return { source: 'cloud', changed: false };
  } catch {
    return { source: 'local', failed: true, changed: false };
  }
}
