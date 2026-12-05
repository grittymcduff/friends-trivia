-- Friends trivia: live leaderboard. Run once in the trivia project's SQL Editor (safe to run again).
-- Only players signed in with Google who chose to show up can be on it. Each account posts its own
-- players (the names they typed in the game, never Google names or emails); anyone can read the top list.

create table if not exists public.ft_board (
  user_id    uuid not null references auth.users(id) on delete cascade,
  player     text not null check (char_length(player) between 1 and 24),
  keepsakes  int  not null default 0 check (keepsakes between 0 and 37),
  stars      int  not null default 0 check (stars between 0 and 20000),
  season     int  not null default 0 check (season between 0 and 11),   -- 11 = finished the series
  score      int  not null default 0 check (score between 0 and 5000000),
  updated_at timestamptz not null default now(),
  primary key (user_id, player)
);
-- v2.5: the score column, for boards created before it existed
alter table public.ft_board add column if not exists score int not null default 0;
do $$ begin
  alter table public.ft_board add constraint ft_board_score_range check (score between 0 and 5000000);
exception when duplicate_object then null; end $$;
alter table public.ft_board enable row level security;
revoke all on public.ft_board from anon, authenticated;

-- replace all of my players on the board (an empty list takes me off it)
create or replace function public.ft_board_set(p_rows jsonb) returns jsonb
language plpgsql volatile security definer set search_path = '' as $$
declare r jsonb; n int := 0;
begin
  if not public.ft_is_account() then raise exception 'sign in with Google first'; end if;
  if p_rows is null or jsonb_typeof(p_rows) <> 'array' then raise exception 'not a list'; end if;
  if jsonb_array_length(p_rows) > 12 then raise exception 'too many players'; end if;
  delete from public.ft_board where user_id = auth.uid();
  for r in select * from jsonb_array_elements(p_rows) loop
    insert into public.ft_board(user_id, player, keepsakes, stars, season, score, updated_at)
    values (auth.uid(), left(btrim(r->>'player'), 24),
            least(greatest(coalesce((r->>'keepsakes')::int, 0), 0), 37),
            least(greatest(coalesce((r->>'stars')::int, 0), 0), 20000),
            least(greatest(coalesce((r->>'season')::int, 0), 0), 11),
            least(greatest(coalesce((r->>'score')::int, 0), 0), 5000000), now())
    on conflict (user_id, player) do nothing;
    n := n + 1;
  end loop;
  return jsonb_build_object('ok', true, 'n', n);
end $$;

-- the top 20 for one board ('score', 'keepsakes', 'stars' or 'season'), plus where my own players stand
create or replace function public.ft_board_top(p_kind text) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare res jsonb;
begin
  if p_kind not in ('score', 'keepsakes', 'stars', 'season') then raise exception 'unknown board'; end if;
  with ranked as (
    select player, keepsakes, stars, season, score, user_id,
           rank() over (order by case p_kind when 'score' then score when 'keepsakes' then keepsakes when 'stars' then stars else season end desc) as pos
    from public.ft_board
    where case p_kind when 'score' then score when 'keepsakes' then keepsakes when 'stars' then stars else season end > 0
  )
  select jsonb_build_object(
    'top',  coalesce((select jsonb_agg(jsonb_build_object('pos',pos,'player',player,'keepsakes',keepsakes,'stars',stars,'season',season,'score',score,'me',user_id = auth.uid()) order by pos, player)
                      from (select * from ranked order by pos, player limit 20) t), '[]'::jsonb),
    'mine', coalesce((select jsonb_agg(jsonb_build_object('pos',pos,'player',player,'keepsakes',keepsakes,'stars',stars,'season',season,'score',score,'me',true) order by pos)
                      from ranked where user_id = auth.uid() and auth.uid() is not null), '[]'::jsonb),
    'total', (select count(*) from ranked)) into res;
  return res;
end $$;

revoke all on function public.ft_board_set(jsonb) from public;
revoke all on function public.ft_board_top(text) from public;
grant execute on function public.ft_board_set(jsonb) to authenticated;
grant execute on function public.ft_board_top(text) to anon, authenticated;
