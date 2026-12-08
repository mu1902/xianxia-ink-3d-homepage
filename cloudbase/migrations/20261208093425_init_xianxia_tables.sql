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

create table if not exists public.visits (
  id          bigint generated always as identity primary key,
  name        text not null,
  at          timestamptz not null default now()
);
create index if not exists visits_at_idx on public.visits (at desc);

create table if not exists public.messages (
  id          bigint generated always as identity primary key,
  name        text not null,
  body        text not null,
  created_at  timestamptz not null default now()
);
create index if not exists messages_created_idx on public.messages (created_at desc);
