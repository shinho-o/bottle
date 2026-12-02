-- 병 세우기 대결 — Supabase 스키마
-- Supabase 대시보드 → SQL Editor → New query 에 이 파일 전체를 붙여넣고 Run.
-- 여러 번 실행해도 안전하게 작성했다.
-- ⚠ 그 다음 002_friends.sql 도 실행한다. schema.sql 을 다시 실행했다면 002 도 다시 실행할 것
--   (002가 challenge, _apply_result 를 친선전용으로 다시 정의한다).
--
-- 원칙
--  * 앱(브라우저)은 프로필 닉네임/동네만 직접 쓴다.
--  * 경기 생성·던지기 기록·결과/Elo 계산은 모두 아래 함수(RPC)가 서버에서 한다.
--  * 던지기 순서와 "AI 실패를 성공으로 못 바꿈" 규칙도 서버가 검사한다.
--  * 경기 규칙 상수(한 사람 3번, 서든데스 최대 3라운드, Elo K=32, 하루 한 판 반영)는
--    js/games/bottle.js, js/config.js 와 같아야 한다.

create extension if not exists pgcrypto;

-- ─────────────────────────────────────────────
-- 테이블
-- ─────────────────────────────────────────────
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  nickname text not null check (char_length(btrim(nickname)) between 1 and 24),
  region text not null default '' check (char_length(region) <= 40),
  elo int not null default 1000,
  wins int not null default 0,
  losses int not null default 0,
  draws int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists profiles_nickname_key on public.profiles (lower(nickname));
create index if not exists profiles_elo_idx on public.profiles (elo desc);
create index if not exists profiles_region_elo_idx on public.profiles (region, elo desc);

create table if not exists public.matches (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('quick', 'room', 'invite')),
  status text not null default 'waiting' check (status in ('waiting', 'playing', 'finished', 'aborted')),
  player_a uuid not null references public.profiles(id) on delete cascade,  -- 만든 사람
  player_b uuid references public.profiles(id) on delete cascade,           -- 들어온/초대받은 사람
  first_player uuid,
  room_code text,
  winner uuid,
  draw boolean,
  forfeit_by uuid,
  rated boolean,
  elo_a_before int,
  elo_b_before int,
  elo_a_after int,
  elo_b_after int,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  finished_at timestamptz
);
create index if not exists matches_waiting_idx on public.matches (kind, status, created_at);
create index if not exists matches_player_b_idx on public.matches (player_b, status);
create unique index if not exists matches_room_code_waiting
  on public.matches (room_code) where status = 'waiting' and room_code is not null;

create table if not exists public.throws (
  match_id uuid not null references public.matches(id) on delete cascade,
  seq int not null,
  player_id uuid not null references public.profiles(id) on delete cascade,
  success boolean not null,
  ai_verdict text not null check (ai_verdict in ('success', 'fail')),
  best_score real,
  created_at timestamptz not null default now(),
  primary key (match_id, seq),
  -- 온라인 규칙: AI가 실패로 본 시도는 성공이 될 수 없다
  check (not success or ai_verdict = 'success')
);

-- ─────────────────────────────────────────────
-- 권한 (RLS)
-- ─────────────────────────────────────────────
alter table public.profiles enable row level security;
alter table public.matches enable row level security;
alter table public.throws enable row level security;

drop policy if exists "profiles: 누구나 읽기" on public.profiles;
create policy "profiles: 누구나 읽기" on public.profiles for select using (true);

drop policy if exists "profiles: 내 프로필 만들기" on public.profiles;
create policy "profiles: 내 프로필 만들기" on public.profiles for insert to authenticated
  with check (id = auth.uid());

drop policy if exists "profiles: 내 프로필 고치기" on public.profiles;
create policy "profiles: 내 프로필 고치기" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists "profiles: 내 프로필 지우기" on public.profiles;
create policy "profiles: 내 프로필 지우기" on public.profiles for delete to authenticated
  using (id = auth.uid());

-- 점수 칸(elo, wins …)은 앱이 직접 못 쓰게 칸 단위로 권한을 준다
revoke insert, update, delete on public.profiles from anon, authenticated;
grant insert (id, nickname, region) on public.profiles to authenticated;
grant update (nickname, region, updated_at) on public.profiles to authenticated;
grant delete on public.profiles to authenticated;  -- 탈퇴 (경기 기록도 함께 지워짐)

drop policy if exists "matches: 내 경기만 읽기" on public.matches;
create policy "matches: 내 경기만 읽기" on public.matches for select to authenticated
  using (auth.uid() in (player_a, player_b));
revoke insert, update, delete on public.matches from anon, authenticated;

drop policy if exists "throws: 내 경기만 읽기" on public.throws;
create policy "throws: 내 경기만 읽기" on public.throws for select to authenticated
  using (exists (select 1 from public.matches m
                 where m.id = match_id and auth.uid() in (m.player_a, m.player_b)));
revoke insert, update, delete on public.throws from anon, authenticated;

-- 실시간 변경 알림 대상
do $$
begin
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'matches') then
    alter publication supabase_realtime add table public.matches;
  end if;
  if not exists (select 1 from pg_publication_tables
                 where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'throws') then
    alter publication supabase_realtime add table public.throws;
  end if;
end $$;

-- ─────────────────────────────────────────────
-- 내부 함수
-- ─────────────────────────────────────────────
create or replace function public._me() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid();
begin
  if uid is null then raise exception 'NOT_SIGNED_IN'; end if;
  if not exists (select 1 from profiles where id = uid) then raise exception 'NO_PROFILE'; end if;
  return uid;
end $$;

-- 경기 결과 판정: 던지기 기록으로 끝났는지, 누가 이겼는지
create or replace function public._outcome(p_match uuid, out done boolean, out winner uuid, out is_draw boolean)
language plpgsql stable security definer set search_path = public as $$
declare
  m matches;
  p1 uuid; p2 uuid;
  n int; s1 int; s2 int;
  r int; t1 boolean; t2 boolean;
begin
  done := false; winner := null; is_draw := false;
  select * into m from matches where id = p_match;
  p1 := m.first_player;
  p2 := case when m.first_player = m.player_a then m.player_b else m.player_a end;
  select count(*) into n from throws where match_id = p_match;
  if n < 6 then return; end if;                       -- 한 사람 3번씩
  select count(*) filter (where player_id = p1 and success),
         count(*) filter (where player_id = p2 and success)
    into s1, s2 from throws where match_id = p_match and seq <= 6;
  if s1 <> s2 then
    done := true; winner := case when s1 > s2 then p1 else p2 end; return;
  end if;
  for r in 1..3 loop                                   -- 서든데스 최대 3라운드
    select success into t1 from throws where match_id = p_match and seq = 6 + r * 2 - 1;
    select success into t2 from throws where match_id = p_match and seq = 6 + r * 2;
    if t1 is null or t2 is null then return; end if;
    if t1 <> t2 then
      done := true; winner := case when t1 then p1 else p2 end; return;
    end if;
  end loop;
  done := true; is_draw := true;
end $$;

-- 결과 반영: 승/패/무 기록 + (그날 그 두 사람의 첫 경기면) Elo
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

  is_rated := not exists (
    select 1 from matches x
    where x.status = 'finished' and x.rated and x.id <> m.id
      and least(x.player_a, x.player_b) = least(m.player_a, m.player_b)
      and greatest(x.player_a, x.player_b) = greatest(m.player_a, m.player_b)
      and (x.finished_at at time zone 'Asia/Seoul')::date = today);

  select elo into ea from profiles where id = m.player_a for update;
  select elo into eb from profiles where id = m.player_b for update;
  score_a := case when p_draw then 0.5 when p_winner = m.player_a then 1 else 0 end;
  delta := case when is_rated then round(32 * (score_a - 1 / (1 + power(10, (eb - ea) / 400.0))))::int else 0 end;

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

  update matches set status = 'finished', winner = p_winner, draw = p_draw, forfeit_by = p_forfeit,
    rated = is_rated, elo_a_before = ea, elo_b_before = eb, elo_a_after = ea + delta, elo_b_after = eb - delta,
    finished_at = now()
  where id = p_match returning * into m;
  return m;
end $$;

create or replace function public._start(p_match uuid, p_joiner uuid) returns public.matches
language plpgsql security definer set search_path = public as $$
declare m matches;
begin
  update matches set player_b = p_joiner, status = 'playing', started_at = now(),
    first_player = case when random() < 0.5 then player_a else p_joiner end
  where id = p_match returning * into m;
  return m;
end $$;

-- ─────────────────────────────────────────────
-- 앱이 부르는 함수 (RPC)
-- ─────────────────────────────────────────────

-- 빠른 매칭: 기다리는 사람이 있으면 바로 시작, 없으면 내가 대기열에 선다
create or replace function public.quick_match() returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  update matches set status = 'aborted' where player_a = uid and status = 'waiting';
  select * into m from matches
   where kind = 'quick' and status = 'waiting' and player_a <> uid
     and created_at > now() - interval '10 minutes'
   order by created_at limit 1 for update skip locked;
  if found then return _start(m.id, uid); end if;
  insert into matches (kind, player_a) values ('quick', uid) returning * into m;
  return m;
end $$;

-- 방 만들기: 4자리 코드
create or replace function public.create_room() returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches; code text; tries int := 0;
begin
  update matches set status = 'aborted' where player_a = uid and status = 'waiting';
  -- 오래된 대기 방 정리
  update matches set status = 'aborted' where status = 'waiting' and created_at < now() - interval '30 minutes';
  loop
    code := lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');
    exit when not exists (select 1 from matches where status = 'waiting' and room_code = code);
    tries := tries + 1;
    if tries > 50 then raise exception 'ROOM_FULL'; end if;
  end loop;
  insert into matches (kind, player_a, room_code) values ('room', uid, code) returning * into m;
  return m;
end $$;

create or replace function public.join_room(p_code text) returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  select * into m from matches
   where kind = 'room' and status = 'waiting' and room_code = p_code and player_a <> uid
   for update;
  if not found then raise exception 'ROOM_NOT_FOUND'; end if;
  return _start(m.id, uid);
end $$;

-- 특정 사람에게 대결 신청
create or replace function public.challenge(p_target uuid) returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  if p_target = uid or not exists (select 1 from profiles where id = p_target) then
    raise exception 'BAD_TARGET';
  end if;
  update matches set status = 'aborted' where player_a = uid and status = 'waiting';
  insert into matches (kind, player_a, player_b) values ('invite', uid, p_target) returning * into m;
  return m;
end $$;

create or replace function public.respond_invite(p_match uuid, p_accept boolean) returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  select * into m from matches where id = p_match and kind = 'invite' and player_b = uid and status = 'waiting'
    for update;
  if not found then raise exception 'INVITE_GONE'; end if;
  if not p_accept then
    update matches set status = 'aborted' where id = p_match returning * into m;
    return m;
  end if;
  return _start(m.id, uid);
end $$;

-- 대기 취소 (매칭 대기, 방, 보낸 신청)
create or replace function public.cancel_match(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me();
begin
  update matches set status = 'aborted' where id = p_match and player_a = uid and status = 'waiting';
end $$;

-- 던지기 기록: 내 차례인지, 경기가 아직 안 끝났는지 서버가 확인
create or replace function public.record_throw(p_match uuid, p_success boolean, p_ai text, p_score real)
returns int
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches; n int; expected uuid; o record;
begin
  select * into m from matches where id = p_match for update;
  if not found or uid not in (m.player_a, m.player_b) then raise exception 'NOT_IN_MATCH'; end if;
  if m.status <> 'playing' then raise exception 'NOT_PLAYING'; end if;
  select * into o from _outcome(p_match);
  if o.done then raise exception 'MATCH_OVER'; end if;
  select count(*) into n from throws where match_id = p_match;
  expected := case when n % 2 = 0 then m.first_player
                   when m.first_player = m.player_a then m.player_b else m.player_a end;
  if expected <> uid then raise exception 'NOT_YOUR_TURN'; end if;
  insert into throws (match_id, seq, player_id, success, ai_verdict, best_score)
    values (p_match, n + 1, uid, p_success, p_ai, p_score);
  return n + 1;
end $$;

-- 경기 끝: 두 사람이 다 불러도 결과는 한 번만 반영된다
create or replace function public.finish_match(p_match uuid) returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches; o record;
begin
  select * into m from matches where id = p_match;
  if not found or uid not in (m.player_a, m.player_b) then raise exception 'NOT_IN_MATCH'; end if;
  if m.status = 'finished' then return m; end if;
  if m.status <> 'playing' then raise exception 'NOT_PLAYING'; end if;
  select * into o from _outcome(p_match);
  if not o.done then raise exception 'NOT_DONE'; end if;
  return _apply_result(p_match, o.winner, o.is_draw, null);
end $$;

-- 기권: 상대 승리
create or replace function public.forfeit_match(p_match uuid) returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  select * into m from matches where id = p_match;
  if not found or uid not in (m.player_a, m.player_b) then raise exception 'NOT_IN_MATCH'; end if;
  if m.status = 'finished' then return m; end if;
  if m.status <> 'playing' then raise exception 'NOT_PLAYING'; end if;
  return _apply_result(p_match, case when uid = m.player_a then m.player_b else m.player_a end, false, uid);
end $$;

-- 내부 함수는 앱에서 못 부르게, 공개 함수는 로그인한 사용자만
revoke execute on function public._me() from public, anon, authenticated;
revoke execute on function public._outcome(uuid) from public, anon, authenticated;
revoke execute on function public._apply_result(uuid, uuid, boolean, uuid) from public, anon, authenticated;
revoke execute on function public._start(uuid, uuid) from public, anon, authenticated;

revoke execute on function public.quick_match() from public, anon;
revoke execute on function public.create_room() from public, anon;
revoke execute on function public.join_room(text) from public, anon;
revoke execute on function public.challenge(uuid) from public, anon;
revoke execute on function public.respond_invite(uuid, boolean) from public, anon;
revoke execute on function public.cancel_match(uuid) from public, anon;
revoke execute on function public.record_throw(uuid, boolean, text, real) from public, anon;
revoke execute on function public.finish_match(uuid) from public, anon;
revoke execute on function public.forfeit_match(uuid) from public, anon;

grant execute on function public.quick_match() to authenticated;
grant execute on function public.create_room() to authenticated;
grant execute on function public.join_room(text) to authenticated;
grant execute on function public.challenge(uuid) to authenticated;
grant execute on function public.respond_invite(uuid, boolean) to authenticated;
grant execute on function public.cancel_match(uuid) to authenticated;
grant execute on function public.record_throw(uuid, boolean, text, real) to authenticated;
grant execute on function public.finish_match(uuid) to authenticated;
grant execute on function public.forfeit_match(uuid) to authenticated;
