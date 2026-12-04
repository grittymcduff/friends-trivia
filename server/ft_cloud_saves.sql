-- Friends trivia: cloud saves for players signed in with Google.
-- Uses the same Supabase project (and Google sign-in) as Gridiron Dino Quest, with its own table.
-- One row per account holding every saved player from that account: {saves:{name:save}, gone:{name:time}}.
-- Players never touch the table directly: they use the two functions below, which only work for a
-- signed-in Google account and only on that account's own row. Safe to run more than once.

create table if not exists public.ft_saves (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  save       jsonb not null,
  updated_at timestamptz not null default now(),
  constraint ft_saves_size check (pg_column_size(save) < 900000)
);
alter table public.ft_saves enable row level security;
revoke all on public.ft_saves from anon, authenticated;

-- true only for a real (Google) sign-in, not an anonymous one
create or replace function public.ft_is_account() returns boolean
language sql stable set search_path = '' as $$
  select auth.uid() is not null
     and coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) = false
$$;

-- read my cloud saves: {save, at} or null when there are none yet
create or replace function public.ft_save_get() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r record;
begin
  if not public.ft_is_account() then raise exception 'sign in with Google first'; end if;
  select save, updated_at into r from public.ft_saves where user_id = auth.uid();
  if not found then return null; end if;
  return jsonb_build_object('save', r.save, 'at', r.updated_at);
end $$;

-- write my cloud saves. p_base is the cloud time this device last read; if another device has
-- written since, nothing is written and {conflict:true, at} comes back so the game can merge again.
create or replace function public.ft_save_put(p_save jsonb, p_base timestamptz)
returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare cur timestamptz; now_at timestamptz := clock_timestamp();
begin
  if not public.ft_is_account() then raise exception 'sign in with Google first'; end if;
  if p_save is null or jsonb_typeof(p_save) <> 'object' or not (p_save ? 'saves') then raise exception 'not a save'; end if;
  if pg_column_size(p_save) >= 900000 then raise exception 'save too large'; end if;
  select updated_at into cur from public.ft_saves where user_id = auth.uid() for update;
  if found and (p_base is null or cur <> p_base) then
    return jsonb_build_object('conflict', true, 'at', cur);
  end if;
  insert into public.ft_saves(user_id, save, updated_at) values (auth.uid(), p_save, now_at)
  on conflict (user_id) do update set save = excluded.save, updated_at = excluded.updated_at;
  return jsonb_build_object('ok', true, 'at', now_at);
end $$;

revoke all on function public.ft_is_account() from public;
revoke all on function public.ft_save_get() from public;
revoke all on function public.ft_save_put(jsonb, timestamptz) from public;
grant execute on function public.ft_is_account() to authenticated;
grant execute on function public.ft_save_get() to authenticated;
grant execute on function public.ft_save_put(jsonb, timestamptz) to authenticated;
