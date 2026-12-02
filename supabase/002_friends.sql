-- 002: 친구 + 친선전
-- schema.sql 다음에 실행한다. 여러 번 실행해도 안전.
--  * 친구: 닉네임으로 신청 → 상대가 수락하면 친구. 서로 신청하면 바로 친구.
--  * 친선전: 친구끼리만. Elo와 승/패/무에 반영하지 않는다 (경기 기록과 상대 전적에는 남음).

alter table public.matches add column if not exists friendly boolean not null default false;

create table if not exists public.friendships (
  requester uuid not null references public.profiles(id) on delete cascade,
  addressee uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  primary key (requester, addressee),
  check (requester <> addressee)
);
create index if not exists friendships_addressee_idx on public.friendships (addressee, status);

alter table public.friendships enable row level security;
drop policy if exists "friendships: 내 것만 읽기" on public.friendships;
create policy "friendships: 내 것만 읽기" on public.friendships for select to authenticated
  using (auth.uid() in (requester, addressee));
revoke insert, update, delete on public.friendships from anon, authenticated;

create or replace function public._are_friends(a uuid, b uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from friendships
                 where status = 'accepted'
                   and ((requester = a and addressee = b) or (requester = b and addressee = a)));
$$;

-- 결과 반영 (친선전이면 Elo·승패 미반영)
create or replace function public._apply_result(p_match uuid, p_winner uuid, p_draw boolean, p_forfeit uuid)
returns public.matches
language plpgsql security definer set search_path = public as $$
declare
  m matches;
  ea int; eb int; delta int; score_a numeric; is_rated boolean;
  today date := (now() at time zone 'Asia/Seoul')::date;
begin
  select * into m from matches where id = p_match for update;
  if m.status = 'finished' then return m; end if;

  is_rated := not m.friendly and not exists (
    select 1 from matches x
    where x.status = 'finished' and x.rated and x.id <> m.id
      and least(x.player_a, x.player_b) = least(m.player_a, m.player_b)
      and greatest(x.player_a, x.player_b) = greatest(m.player_a, m.player_b)
      and (x.finished_at at time zone 'Asia/Seoul')::date = today);

  select elo into ea from profiles where id = m.player_a for update;
  select elo into eb from profiles where id = m.player_b for update;
  score_a := case when p_draw then 0.5 when p_winner = m.player_a then 1 else 0 end;
  delta := case when is_rated then round(32 * (score_a - 1 / (1 + power(10, (eb - ea) / 400.0))))::int else 0 end;

  if not m.friendly then
    update profiles set elo = elo + delta,
      wins = wins + (case when not p_draw and p_winner = id then 1 else 0 end),
      losses = losses + (case when not p_draw and p_winner <> id then 1 else 0 end),
      draws = draws + (case when p_draw then 1 else 0 end),
      updated_at = now()
    where id = m.player_a;
    update profiles set elo = elo - delta,
      wins = wins + (case when not p_draw and p_winner = id then 1 else 0 end),
      losses = losses + (case when not p_draw and p_winner <> id then 1 else 0 end),
      draws = draws + (case when p_draw then 1 else 0 end),
      updated_at = now()
    where id = m.player_b;
  end if;

  update matches set status = 'finished', winner = p_winner, draw = p_draw, forfeit_by = p_forfeit,
    rated = is_rated, elo_a_before = ea, elo_b_before = eb, elo_a_after = ea + delta, elo_b_after = eb - delta,
    finished_at = now()
  where id = p_match returning * into m;
  return m;
end $$;

-- 대결 신청: p_friendly = true 면 친선전 (친구에게만)
drop function if exists public.challenge(uuid);
create or replace function public.challenge(p_target uuid, p_friendly boolean default false) returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  if p_target = uid or not exists (select 1 from profiles where id = p_target) then
    raise exception 'BAD_TARGET';
  end if;
  if p_friendly and not _are_friends(uid, p_target) then raise exception 'NOT_FRIEND'; end if;
  update matches set status = 'aborted' where player_a = uid and status = 'waiting';
  insert into matches (kind, player_a, player_b, friendly) values ('invite', uid, p_target, p_friendly)
    returning * into m;
  return m;
end $$;

-- 친구 신청 (닉네임). 반환: 'pending' | 'accepted'
create or replace function public.request_friend(p_nickname text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); target uuid; st text;
begin
  select id into target from profiles where lower(nickname) = lower(btrim(p_nickname));
  if target is null then raise exception 'USER_NOT_FOUND'; end if;
  if target = uid then raise exception 'SELF_FRIEND'; end if;
  -- 상대가 먼저 신청했으면 바로 친구
  update friendships set status = 'accepted'
   where requester = target and addressee = uid and status = 'pending';
  if found then return 'accepted'; end if;
  select status into st from friendships
   where (requester = uid and addressee = target) or (requester = target and addressee = uid);
  if st is not null then return st; end if;
  insert into friendships (requester, addressee) values (uid, target);
  return 'pending';
end $$;

create or replace function public.respond_friend(p_requester uuid, p_accept boolean) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me();
begin
  if p_accept then
    update friendships set status = 'accepted' where requester = p_requester and addressee = uid and status = 'pending';
  else
    delete from friendships where requester = p_requester and addressee = uid and status = 'pending';
  end if;
end $$;

-- 친구 끊기 / 보낸 신청 취소
create or replace function public.remove_friend(p_other uuid) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me();
begin
  delete from friendships
   where (requester = uid and addressee = p_other) or (requester = p_other and addressee = uid);
end $$;

revoke execute on function public._are_friends(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.challenge(uuid, boolean) from public, anon;
revoke execute on function public.request_friend(text) from public, anon;
revoke execute on function public.respond_friend(uuid, boolean) from public, anon;
revoke execute on function public.remove_friend(uuid) from public, anon;
grant execute on function public.challenge(uuid, boolean) to authenticated;
grant execute on function public.request_friend(text) to authenticated;
grant execute on function public.respond_friend(uuid, boolean) to authenticated;
grant execute on function public.remove_friend(uuid) to authenticated;
