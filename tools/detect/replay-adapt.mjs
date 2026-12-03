// 자동 보정(js/detect/adapt.js) 효과 재생.
//   node tools/detect/replay-adapt.mjs [트레이스 폴더·파일 ...]   (기본: traces/angle)
// 트레이스의 던지기를 순서대로 판정하고, 끝날 때마다 사람 확정을 넣는다(정답 그대로 = 정직한 사용자).
// 같은 기기에서 계속 쓰는 상황: 상태를 이어 가며, 20번 던질 때마다 하루가 지난 것으로 본다.
// 비교: 자동 보정 끔 / 켬(정직) / 켬(조작: 성공을 계속 "아님"으로 누름) / 켬(무작위로 20% 잘못 누름)
import { readdirSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG } from '../../js/config.js';
import { createJudge } from '../../js/games/bottle.js';
import { traceFrameToFrame } from '../../js/detect/trace.js';
import { emptyAdapt, adaptValue, applyFeedback } from '../../js/detect/adapt.js';
import { loadTrace } from './replay.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const PER_DAY = 20;

function files(args) {
  const paths = args.length ? args : [join(HERE, 'traces', 'angle')];
  return paths.flatMap((p) => (statSync(p).isDirectory()
    ? readdirSync(p).filter((f) => f.endsWith('.json')).sort().map((f) => join(p, f))
    : [p]));
}

function runThrow(trace, th, cfg, state) {
  const judge = createJudge(cfg, { adaptFn: (pose) => adaptValue(state, pose, cfg) });
  for (const f of trace.frames) {
    if (f.t < th.start) continue;
    const s = judge.update(traceFrameToFrame(f), f.t);
    if (s.done) return s;
  }
  return null;
}

// human: (expected, ai) => 사람이 확정한 결과
function simulate(list, cfg, human, seed = 1) {
  let state = emptyAdapt();
  let ok = 0;
  let n = 0;
  let i = 0;
  let rnd = seed;
  const rand = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  const late = { ok: 0, n: 0 }; // 각 트레이스 뒤쪽 절반 (보정이 쌓인 뒤)
  for (const trace of list) {
    trace.throws.forEach((th, k) => {
      if (!th.expected) return;
      const s = runThrow(trace, th, cfg, state);
      if (!s) return;
      n++;
      const right = s.verdict === th.expected;
      if (right) ok++;
      if (k >= trace.throws.length / 2) { late.n++; if (right) late.ok++; }
      const confirmed = human(th.expected, s.verdict, rand);
      state = applyFeedback(state, s.summary, confirmed, cfg, Math.floor(i / PER_DAY)).state;
      i++;
    });
  }
  const ks = Object.entries(state.buckets).map(([b, v]) => `${b}:${v.k.toFixed(2)}`).join(' ');
  return { acc: ok / n, late: late.ok / late.n, n, ks };
}

const ON = { ...CONFIG, ADAPT_ENABLED: true };
const list = files(process.argv.slice(2)).map(loadTrace);
const honest = (exp) => exp;
const cheat = (exp, ai) => (ai === 'success' ? 'fail' : exp); // 성공이 나오면 무조건 "아님"
const noisy = (exp, ai, rand) => (rand() < 0.2 ? (exp === 'success' ? 'fail' : 'success') : exp);

const pct = (v) => `${(v * 100).toFixed(1)}%`;
const rows = [
  ['자동 보정 끔', simulate(list, { ...CONFIG, ADAPT_ENABLED: false }, honest)],
  ['켬 · 정직한 확정', simulate(list, ON, honest)],
  ['켬 · 20% 잘못 누름', simulate(list, ON, noisy)],
  ['켬 · 성공을 늘 "아님" (조작)', simulate(list, ON, cheat)],
];
console.log('| 설정 | 정확도(전체) | 뒤쪽 절반 | 던지기 | 최종 배율 k (피치 구간) |');
console.log('|---|---|---|---|---|');
for (const [name, r] of rows) console.log(`| ${name} | ${pct(r.acc)} | ${pct(r.late)} | ${r.n} | ${r.ks || '-'} |`);
