-- 006: 🎯 이번 주 도전 — 혼자 도전 점수를 대학 점수로
-- schema.sql → 002_friends.sql → 005_university.sql 다음에 실행한다. 여러 번 실행해도 안전하다.
--  * Elo 와 섞지 않는 별도 지표: 대학별 이번 주(한국 시간 월요일 0시 시작) 혼자 도전 성공 합계.
--  * 제출은 submit_challenge 함수 하나로만. 테이블 직접 쓰기 금지.
--  * 한 번 제출 = 혼자 도전 한 판의 던지기 10개(각각 AI 판정, 사람 확정값, 최고 score). 서버가 다시 센다:
--    AI·사람 둘 다 성공이고 score >= 0.5 인 던지기만 1점.
--  * 제출 시점의 대학교를 기록한다. 주 중에 대학교를 바꿔도 이전 기여는 원래 대학에 남는다.
--
-- 상수 (js/university.js 의 CHALLENGE_* 와 같아야 한다)
--   던지기 수 10 · score 기준 0.5 · 연속 제출 최소 간격 60초 · 하루 제출 10번 · 하루 점수 50점
--   - 60초: 10번 던지기는 한 번에 최소 몇 초(던짐 0.25초 + 서 있음 1초 + 확정 누르기 + 병 다시 세우기)라
--     실제로 한 판에 1분은 넘는다. 스크립트로 연달아 보내는 것만 막는다.
--   - 하루 10번 / 50점: 한 사람이 하루 100번 던지면 충분히 많다. 한 사람이 주 350점까지만 보탤 수 있어
--     열심히 하는 한 명보다 여러 명이 참여하는 대학이 앞서게 한다. 넘는 점수는 0으로 기록(거부 대신)해서
--     연습은 계속할 수 있게 한다.

create table if not exists public.university_challenges (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  university text not null check (char_length(university) between 1 and 30),
  week_start date not null,     -- 한국 시간 그 주 월요일
  kst_date date not null,       -- 한국 날짜 (하루 상한용)
  points int not null check (points between 0 and 10),      -- 대학에 들어간 점수 (하루 상한 적용 후)
  raw_points int not null check (raw_points between 0 and 10), -- 상한 적용 전
  throws jsonb not null,
  created_at timestamptz not null default now()
);
create index if not exists university_challenges_week_idx on public.university_challenges (week_start, university);
create index if not exists university_challenges_user_idx on public.university_challenges (user_id, created_at desc);

alter table public.university_challenges enable row level security;
drop policy if exists "university_challenges: 내 기록만 읽기" on public.university_challenges;
create policy "university_challenges: 내 기록만 읽기" on public.university_challenges for select to authenticated
  using (user_id = auth.uid());
revoke insert, update, delete, truncate on public.university_challenges from anon, authenticated;

-- 한국 시간 그 주 월요일
create or replace function public._kst_week_start(p_at timestamptz) returns date
language sql immutable set search_path = public as $$
  select date_trunc('week', p_at at time zone 'Asia/Seoul')::date;
$$;

-- 혼자 도전 한 판 제출. 반환: 대학에 들어간 점수, 상한 전 점수, 이번 주 이 대학에 낸 내 점수 합, 대학, 상한에 걸렸는지
create or replace function public.submit_challenge(p_throws jsonb)
returns table (points int, raw_points int, week_points int, university text, capped boolean)
language plpgsql security definer set search_path = public as $$
declare
  uid uuid := _me();
  prof profiles;
  t jsonb;
  pts int := 0;
  give int;
  today date := (now() at time zone 'Asia/Seoul')::date;
  wk date := _kst_week_start(now());
  last_at timestamptz;
  subs int;
  used int;
begin
  -- 같은 사람의 제출은 한 줄로 세운다 (동시에 두 번 보내 상한 넘기기 방지)
  select * into prof from profiles where id = uid for update;
  if prof.university = '' then raise exception 'NO_UNIVERSITY'; end if;

  if p_throws is null or jsonb_typeof(p_throws) <> 'array' or jsonb_array_length(p_throws) <> 10 then
    raise exception 'BAD_THROWS';
  end if;
  for t in select value from jsonb_array_elements(p_throws) loop
    if jsonb_typeof(t) <> 'object'
       or coalesce(t->>'ai', '') not in ('success', 'fail')
       or coalesce(t->>'confirmed', '') not in ('success', 'fail')
       or coalesce(jsonb_typeof(t->'score'), '') <> 'number' then
      raise exception 'BAD_THROWS';
    end if;
    if (t->>'score')::numeric < 0 or (t->>'score')::numeric > 1 then raise exception 'BAD_THROWS'; end if;
    if t->>'ai' = 'success' and t->>'confirmed' = 'success' and (t->>'score')::numeric >= 0.5 then
      pts := pts + 1;
    end if;
  end loop;

  select max(c.created_at),
         count(*) filter (where c.kst_date = today),
         coalesce(sum(c.points) filter (where c.kst_date = today), 0)
    into last_at, subs, used
    from university_challenges c where c.user_id = uid;
  if last_at is not null and last_at > now() - interval '60 seconds' then raise exception 'TOO_FAST'; end if;
  if subs >= 10 then raise exception 'DAILY_LIMIT'; end if;

  give := least(pts, greatest(50 - used, 0));
  insert into university_challenges (user_id, university, week_start, kst_date, points, raw_points, throws)
    values (uid, prof.university, wk, today, give, pts, p_throws);

  return query
    select give, pts,
           (select coalesce(sum(c.points), 0)::int from university_challenges c
             where c.user_id = uid and c.week_start = wk and c.university = prof.university),
           prof.university, give < pts;
end $$;

-- 이번 주 대학별 도전 점수
drop function if exists public.challenge_ranking(int);
create function public.challenge_ranking(p_limit int default 100)
returns table (rank int, university text, points int, contributors int)
language sql stable security definer set search_path = public as $$
  select (row_number() over (order by sum(c.points) desc, count(distinct c.user_id) desc, c.university))::int,
         c.university, sum(c.points)::int, count(distinct c.user_id)::int
  from university_challenges c
  where c.week_start = _kst_week_start(now())
  group by c.university
  having sum(c.points) > 0
  order by 1
  limit least(greatest(p_limit, 1), 300);
$$;

-- 이번 주 한 대학 안의 기여 순위 (닉네임·점수만)
drop function if exists public.challenge_contributors(text);
create function public.challenge_contributors(p_university text)
returns table (rank int, nickname text, points int, is_me boolean)
language sql stable security definer set search_path = public as $$
  select (row_number() over (order by sum(c.points) desc, min(c.created_at)))::int,
         p.nickname, sum(c.points)::int, coalesce(c.user_id = auth.uid(), false)
  from university_challenges c
  join profiles p on p.id = c.user_id
  where c.week_start = _kst_week_start(now()) and c.university = p_university
  group by c.user_id, p.nickname
  order by 1
  limit 100;
$$;

revoke execute on function public._kst_week_start(timestamptz) from public, anon, authenticated;
revoke execute on function public.submit_challenge(jsonb) from public, anon;
revoke execute on function public.challenge_ranking(int) from public;
revoke execute on function public.challenge_contributors(text) from public;

grant execute on function public.submit_challenge(jsonb) to authenticated;
grant execute on function public.challenge_ranking(int) to anon, authenticated;
grant execute on function public.challenge_contributors(text) to anon, authenticated;
