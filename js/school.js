// 학교 이름 표기 통일: "서울 고등학교" → "서울고", "○○여자중학교" → "○○여중"
// 같은 학교가 여러 이름으로 갈라져 랭킹이 쪼개지지 않게 한다.
export function normalizeSchool(input) {
  let s = String(input ?? '').replace(/\s+/g, '').trim();
  const rules = [
    [/여자고등학교$/, '여고'], [/여자중학교$/, '여중'],
    [/고등학교$/, '고'], [/중학교$/, '중'], [/초등학교$/, '초'],
    [/대학교$/, '대'], [/학교$/, ''],
  ];
  for (const [re, to] of rules) {
    if (re.test(s)) { s = s.replace(re, to); break; }
  }
  return s.slice(0, 30);
}

// 짧은 동네 이름: "서울 성동구" → "성동구"
export const shortRegion = (region) => String(region ?? '').split(' ').pop();
