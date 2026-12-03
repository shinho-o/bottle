// 대학교 랭킹 — 이름 표기 통일, 별칭, 바꾸기 제한, 랭킹 기준
// 같은 대학이 "서울대학교", "서울 대학교", "서울대" 처럼 갈라져 랭킹이 쪼개지지 않게 한다.
// ⚠ 서버(supabase/005_university.sql 의 _normalize_university, set_university)도 같은 규칙이다. 바꿀 때는 둘 다 바꾼다.
// 실명·학번·학과는 받지 않는다. 대학교 이름만.

export const UNIVERSITY_MAX_LEN = 30;
export const UNIVERSITY_MIN_LEN = 2;
// 대학 점수: 서로 다른 상대 3명 이상과 온라인 랭킹 경기를 한 학생(친선전·기권 경기 제외) 중 상위 5명 평균 Elo.
// 그런 학생이 3명 이상인 대학만 순위에 올린다. (랭킹 표시 기준이라 여기 둔다. 서버 함수에 인자로 넘긴다.)
// 상대 수 기준: 부계정 한두 개로 만든 경기로는 대학 점수에 못 들어가게.
export const UNIVERSITY_TOP_N = 5;
export const UNIVERSITY_MIN_MEMBERS = 3;
export const UNIVERSITY_MIN_OPPONENTS = 3;

// 🎯 이번 주 도전: 혼자 도전 10번 던지기에서 AI·사람 둘 다 성공인 던지기만 대학 점수로 센다.
// ⚠ 서버(supabase/006_university_challenge.sql submit_challenge)가 같은 값으로 강제한다. 바꿀 때 둘 다.
export const CHALLENGE_THROWS = 10;          // 한 번 제출 = 혼자 도전 한 판(10번)
export const CHALLENGE_MIN_SCORE = 0.5;      // AI 성공인데 최고 score 가 이보다 낮으면 무효(판정 기준 MIN_SCORE 와 같음)
export const CHALLENGE_MIN_GAP_SEC = 60;     // 연속 제출 최소 간격
export const CHALLENGE_DAILY_SUBMITS = 10;   // 하루(한국 날짜) 제출 횟수 상한
export const CHALLENGE_DAILY_POINTS = 50;    // 하루 점수 상한 (넘는 부분은 0점으로 기록)
// 대학교 바꾸기: 7일에 한 번. 정한 뒤 10분 안에는 오타를 고칠 수 있다(시계는 처음 정한 때 기준).
export const UNIVERSITY_LOCK_DAYS = 7;
export const UNIVERSITY_FIX_MINUTES = 10;

// 초·중·고등학교는 받지 않는다 (대학교 전용 랭킹)
const NOT_UNIVERSITY = /(초등학교|중학교|고등학교|초|중|고)$/;

// 자주 쓰는 다른 이름 → 대표 이름. 키는 표기 통일을 거친 뒤의 소문자 이름.
export const UNIVERSITY_ALIASES = {
  카이스트: 'KAIST', 한국과학기술원: 'KAIST', kaist: 'KAIST',
  포스텍: 'POSTECH', 포항공대: 'POSTECH', 포항공과대: 'POSTECH', postech: 'POSTECH',
  유니스트: 'UNIST', 울산과학기술원: 'UNIST', unist: 'UNIST',
  지스트: 'GIST', 광주과학기술원: 'GIST', gist: 'GIST',
  디지스트: 'DGIST', 대구경북과학기술원: 'DGIST', dgist: 'DGIST',
  시립대: '서울시립대',
  한국예술종합학교: '한예종',
  이대: '이화여대',
  숙대: '숙명여대',
  연대: '연세대',
  고대: '고려대',
  성대: '성균관대',
  외대: '한국외대', 한국외국어대: '한국외대',
  서울과학기술대: '서울과기대',
  홍대: '홍익대',
  중대: '중앙대',
  건대: '건국대',
  카톨릭대: '가톨릭대',
  한국방송통신대: '방송대', 방통대: '방송대',
};

export function normalizeUniversity(input) {
  let s = String(input ?? '').normalize('NFC').replace(/\s+/g, '');
  s = s.replace(/[^0-9A-Za-z가-힣()·&.\-]/g, '');     // 이모지·특수문자 제거
  s = s.replace(/대학교/g, '대');                        // 고려대학교세종캠퍼스 → 고려대세종캠퍼스
  s = s.replace(/대학$/, '대');                          // 한양대학 → 한양대
  s = s.replace(/캠퍼스/g, '캠');                        // 고려대세종캠퍼스 → 고려대세종캠
  s = s.replace(/여자대$/, '여대');                      // 이화여자대 → 이화여대
  s = UNIVERSITY_ALIASES[s.toLowerCase()] ?? s;
  return s.slice(0, UNIVERSITY_MAX_LEN);
}

// 저장 전 확인. 문제 없으면 null, 있으면 화면에 보일 문구
export function universityError(name) {
  if (!name) return null; // 빈 값 = 설정 지우기
  if ([...name].length < UNIVERSITY_MIN_LEN) return '대학교 이름을 두 글자 이상 적어 주세요.';
  if (NOT_UNIVERSITY.test(name)) return '대학교만 등록할 수 있어요. (초·중·고등학교는 안 돼요)';
  return null;
}

// 대학교를 name 으로 바꿀 수 있는지 (서버 set_university 와 같은 규칙)
// profile: { university, universityLast, universityChangedAt }
// 반환: { ok, daysLeft, startsLock } — startsLock: 저장하면 7일 잠금이 새로 시작됨
export function universityChange(profile, name, now = Date.now()) {
  const cur = profile?.university ?? '';
  const last = profile?.universityLast ?? '';
  const at = profile?.universityChangedAt ? Date.parse(profile.universityChangedAt) : null;
  if (name === cur || name === '' || name === last) return { ok: true, daysLeft: 0, startsLock: false };
  if (at !== null && now - at < UNIVERSITY_FIX_MINUTES * 60_000) return { ok: true, daysLeft: 0, startsLock: false };
  const unlockAt = at === null ? 0 : at + UNIVERSITY_LOCK_DAYS * 86_400_000;
  if (now < unlockAt) return { ok: false, daysLeft: Math.ceil((unlockAt - now) / 86_400_000), startsLock: false };
  return { ok: true, daysLeft: 0, startsLock: true };
}

export function lockedError(daysLeft) {
  return Object.assign(
    new Error(`대학교는 ${UNIVERSITY_LOCK_DAYS}일에 한 번만 바꿀 수 있어요. ${daysLeft}일 뒤에 바꿀 수 있어요.`),
    { code: 'UNIVERSITY_LOCKED', daysLeft },
  );
}

// 대학 Elo 집계에 들어가는지: 서로 다른 상대 수 (서버가 계산해 opponents 로 준다)
export const isActive = (p) => (p.opponents ?? 0) >= UNIVERSITY_MIN_OPPONENTS;

// 혼자 도전 던지기 기록 → 대학 점수 (서버와 같은 계산. 화면 미리보기용)
// throws: [{ ai: 'success'|'fail', confirmed: 'success'|'fail', score }]
export function challengePoints(throws) {
  return throws.filter((t) => t.ai === 'success' && t.confirmed === 'success' && t.score >= CHALLENGE_MIN_SCORE).length;
}

// 한국 시간 기준 이번 주 월요일 (YYYY-MM-DD)
export function kstWeekStart(now = Date.now()) {
  const kst = new Date(now + 9 * 3600_000);
  const day = (kst.getUTCDay() + 6) % 7; // 월=0
  kst.setUTCDate(kst.getUTCDate() - day);
  return kst.toISOString().slice(0, 10);
}
