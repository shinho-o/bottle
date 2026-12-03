// 판정 자동 보정: 사람이 "맞음/아님"으로 확정한 결과를 기기 안에 숫자로만 쌓아,
// 그 기기·그 각도(보정 때 피치 구간)에서 서 있음 기준을 조금씩 스스로 맞춘다.
//
// 상태: { version, buckets: { 'p30': { k, n, day, steps } } }
//   k: 기준 배율의 로그값. 기준 × exp(k). |k| ≤ ADAPT_MAX (과적합·조작 방지)
//   한 번에 ADAPT_STEP 이하, 하루 ADAPT_MAX_STEPS_PER_DAY 번까지만 움직인다.
// 판정 요약(summary)은 createJudge가 끝날 때 만든다:
//   { verdict, poseCal, calibValid, threshold0(보정 배율 적용 전 기준), streakRatio(성공 때 서 있던 비율 중앙값),
//     best1s(던진 뒤 1초 동안 계속 유지된 비율의 최댓값) }
// 규칙 (r = 비율 / threshold0 의 로그):
//   AI 성공·사람 아님 → 기준이 streakRatio 위로 가야 함: k를 r+여유 쪽으로 올림 (ADAPT_MAX 넘게 필요하면 못 고침 → 그대로)
//   AI 실패·사람 맞음(실제 성공) → 기준이 best1s 아래로 가야 함: k를 r−여유 쪽으로 내림
//   AI 성공·사람 맞음 → 기준이 streakRatio 아래여야 함: 넘어 있으면 내림 (잘못 누른 "아님"의 영향을 되돌림)
//   AI 실패·사람 맞음(실제 실패) → 기준이 best1s 위여야 함: 아래면 올림

let current = emptyAdapt();
export const judgeLog = { last: null }; // 마지막으로 끝난 판정 요약 (화면에서 확정 누를 때 씀)

export function emptyAdapt() {
  return { version: 1, buckets: {} };
}

export function setAdaptState(state) {
  current = state && state.version === 1 ? state : emptyAdapt();
}

export function getAdaptState() {
  return current;
}

export function bucketOf(poseCal, cfg) {
  if (!poseCal) return 'none';
  const b = Math.min(cfg.ADAPT_BUCKET_MAX, Math.floor(Math.abs(poseCal.pitch) / cfg.ADAPT_BUCKET_DEG) * cfg.ADAPT_BUCKET_DEG);
  return `p${b}`;
}

export function adaptValue(state, poseCal, cfg) {
  if (!cfg.ADAPT_ENABLED) return 0;
  return state.buckets[bucketOf(poseCal, cfg)]?.k ?? 0;
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// 사람 확정 하나를 반영한 새 상태와 무엇을 했는지 돌려준다. state는 바꾸지 않는다.
export function applyFeedback(state, summary, humanVerdict, cfg, day) {
  const none = (why) => ({ state, changed: false, why });
  if (!cfg.ADAPT_ENABLED) return none('off');
  if (!summary || !summary.calibValid || !summary.threshold0) return none('no-calib');
  if (summary.hold) return none('hold'); // 감지가 안 되는 각도: 기준 탓이 아님
  const key = bucketOf(summary.poseCal, cfg);
  const prev = state.buckets[key] ?? { k: 0, n: 0, day: null, steps: 0 };
  const b = { ...prev, n: prev.n + 1 };
  if (b.day !== day) { b.day = day; b.steps = 0; }
  const ai = summary.verdict;
  const log = (r) => Math.log(r / summary.threshold0);
  const M = cfg.ADAPT_MARGIN;
  let target = null; // k가 가야 할 쪽 (위로면 up)
  let up = false;
  if (ai === 'success' && summary.streakRatio) {
    if (humanVerdict === 'fail') { target = log(summary.streakRatio) + M; up = true; }
    else { target = log(summary.streakRatio) - M; up = false; }
  } else if (ai === 'fail' && summary.best1s) {
    if (humanVerdict === 'success') { target = log(summary.best1s) - M; up = false; }
    else { target = log(summary.best1s) + M; up = true; }
  }
  const save = (why) => ({ state: { ...state, buckets: { ...state.buckets, [key]: b } }, changed: false, why });
  if (target === null) return save('no-evidence');
  if (up ? target <= b.k : target >= b.k) return save('ok'); // 이미 그쪽에 있음
  if (Math.abs(target) > cfg.ADAPT_MAX && humanVerdict !== ai) return save('out-of-range'); // 각도 기준으로는 못 고치는 틀림
  if (b.steps >= cfg.ADAPT_MAX_STEPS_PER_DAY) return save('daily-limit');
  const step = clamp(target - b.k, -cfg.ADAPT_STEP, cfg.ADAPT_STEP);
  b.k = clamp(b.k + step, -cfg.ADAPT_MAX, cfg.ADAPT_MAX);
  b.steps++;
  return { state: { ...state, buckets: { ...state.buckets, [key]: b } }, changed: true, why: up ? 'up' : 'down' };
}
