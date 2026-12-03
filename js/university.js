// 대학교 랭킹 — 이름 표기 통일과 랭킹 기준
// 같은 대학이 "서울대학교", "서울 대학교", "서울대" 처럼 갈라져 랭킹이 쪼개지지 않게 한다.
// ⚠ 서버(supabase/005_university.sql 의 _normalize_university)도 같은 규칙으로 한 번 더 정리한다. 바꿀 때는 둘 다 바꾼다.
// 실명·학번·학과는 받지 않는다. 대학교 이름만.

export const UNIVERSITY_MAX_LEN = 30;
export const UNIVERSITY_MIN_LEN = 2;
// 대학 대항 랭킹: 대학별 상위 5명 평균 Elo, 3명 이상 등록한 대학만 순위에 올린다.
// (판정·시간 상수가 아닌 랭킹 표시 기준이라 여기 둔다. 서버 함수에 인자로 넘긴다.)
export const UNIVERSITY_TOP_N = 5;
export const UNIVERSITY_MIN_MEMBERS = 3;

// 초·중·고등학교는 받지 않는다 (대학교 전용 랭킹)
const NOT_UNIVERSITY = /(초등학교|중학교|고등학교|초|중|고)$/;

export function normalizeUniversity(input) {
  let s = String(input ?? '').normalize('NFC').replace(/\s+/g, '');
  s = s.replace(/[^0-9A-Za-z가-힣()·&.\-]/g, '');     // 이모지·특수문자 제거
  s = s.replace(/대학교/g, '대');                        // 고려대학교세종캠퍼스 → 고려대세종캠퍼스
  s = s.replace(/대학$/, '대');                          // 한양대학 → 한양대
  s = s.replace(/캠퍼스/g, '캠');                        // 고려대세종캠퍼스 → 고려대세종캠
  return s.slice(0, UNIVERSITY_MAX_LEN);
}

// 저장 전 확인. 문제 없으면 null, 있으면 화면에 보일 문구
export function universityError(name) {
  if (!name) return null; // 빈 값 = 설정 지우기
  if ([...name].length < UNIVERSITY_MIN_LEN) return '대학교 이름을 두 글자 이상 적어 주세요.';
  if (NOT_UNIVERSITY.test(name)) return '대학교만 등록할 수 있어요. (초·중·고등학교는 안 돼요)';
  return null;
}
