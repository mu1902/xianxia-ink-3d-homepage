-- §44 站主门禁：密码校验 + 文稿特权写入
-- 密码哈希存于 owner_secret，由部署时单独植入，不进仓库。
create table if not exists public.owner_secret (
  id          integer primary key check (id = 1),
  salt        text not null,
  pass_hash   text not null,
  updated_at  timestamptz not null default now()
);

create table if not exists public.owner_session (
  token       text primary key,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists owner_session_exp_idx on public.owner_session (expires_at);

create table if not exists public.owner_attempt (
  id  bigint generated always as identity primary key,
  at  timestamptz not null default now(),
  ok  boolean not null
);
create index if not exists owner_attempt_at_idx on public.owner_attempt (at desc);

alter table public.owner_secret  enable row level security;
alter table public.owner_session enable row level security;
alter table public.owner_attempt enable row level security;

create or replace function public._owner_ok(pass text)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare s public.owner_secret;
begin
  select * into s from public.owner_secret where id = 1;
  if s.pass_hash is null then return false; end if;
  return s.pass_hash = encode(digest(s.salt || coalesce(pass, ''), 'sha256'), 'hex');
end;
$$;

create or replace function public.owner_check(pass text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  fails int;
  tok   text;
begin
  if length(coalesce(pass, '')) > 64 then
    return jsonb_build_object('ok', false);
  end if;

  select count(*) into fails
    from public.owner_attempt
   where not ok and at > now() - interval '15 minutes';
  if fails >= 8 then
    return jsonb_build_object('ok', false, 'locked', true);
  end if;

  if public._owner_ok(pass) then
    insert into public.owner_attempt(ok) values (true);
    delete from public.owner_attempt where at < now() - interval '2 days';
    delete from public.owner_session where expires_at < now();
    tok := encode(gen_random_bytes(24), 'hex');
    insert into public.owner_session(token, expires_at)
      values (tok, now() + interval '6 hours');
    return jsonb_build_object(
      'ok', true, 'token', tok,
      'exp', (extract(epoch from now() + interval '6 hours'))::bigint);
  end if;

  insert into public.owner_attempt(ok) values (false);
  return jsonb_build_object('ok', false);
end;
$$;

create or replace function public.owner_push_articles(p_token text, p_rows jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare n int;
begin
  if not exists (
    select 1 from public.owner_session
     where token = coalesce(p_token, '') and expires_at > now()
  ) then
    return jsonb_build_object('ok', false, 'reason', 'auth');
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then
    return jsonb_build_object('ok', false, 'reason', 'rows');
  end if;
  if jsonb_array_length(p_rows) > 200 then
    return jsonb_build_object('ok', false, 'reason', 'rows');
  end if;

  delete from public.articles;

  insert into public.articles (id, title, date, seal, body, ord, updated_at)
  select
    coalesce(nullif(r->>'id', ''), 'm' || i::text),
    left(coalesce(r->>'title', ''), 12),
    left(coalesce(r->>'date', ''), 24),
    left(coalesce(r->>'seal', '文'), 2),
    case when jsonb_typeof(r->'body') = 'array' then r->'body' else '[]'::jsonb end,
    coalesce(nullif(r->>'ord', '')::int, (i - 1)::int),
    now()
  from jsonb_array_elements(p_rows) with ordinality as t(r, i);

  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end;
$$;

revoke all on function public._owner_ok(text) from public, anon, authenticated;
revoke all on function public.owner_check(text) from public, anon, authenticated;
revoke all on function public.owner_push_articles(text, jsonb) from public, anon, authenticated;
grant execute on function public.owner_check(text) to anon;
grant execute on function public.owner_push_articles(text, jsonb) to anon;
