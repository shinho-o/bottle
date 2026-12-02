-- 003: 학교 + 나이 확인
-- schema.sql, 002_friends.sql 다음에 실행한다. 여러 번 실행해도 안전.
--  * 학교: 사용자가 직접 입력(앱에서 "○○고등학교" → "○○고" 로 표기 통일). 같은 이름은 동네(region)로 구분.
--  * 나이: 온라인 기능은 만 14세 이상만. 프로필에 본인 확인 시각만 저장한다(생년월일은 받지 않음).
--  * 실명·학년·반·사진은 받지 않는다.

alter table public.profiles add column if not exists school text not null default ''
  check (char_length(school) <= 30);
alter table public.profiles add column if not exists age_confirmed_at timestamptz;

create index if not exists profiles_school_elo_idx on public.profiles (region, school, elo desc) where school <> '';

-- 앱이 쓸 수 있는 칸 추가 (점수 칸은 여전히 못 씀)
grant insert (id, nickname, region, school, age_confirmed_at) on public.profiles to authenticated;
grant update (nickname, region, school, age_confirmed_at, updated_at) on public.profiles to authenticated;

-- 학교 대항 랭킹: 학교별 상위 5명 평균 Elo
create or replace function public.school_ranking(p_limit int default 50)
returns table (region text, school text, members int, score int, top_nickname text, top_elo int)
language sql stable security definer set search_path = public as $$
  with ranked as (
    select region, school, nickname, elo,
           row_number() over (partition by region, school order by elo desc, created_at) as rn,
           count(*) over (partition by region, school) as members
    from profiles
    where school <> '' and age_confirmed_at is not null
  )
  select region, school, max(members)::int,
         round(avg(elo) filter (where rn <= 5))::int as score,
         max(nickname) filter (where rn = 1), max(elo) filter (where rn = 1)
  from ranked
  group by region, school
  order by score desc, max(members) desc
  limit least(greatest(p_limit, 1), 200);
$$;

-- 학교 이름 자동완성: 이미 등록된 학교 (동네 우선)
create or replace function public.list_schools(p_region text default null)
returns table (region text, school text, members int)
language sql stable security definer set search_path = public as $$
  select region, school, count(*)::int
  from profiles
  where school <> ''
  group by region, school
  order by (region = coalesce(p_region, region)) desc, count(*) desc
  limit 300;
$$;

revoke execute on function public.school_ranking(int) from public;
revoke execute on function public.list_schools(text) from public;
grant execute on function public.school_ranking(int) to anon, authenticated;
grant execute on function public.list_schools(text) to anon, authenticated;

-- 온라인 기능(매칭·던지기·친구 등 모든 RPC)은 나이 확인한 사람만
create or replace function public._me() returns uuid
language plpgsql stable security definer set search_path = public as $$
declare uid uuid := auth.uid(); confirmed timestamptz;
begin
  if uid is null then raise exception 'NOT_SIGNED_IN'; end if;
  select age_confirmed_at into confirmed from profiles where id = uid;
  if not found then raise exception 'NO_PROFILE'; end if;
  if confirmed is null then raise exception 'AGE_REQUIRED'; end if;
  return uid;
end $$;
revoke execute on function public._me() from public, anon, authenticated;
