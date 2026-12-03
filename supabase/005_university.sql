-- 005: 대학교 랭킹
-- schema.sql → 002_friends.sql 다음에 실행한다. 여러 번 실행해도 안전하다.
--  * 프로필에 대학교 이름(선택)만 저장한다. 실명·학번·학과는 받지 않는다.
--  * 대학교 칸은 앱이 직접 쓰지 못하고 set_university 함수로만 바꾼다(이름 표기 통일·검사를 서버가 한 번 더 함).
--    점수 칸(elo, wins …) 권한은 그대로다.
--  * 대학교 바꾸기는 7일에 한 번(처음 정한 뒤 10분 안에는 오타 수정 가능, 지웠다가 원래 대학으로 돌아오기는 가능).
--  * 대학 점수: 서로 다른 상대 3명 이상과 랭킹 경기를 끝낸 학생(친선전·기권 경기 제외. 부계정 방지)
--    중 상위 N명(기본 5) 평균 Elo. 그런 학생이 최소 인원(기본 3명) 이상인 대학만 순위에 올린다.
--  * 002_friends.sql 의 matches.friendly 칸을 쓴다(002 다음에 실행).
--  * 표기 통일·별칭·잠금 규칙은 js/university.js 와 같아야 한다.

alter table public.profiles add column if not exists university text not null default ''
  check (char_length(university) <= 30);
-- 마지막으로 정한 대학교(지워도 남는다)와 그때 시각: 7일 잠금 계산용
alter table public.profiles add column if not exists university_last text not null default ''
  check (char_length(university_last) <= 30);
alter table public.profiles add column if not exists university_changed_at timestamptz;

create index if not exists profiles_university_elo_idx
  on public.profiles (university, elo desc) where university <> '';

-- 앱은 대학교 칸을 직접 쓰지 못한다 (칸 권한을 주지 않는다. 혹시 준 적이 있으면 거둔다)
revoke insert (university, university_last, university_changed_at),
       update (university, university_last, university_changed_at)
  on public.profiles from anon, authenticated;

-- ─────────────────────────────────────────────
-- 표기 통일: 공백·특수문자 제거, "대학교"→"대", 끝의 "대학"→"대", "캠퍼스"→"캠", 끝의 "여자대"→"여대",
-- 자주 쓰는 별칭 → 대표 이름, 최대 30자
-- ─────────────────────────────────────────────
create or replace function public._normalize_university(p text) returns text
language sql immutable set search_path = public as $$
  with s as (
    select regexp_replace(
             regexp_replace(
               regexp_replace(
                 regexp_replace(
                   regexp_replace(
                     regexp_replace(normalize(coalesce(p, ''), NFC), '\s+', '', 'g'),
                     '[^0-9A-Za-z가-힣()·&.-]', '', 'g'),
                   '대학교', '대', 'g'),
                 '대학$', '대'),
               '캠퍼스', '캠', 'g'),
             '여자대$', '여대') as v
  )
  select left(coalesce(a.canon, s.v), 30)
  from s
  left join (values
    ('카이스트', 'KAIST'), ('한국과학기술원', 'KAIST'), ('kaist', 'KAIST'),
    ('포스텍', 'POSTECH'), ('포항공대', 'POSTECH'), ('포항공과대', 'POSTECH'), ('postech', 'POSTECH'),
    ('유니스트', 'UNIST'), ('울산과학기술원', 'UNIST'), ('unist', 'UNIST'),
    ('지스트', 'GIST'), ('광주과학기술원', 'GIST'), ('gist', 'GIST'),
    ('디지스트', 'DGIST'), ('대구경북과학기술원', 'DGIST'), ('dgist', 'DGIST'),
    ('시립대', '서울시립대'),
    ('한국예술종합학교', '한예종'),
    ('이대', '이화여대'),
    ('숙대', '숙명여대'),
    ('연대', '연세대'),
    ('고대', '고려대'),
    ('성대', '성균관대'),
    ('외대', '한국외대'), ('한국외국어대', '한국외대'),
    ('서울과학기술대', '서울과기대'),
    ('홍대', '홍익대'),
    ('중대', '중앙대'),
    ('건대', '건국대'),
    ('카톨릭대', '가톨릭대'),
    ('한국방송통신대', '방송대'), ('방통대', '방송대')
  ) as a(alias, canon) on a.alias = lower(s.v);
$$;

-- 내 대학교 정하기 / 바꾸기 / 지우기('' 또는 null). 저장된 이름을 돌려준다.
-- 잠금: 다른 대학으로 바꾸는 건 마지막으로 정한 때부터 7일 뒤. 'UNIVERSITY_LOCKED:<남은 일수>' 로 거부.
--   허용: 같은 이름, 지우기, 마지막 대학으로 돌아오기, 처음 정하기, 정한 뒤 10분 안 오타 수정(시계는 그대로).
create or replace function public.set_university(p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := _me();
  v text := _normalize_university(p_name);
  cur profiles;
  unlock_at timestamptz;
begin
  if v <> '' and (char_length(v) < 2 or v ~ '(초등학교|중학교|고등학교|초|중|고)$') then
    raise exception 'BAD_UNIVERSITY';
  end if;
  select * into cur from profiles where id = uid for update;

  if v = cur.university then return v; end if;
  if v = '' or v = cur.university_last then
    update profiles set university = v, updated_at = now() where id = uid;
    return v;
  end if;

  if cur.university_changed_at is not null and cur.university_changed_at > now() - interval '10 minutes' then
    -- 오타 수정: 잠금 시계는 그대로
    update profiles set university = v, university_last = v, updated_at = now() where id = uid;
    return v;
  end if;

  unlock_at := cur.university_changed_at + interval '7 days';
  if unlock_at is not null and now() < unlock_at then
    raise exception 'UNIVERSITY_LOCKED:%', ceil(extract(epoch from unlock_at - now()) / 86400)::int;
  end if;

  update profiles set university = v, university_last = v, university_changed_at = now(), updated_at = now()
  where id = uid;
  return v;
end $$;

-- 서로 다른 상대 수: 끝난 랭킹 경기(친선전·기권 제외)에서 만난 서로 다른 상대
-- (부계정 한두 개와 경기해서 대학 점수에 끼는 것을 막는다)
create or replace function public._opponent_counts()
returns table (player uuid, opponents int)
language sql stable security definer set search_path = public as $$
  select x.pid, count(distinct x.other)::int
  from (
    select m.player_a as pid, m.player_b as other from matches m
     where m.status = 'finished' and not m.friendly and m.forfeit_by is null and m.player_b is not null
    union all
    select m.player_b, m.player_a from matches m
     where m.status = 'finished' and not m.friendly and m.forfeit_by is null and m.player_b is not null
  ) x
  group by x.pid;
$$;

-- 대학 대항 랭킹
--  members: 대학교를 정한 사람 수
--  active : 그중 서로 다른 상대 p_min_opp명(기본 3) 이상과 랭킹 경기를 한 사람 수
--  score  : active 중 상위 p_top명 평균 Elo, rank: active >= p_min 인 대학 사이의 순위(아니면 null)
--  p_all = true 면 순위 밖 대학도 함께 준다(자동완성, 내 대학 인원 확인용)
drop function if exists public.university_ranking(int, int, int);
drop function if exists public.university_ranking(int, int, int, boolean);
drop function if exists public.university_ranking(int, int, int, boolean, int);
create function public.university_ranking(p_top int default 5, p_min int default 3, p_limit int default 100,
                                          p_all boolean default false, p_min_opp int default 3)
returns table (rank int, university text, members int, active int, score int, top_nickname text, top_elo int)
language sql stable security definer set search_path = public as $$
  with base as (
    select p.university, p.nickname, p.elo, p.created_at,
           coalesce(o.opponents, 0) >= least(greatest(p_min_opp, 1), 20) as is_active
    from profiles p
    left join _opponent_counts() o on o.player = p.id
    where p.university <> ''
  ), ranked as (
    select b.*, row_number() over (partition by b.university, b.is_active order by b.elo desc, b.created_at) as rn
    from base b
  ), agg as (
    select r.university,
           count(*)::int as members,
           (count(*) filter (where r.is_active))::int as active,
           round(avg(r.elo) filter (where r.is_active and r.rn <= least(greatest(p_top, 1), 20)))::int as score,
           max(r.nickname) filter (where r.is_active and r.rn = 1) as top_nickname,
           max(r.elo) filter (where r.is_active and r.rn = 1) as top_elo
    from ranked r
    group by r.university
  ), q as (
    select a.*, a.active >= least(greatest(p_min, 1), 20) as qualified from agg a
  )
  select case when q.qualified
              then (row_number() over (partition by q.qualified order by q.score desc, q.active desc, q.university))::int
         end,
         q.university, q.members, q.active, q.score, q.top_nickname, q.top_elo
  from q
  where q.qualified or p_all
  order by q.qualified desc, q.score desc nulls last, q.active desc, q.members desc, q.university
  limit least(greatest(p_limit, 1), 500);
$$;

-- 한 대학의 학생들 (우리 대학 순위용): Elo 순, 서로 다른 상대 수와 집계 포함 여부
drop function if exists public.university_members(text, int);
create function public.university_members(p_university text, p_min_opp int default 3)
returns table (id uuid, nickname text, elo int, wins int, losses int, draws int, opponents int, active boolean)
language sql stable security definer set search_path = public as $$
  select p.id, p.nickname, p.elo, p.wins, p.losses, p.draws, coalesce(o.opponents, 0),
         coalesce(o.opponents, 0) >= least(greatest(p_min_opp, 1), 20)
  from profiles p
  left join _opponent_counts() o on o.player = p.id
  where p.university = p_university and p_university <> ''
  order by p.elo desc, p.created_at
  limit 300;
$$;

revoke execute on function public._normalize_university(text) from public, anon, authenticated;
revoke execute on function public._opponent_counts() from public, anon, authenticated;
revoke execute on function public.set_university(text) from public, anon;
revoke execute on function public.university_ranking(int, int, int, boolean, int) from public;
revoke execute on function public.university_members(text, int) from public;

grant execute on function public.set_university(text) to authenticated;
grant execute on function public.university_ranking(int, int, int, boolean, int) to anon, authenticated;
grant execute on function public.university_members(text, int) to anon, authenticated;
