-- 005: 대학교 랭킹
-- schema.sql → 002_friends.sql 다음에 실행한다. 여러 번 실행해도 안전하다.
--  * 프로필에 대학교 이름(선택)만 저장한다. 실명·학번·학과는 받지 않는다.
--  * 대학교 칸은 앱이 직접 쓰지 못하고 set_university 함수로만 바꾼다(이름 표기 통일·검사를 서버가 한 번 더 함).
--    점수 칸(elo, wins …) 권한은 그대로다.
--  * 대학 대항 랭킹: 대학별 상위 N명(기본 5) 평균 Elo. 최소 인원(기본 3명) 이상인 대학만 순위에 올린다.
--  * 표기 통일 규칙은 js/university.js 의 normalizeUniversity 와 같아야 한다.

alter table public.profiles add column if not exists university text not null default ''
  check (char_length(university) <= 30);

create index if not exists profiles_university_elo_idx
  on public.profiles (university, elo desc) where university <> '';

-- 앱은 대학교 칸을 직접 쓰지 못한다 (칸 권한을 주지 않는다. 혹시 준 적이 있으면 거둔다)
revoke insert (university), update (university) on public.profiles from anon, authenticated;

-- ─────────────────────────────────────────────
-- 표기 통일: 공백 제거, 특수문자 제거, "대학교"→"대", 끝의 "대학"→"대", "캠퍼스"→"캠", 최대 30자
-- ─────────────────────────────────────────────
create or replace function public._normalize_university(p text) returns text
language sql immutable set search_path = public as $$
  select left(
    regexp_replace(
      regexp_replace(
        regexp_replace(
          regexp_replace(
            regexp_replace(normalize(coalesce(p, ''), NFC), '\s+', '', 'g'),
            '[^0-9A-Za-z가-힣()·&.-]', '', 'g'),
          '대학교', '대', 'g'),
        '대학$', '대'),
      '캠퍼스', '캠', 'g'),
    30);
$$;

-- 내 대학교 정하기 / 바꾸기 / 지우기('' 또는 null). 저장된 이름을 돌려준다.
create or replace function public.set_university(p_name text) returns text
language plpgsql security definer set search_path = public as $$
declare uid uuid := _me(); v text := _normalize_university(p_name);
begin
  if v <> '' and (char_length(v) < 2 or v ~ '(초등학교|중학교|고등학교|초|중|고)$') then
    raise exception 'BAD_UNIVERSITY';
  end if;
  update profiles set university = v, updated_at = now() where id = uid;
  return v;
end $$;

-- 대학 대항 랭킹: 대학별 상위 p_top명 평균 Elo, p_min명 이상인 대학만
create or replace function public.university_ranking(p_top int default 5, p_min int default 3, p_limit int default 100)
returns table (rank int, university text, members int, score int, top_nickname text, top_elo int)
language sql stable security definer set search_path = public as $$
  with ranked as (
    select p.university, p.nickname, p.elo,
           row_number() over (partition by p.university order by p.elo desc, p.created_at) as rn,
           count(*) over (partition by p.university) as members
    from profiles p
    where p.university <> ''
  ), agg as (
    select r.university,
           max(r.members)::int as members,
           round(avg(r.elo) filter (where r.rn <= least(greatest(p_top, 1), 20)))::int as score,
           max(r.nickname) filter (where r.rn = 1) as top_nickname,
           max(r.elo) filter (where r.rn = 1) as top_elo
    from ranked r
    group by r.university
  )
  select (row_number() over (order by a.score desc, a.members desc, a.university))::int,
         a.university, a.members, a.score, a.top_nickname, a.top_elo
  from agg a
  where a.members >= least(greatest(p_min, 1), 20)
  order by 1
  limit least(greatest(p_limit, 1), 300);
$$;

revoke execute on function public._normalize_university(text) from public, anon, authenticated;
revoke execute on function public.set_university(text) from public, anon;
revoke execute on function public.university_ranking(int, int, int) from public;

grant execute on function public.set_university(text) to authenticated;
grant execute on function public.university_ranking(int, int, int) to anon, authenticated;
