// 각도 데이터(다른 워커가 만든 detections.jsonl: 합성 3D 렌더 + Objectron 실사에 실제 COCO-SSD를 돌린 결과)로
// 서 있음 경계 방식들을 프레임 단위로 비교한다.
//   node tools/detect/angle-data-eval.mjs <detections.jsonl> [--json]
// 방식:
//   fixed  : h/w ≥ STANDING_RATIO(1.5)
//   calib  : 보정만 (자세 모름) max(CALIB_MIN_RATIO, r0 × CALIB_RATIO_FACTOR)
//   angle  : 지금 설정 (원기둥 모델 + 자세)
//   angle-gm: 각도 모델에서 '구분 어려움'일 때도 기하 평균 경계를 씀
// r0(보정 비율) = 같은 조건(출처·병·피치·롤·거리, 실사는 같은 영상)의 서 있는 병 비율 중앙값 (없으면 손에 든 병, 없으면 보정 없음)
// 감지되지 않은 프레임은 정확도에서 빼고 '감지율'로 따로 센다.
import { readFileSync } from 'node:fs';
import { CONFIG } from '../../js/config.js';
import { median } from '../../js/detect/geometry.js';
import { angleThreshold, solveAspect, boxRatio, lyingMaxRatio } from '../../js/detect/angle.js';

const path = process.argv[2];
if (!path) { console.error('사용: node tools/detect/angle-data-eval.mjs <detections.jsonl>'); process.exit(1); }
const rows = readFileSync(path, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));

const top = (r) => (r.boxes ?? []).filter((b) => b.score >= CONFIG.MIN_SCORE).sort((a, b) => b.score - a.score)[0];
const groupKey = (r) => (r.source === 'objectron' ? `o|${r.clip}` : `s|${r.bottle}|${r.pitch}|${r.roll}|${r.distance_m}`);

// 조건별 보정 비율
const groups = new Map();
for (const r of rows) {
  const b = top(r);
  if (!b) continue;
  const g = groups.get(groupKey(r)) ?? { standing: [], held: [] };
  if (r.state === 'standing') g.standing.push(b.h / b.w);
  if (r.state === 'held') g.held.push(b.h / b.w);
  groups.set(groupKey(r), g);
}
function r0Of(r) {
  const g = groups.get(groupKey(r));
  if (!g) return null;
  if (g.standing.length) return median(g.standing);
  if (g.held.length) return median(g.held);
  return null;
}

function threshold(method, r) {
  const r0 = r0Of(r);
  const pose = { pitch: Math.abs(r.pitch), roll: Math.abs(r.roll ?? 0) };
  if (method === 'fixed' || !r0) return CONFIG.STANDING_RATIO;
  const cm = method.match(/^calib-f([\d.]+)(\+floor([\d.]+))?$/);
  if (cm) {
    let th = r0 >= CONFIG.CALIB_VALID_MIN_RATIO ? Math.max(CONFIG.CALIB_MIN_RATIO, r0 * Number(cm[1])) : CONFIG.STANDING_RATIO;
    if (cm[3] && pose.pitch >= 45) th = Math.max(th, Math.min(Number(cm[3]), r0 * 0.9));
    return th;
  }
  if (method === 'calib') {
    return r0 >= CONFIG.CALIB_VALID_MIN_RATIO ? Math.max(CONFIG.CALIB_MIN_RATIO, r0 * CONFIG.CALIB_RATIO_FACTOR) : CONFIG.STANDING_RATIO;
  }
  if (solveAspect(r0, pose) < CONFIG.ANGLE_VALID_MIN_ASPECT) return CONFIG.STANDING_RATIO;
  const a = angleThreshold(r0, pose, pose, CONFIG);
  if (method === 'angle-gm') return Math.sqrt(a.lyingMax * a.standExpected);
  return a.threshold;
}

const METHODS = (process.argv.find((a) => a.startsWith('--methods='))?.slice(10).split(',')) ?? ['fixed', 'calib', 'angle', 'angle-gm'];
const bucket = (p) => `${Math.floor(Math.abs(p) / 15) * 15}`;
const stats = {}; // key → { det, n, ok: {method: [ok, n]} }
function add(key, r, b) {
  const s = (stats[key] ??= { n: 0, det: 0, ok: Object.fromEntries(METHODS.map((m) => [m, [0, 0]])) });
  s.n++;
  if (!b) return;
  s.det++;
  const ratio = b.h / b.w;
  for (const m of METHODS) {
    const standing = ratio >= threshold(m, r);
    const right = r.state === 'standing' ? standing : !standing;
    s.ok[m][1]++;
    if (right) s.ok[m][0]++;
  }
}
for (const r of rows) {
  if (r.state !== 'standing' && r.state !== 'lying') continue;
  const b = top(r);
  const src = r.source === 'objectron' ? '실사' : '합성';
  add(`${src}|${r.state}|p${bucket(r.pitch)}`, r, b);
  add(`${src}|${r.state}|전체`, r, b);
}

const pct = ([ok, n]) => (n ? `${((ok / n) * 100).toFixed(0)}% (${ok}/${n})` : '-');
console.log(`| 출처 | 상태 | 피치 | 감지 | ${METHODS.join(' | ')} |`);
console.log(`|---|---|---|---|${METHODS.map(() => '---').join('|')}|`);
for (const key of Object.keys(stats).sort()) {
  const [src, state, p] = key.split('|');
  const s = stats[key];
  console.log(`| ${src} | ${state} | ${p.replace('p', '') + (p.startsWith('p') ? '°~' : '')} | ${s.det}/${s.n} | ${METHODS.map((m) => pct(s.ok[m])).join(' | ')} |`);
}

// 모델 검증: 실사 서 있는 병 비율(피치별 중앙값) vs 원기둥 모델 예상 (A는 피치 10~35° 실사에서 추정)
const real = rows.filter((r) => r.source === 'objectron' && top(r));
const lowA = median(real.filter((r) => Math.abs(r.pitch) <= 35).map((r) => {
  const b = top(r);
  return solveAspect(b.h / b.w, { pitch: Math.abs(r.pitch), roll: Math.abs(r.roll) });
}));
console.log(`\n실사 서 있는 병: 피치 10~35°에서 추정한 높이/지름 A = ${lowA.toFixed(2)}`);
console.log('| 피치 | n | 실사 h/w 중앙값 | 모델 예상 | 모델 누운 병 최대 |');
console.log('|---|---|---|---|---|');
for (let p = 10; p <= 75; p += 5) {
  const xs = real.filter((r) => Math.abs(Math.abs(r.pitch) - p) < 2.5).map((r) => top(r).h / top(r).w);
  if (!xs.length) continue;
  console.log(`| ${p}° | ${xs.length} | ${median(xs).toFixed(2)} | ${boxRatio(lowA, { pitch: p, roll: 0 }).toFixed(2)} | ${lyingMaxRatio(lowA, { pitch: p, roll: 0 }).toFixed(2)} |`);
}
