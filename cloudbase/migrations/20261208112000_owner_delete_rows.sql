-- §45 站主删除留言 / 签到：先验 6h token，再按白名单表名删一行。
-- anon 依然没有任何 messages / visits 的 DELETE 权限，只能走这个 SECURITY DEFINER 函数。
create or replace function public.owner_delete_row(p_token text, p_table text, p_id bigint)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare n int;
begin
  if p_table is null or p_table not in ('messages', 'visits') then
    return jsonb_build_object('ok', false, 'reason', 'table');
  end if;
  if not exists (
    select 1 from public.owner_session
     where token = coalesce(p_token, '') and expires_at > now()
  ) then
    return jsonb_build_object('ok', false, 'reason', 'auth');
  end if;
  execute format('delete from public.%I where id = $1', p_table) using p_id;
  get diagnostics n = row_count;
  return jsonb_build_object('ok', true, 'count', n);
end;
$$;

revoke all on function public.owner_delete_row(text, text, bigint) from public, anon, authenticated;
grant execute on function public.owner_delete_row(text, text, bigint) to anon;
