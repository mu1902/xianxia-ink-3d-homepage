-- 仙侠 3D 主页 · 云端数据表（腾讯云 CloudBase / PostgreSQL）—— §42
-- 在 CloudBase PG 控制台 / 数据管理工具里整体执行。
-- 三张表与 docs/supabase.sql 完全同构（标准 PostgreSQL，可直接平移）：
--   articles 藏经阁文稿 / visits 洞府签到 / messages 听涛亭留言
-- 配置入口见 p1/cloudbase.config.js（envId + Publishable Key）。
--
-- ⚠️ 与 Supabase 版最大的差别是「权限」：
--    CloudBase 的 PostgREST 角色：Publishable Key -> anon，
--    登录态 access_token -> authenticated，API Key -> service_role。
--    Supabase 版用了 `for all to anon using(true) with check(true)`，
--    等于任何拿到公开 key 的人都能删光文稿和留言 —— 这里不再照搬。
--    （若控制台提示 role "anon" 不存在，请先在环境安全设置里开启匿名访问 /
--     创建 Publishable Key，角色由平台自动创建后再执行本文件。）
--
-- 默认策略（本文件）：
--    · 三表 anon 均可 SELECT（访客只读展示）
--    · messages / visits 允许 anon INSERT（公开留言 / 签到，跨设备同步的主功能）
--    · 三表均不允许 anon UPDATE / DELETE（RLS 启用后无 policy 即默认拒绝）
--    · articles 不开放匿名写 —— 文稿由主人在控制台 / 服务端维护
--
-- ⚠️ 对现有代码的影响（§44 已解决，保留说明以便理解来龙去脉）：
--    早期 p1/src/articles.js 的 pushAll() 会先 DELETE ord>=0 再整表 POST。
--    默认策略下这一步被 RLS 拒绝并静默失败，即「文稿编辑照常可用，但只在本机」。
--    §44 改为：站主在「镇 山 古 剑」菜单上输入门禁密码 -> 数据库函数
--    owner_check 校验并发 6 小时 token -> owner_push_articles(token, rows)
--    以 SECURITY DEFINER 代写 articles。anon 仍只有 SELECT，游客只读。
--    见迁移 cloudbase/migrations/20261208103551_owner_gate_articles.sql。
--    密码哈希不写在本文件，也不写进仓库（部署时单独植入 owner_secret）。
--    文件末尾的「可选：放宽」段落仍然不推荐启用。

-- 1) 文稿卷匣：body 是段落数组，ord 保证跨设备顺序一致
create table if not exists public.articles (
  id          text primary key,
  title       text not null default '',
  date        text not null default '',
  seal        text not null default '',
  body        jsonb not null default '[]'::jsonb,
  ord         integer not null default 0,
  updated_at  timestamptz not null default now()
);
create index if not exists articles_ord_idx on public.articles (ord);

-- 2) 签到簿：只增不改，同名同日由前端合并去重
create table if not exists public.visits (
  id          bigint generated always as identity primary key,
  name        text not null,
  at          timestamptz not null default now()
);
create index if not exists visits_at_idx on public.visits (at desc);

-- 3) 留言板：created_at 由数据库默认值生成，前端不传
create table if not exists public.messages (
  id          bigint generated always as identity primary key,
  name        text not null,
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists messages_created_idx on public.messages (created_at desc);

-- ---- 表级授权：PostgREST 必须先有 GRANT 才放行 ----
grant select on public.articles, public.visits, public.messages to anon;
grant insert on public.visits, public.messages to anon;
grant usage, select on all sequences in schema public to anon;

-- ---- RLS：按动作拆分 policy，没写的动作默认拒绝 ----
alter table public.articles enable row level security;
alter table public.visits   enable row level security;
alter table public.messages enable row level security;

drop policy if exists articles_anon_read on public.articles;
create policy articles_anon_read on public.articles
  for select to anon using (true);

drop policy if exists visits_anon_read on public.visits;
create policy visits_anon_read on public.visits
  for select to anon using (true);

-- 只放行追加，且长度与前端 normalize() 的截断一致，防灌水
drop policy if exists visits_anon_insert on public.visits;
create policy visits_anon_insert on public.visits
  for insert to anon
  with check (length(name) between 1 and 16);

drop policy if exists messages_anon_read on public.messages;
create policy messages_anon_read on public.messages
  for select to anon using (true);

drop policy if exists messages_anon_insert on public.messages;
create policy messages_anon_insert on public.messages
  for insert to anon
  with check (length(name) <= 16 and length(body) <= 200);

-- ---- §45 站主删除留言 / 签到（函数不在这里建）----
-- anon 依旧没有 messages / visits 的 DELETE 权限。站主解锁后，前端走
-- POST /rpc/owner_delete_row {p_token, p_table, p_id}，由 SECURITY DEFINER
-- 函数先验 6h token、再按白名单表名删单行；见迁移
-- cloudbase/migrations/20261208112000_owner_delete_rows.sql。
-- 前端 POST 用 Prefer: return=representation 取回自增 id，本地记录才删得掉。

-- ---- 可选：放宽 articles 写权限（默认注释，明确知情后再启用）----
-- 放开后任何人都能清空 / 覆写全部文稿，仅建议在私有环境或已接入认证时启用。
-- grant insert, update, delete on public.articles to anon;
-- drop policy if exists articles_anon_write on public.articles;
-- create policy articles_anon_write on public.articles
--   for all to anon using (true) with check (true);
