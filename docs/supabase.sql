-- 仙侠 3D 主页 · 云端数据表（Supabase / PostgreSQL）
-- 在 Supabase SQL Editor 里整体执行即可。三张表分别对应：
--   藏经阁文稿 articles / 洞府签到 visits / 听涛亭留言 messages
-- 配置入口见 p1/supabase.config.js。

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

-- 3) 留言板（features.js 一开始就按这个结构预留了 REST 读写）
create table if not exists public.messages (
  id          bigint generated always as identity primary key,
  name        text not null,
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists messages_created_idx on public.messages (created_at desc);

-- 权限：个人主页按公开留言板处理，anon 可读可写。
-- 若只想公开展示、禁止陌生人写入，删掉下面三条 policy 里的
-- insert / update / delete 分支（改成 for select）即可。
grant select, insert, update, delete
  on public.articles, public.visits, public.messages to anon;
grant usage, select on all sequences in schema public to anon;

alter table public.articles enable row level security;
alter table public.visits   enable row level security;
alter table public.messages enable row level security;

drop policy if exists articles_anon_all on public.articles;
create policy articles_anon_all on public.articles
  for all to anon using (true) with check (true);

drop policy if exists visits_anon_all on public.visits;
create policy visits_anon_all on public.visits
  for all to anon using (true) with check (true);

drop policy if exists messages_anon_all on public.messages;
create policy messages_anon_all on public.messages
  for all to anon using (true) with check (true);
