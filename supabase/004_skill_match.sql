-- schema.sql → 002_friends.sql → 004_skill_match.sql
alter table public.matches add column if not exists quick_seen_at timestamptz;

create or replace function public.cancel_match(p_match uuid) returns void
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  select * into m from matches where id = p_match and uid in (player_a, player_b) for update;
  if not found then return; end if;
  if (m.status = 'waiting' and m.player_a = uid)
     or (m.status = 'playing' and m.kind = 'quick' and uid in (m.player_a, m.player_b)
       and not exists (select 1 from throws where match_id = m.id)) then
    update matches set status = 'aborted' where id = m.id;
  end if;
end $$;

-- 취소와 기권 모두 같은 행을 잠근 뒤 상태를 확인한다.
create or replace function public.forfeit_match(p_match uuid) returns public.matches
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); m matches;
begin
  select * into m from matches where id = p_match and uid in (player_a, player_b) for update;
  if not found then raise exception 'NOT_IN_MATCH'; end if;
  if m.status = 'finished' then return m; end if;
  if m.status <> 'playing' then raise exception 'NOT_PLAYING'; end if;
  return _apply_result(p_match, case when uid = m.player_a then m.player_b else m.player_a end, false, uid);
end $$;

create or replace function public.quick_match() returns public.matches
language plpgsql security definer set search_path = public as $$
declare
  initial_gap constant integer := 100;
  gap_step constant integer := 100;
  step_time constant interval := interval '10 seconds';
  unlimited_after constant interval := interval '60 seconds';
  queue_lifetime constant interval := interval '10 minutes';
  heartbeat_window constant interval := interval '15 seconds';
  recent_match_window constant interval := interval '30 seconds';
  uid uuid := _me();
  my_elo integer;
  checked_at timestamptz;
  queued_at timestamptz;
  own_match matches;
  candidate matches;
begin
  -- 같은 사용자가 동시에 두 경기에 배정되지 않게 짧은 DB 작업만 직렬화한다.
  -- 현재 소규모 대기열과 5초 재호출에 맞춘 방식이다. 동시 호출 N개는
  -- 한 번에 하나씩 처리되므로 마지막 호출은 앞선 N-1개가 끝날 때까지 기다린다.
  perform pg_advisory_xact_lock(hashtextextended('public.quick_match', 0));
  checked_at := clock_timestamp();
  select elo into my_elo from profiles where id = uid;

  -- 호스트와 참가자 모두 첫 시도 전의 최근 배정을 복구한다.
  select m.* into candidate from matches m
   where m.kind = 'quick' and m.status = 'playing'
     and uid in (m.player_a, m.player_b)
     and m.started_at > checked_at - recent_match_window
     and not exists (select 1 from throws t where t.match_id = m.id)
   order by m.started_at desc, m.id limit 1 for update of m;
  if found then return candidate; end if;

  -- 오래된 미시작 경기는 새 배정 전에 양쪽 기록에 반영 없이 정리한다.
  for candidate in
    select m.* from matches m where m.kind = 'quick' and m.status = 'playing'
      and uid in (m.player_a, m.player_b) and m.started_at <= checked_at - recent_match_window
      and not exists (select 1 from throws t where t.match_id = m.id)
    order by m.id
  loop
    perform cancel_match(candidate.id);
  end loop;

  select m.* into own_match from matches m
   where m.kind = 'quick' and m.status = 'waiting' and m.player_a = uid
     and m.created_at > checked_at - queue_lifetime
   order by m.created_at, m.id limit 1 for update of m;
  queued_at := coalesce(own_match.created_at, checked_at);

  -- 뒤늦은 빠른 매칭 호출이 새 방이나 초대를 닫지 않게 한다.
  update matches set status = 'aborted'
   where player_a = uid and kind = 'quick' and status = 'waiting' and id is distinct from own_match.id;

  -- 더 오래 기다린 사람 기준으로 10초마다 100점씩 넓힌다.
  -- 60초부터 제한을 풀고, 동점 거리에서는 먼저 기다린 사람을 고른다.
  select m.* into candidate from matches m join profiles p on p.id = m.player_a
   cross join lateral (select checked_at - least(m.created_at, queued_at) as waited) w
   where m.kind = 'quick' and m.status = 'waiting' and m.player_a <> uid
     and m.created_at > checked_at - queue_lifetime
     and m.quick_seen_at > checked_at - heartbeat_window
     and (w.waited >= unlimited_after
       or abs(p.elo::bigint - my_elo) <= initial_gap + gap_step *
         floor(extract(epoch from w.waited) / extract(epoch from step_time)))
   order by abs(p.elo::bigint - my_elo), m.created_at, m.id
   limit 1 for update of m skip locked;

  if found then
    update matches set status = 'aborted' where id = own_match.id;
    return _start(candidate.id, uid);
  end if;

  if own_match.id is null then
    insert into matches (kind, player_a, created_at, quick_seen_at)
      values ('quick', uid, checked_at, checked_at)
      returning * into own_match;
  else
    update matches set quick_seen_at = checked_at where id = own_match.id returning * into own_match;
  end if;
  return own_match;
end $$;
