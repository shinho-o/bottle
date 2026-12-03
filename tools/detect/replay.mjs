// 트레이스 재생: 기록된 감지 결과를 판정기(createJudge)에 다시 넣어 판정이 맞았는지 센다.
//
//   node tools/detect/replay.mjs                      # tools/detect/traces/*.json 전부, 기능별 비교 표
//   node tools/detect/replay.mjs 내트레이스.json ...  # 파일 지정
//   옵션: --md (마크다운 표) --detail (던지기별 결과) --only=all,baseline (보여 줄 설정)
//         --interval=300 (프레임을 솎아 느린 기기 흉내)
//
// 트레이스 형식은 js/detect/trace.js 참고. 정답(expected)이 없는 던지기는 정확도에서 뺀다.
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join, basename } from 'node:path';
import { CONFIG } from '../../js/config.js';
import { createJudge } from '../../js/games/bottle.js';
import { traceFrameToFrame } from '../../js/detect/trace.js';

const HERE = dirname(fileURLToPath(import.meta.url));

// 비교할 설정: 기준선(9단계 판정) / 기능 하나씩 / 전부 / 전부에서 하나씩 뺌(all-xxx) / 지금 설정
const OFF = {
  HAND_SAME_IOU: 0, TRACK_ENABLED: false, CALIBRATE_ENABLED: false, SMOOTH_FRAMES: 1 };
export const VARIANTS = {
  baseline: { ...OFF },
  track: { ...OFF, TRACK_ENABLED: true },
  calib: { ...OFF, CALIBRATE_ENABLED: true },
  smooth: { ...OFF, SMOOTH_FRAMES: 3 },
  all: { TRACK_ENABLED: true, CALIBRATE_ENABLED: true, SMOOTH_FRAMES: 3 },
  'all-track': { TRACK_ENABLED: false, CALIBRATE_ENABLED: true, SMOOTH_FRAMES: 3 },
  'all-calib': { TRACK_ENABLED: true, CALIBRATE_ENABLED: false, SMOOTH_FRAMES: 3 },
  'all-smooth': { TRACK_ENABLED: true, CALIBRATE_ENABLED: true, SMOOTH_FRAMES: 1 },
  'all-alias': { TRACK_ENABLED: true, CALIBRATE_ENABLED: true, SMOOTH_FRAMES: 3, TRACK_ALIAS_CLASSES: [] },
  'all-moved': { TRACK_ENABLED: true, CALIBRATE_ENABLED: true, SMOOTH_FRAMES: 3, TRACK_MOVED_FRAC: Infinity },
  'cur-grace': { DROPOUT_GRACE_FRAMES: 0 }, // 지금 설정에서 느린 기기 놓침 허용 늘리기만 끔
  'cur-noangle': { ANGLE_ENABLED: false }, // 기울기 센서 없음·권한 거부와 같음
  'cur-model': { ANGLE_MODEL_ENABLED: true, CALIB_RATIO_FACTOR: 0.75, CALIB_HIGH_PITCH: 999, HAND_SAME_IOU: 0 }, // 이전 커밋(98b3e52) 설정: 원기둥 모델 경계
  'cur-nohand': { HAND_SAME_IOU: 0 },
  'cur-f65': { CALIB_RATIO_FACTOR: 0.65 },
  'cur-nohigh': { CALIB_HIGH_PITCH: 999 },
  current: {}, // 지금 config.js 그대로
};

export function loadTrace(path) {
  const trace = JSON.parse(readFileSync(path, 'utf8'));
  if (trace.format !== 'bottle-trace') throw new Error(`${path}: bottle-trace 형식이 아닙니다`);
  return trace;
}

// 느린 기기 흉내: 프레임 간격이 interval(ms) 이상이 되도록 프레임을 솎아 낸다.
export function resample(trace, interval) {
  let last = -Infinity;
  const frames = trace.frames.filter((f) => {
    if (f.t - last < interval - 20) return false;
    last = f.t;
    return true;
  });
  return { ...trace, frames };
}

// 한 번의 던지기를 재생. 반환 { verdict, reason, frames } (프레임이 모자라면 verdict = null)
export function replayThrow(trace, th, cfg) {
  const judge = createJudge(cfg);
  let n = 0;
  for (const f of trace.frames) {
    if (f.t < th.start) continue;
    n++;
    const s = judge.update(traceFrameToFrame(f), f.t);
    if (s.done) return { verdict: s.verdict, reason: s.reason, frames: n, ms: s.elapsedMs };
  }
  return { verdict: null, reason: 'incomplete', frames: n };
}

export function replayTrace(trace, variants = VARIANTS) {
  const rows = [];
  for (const th of trace.throws ?? []) {
    const row = { start: th.start, expected: th.expected, live: th.live, results: {} };
    for (const [name, over] of Object.entries(variants)) {
      row.results[name] = replayThrow(trace, th, { ...CONFIG, ...over });
    }
    rows.push(row);
  }
  return rows;
}

function listFiles(args) {
  const paths = args.length ? args : [join(HERE, 'traces')];
  const out = [];
  for (const p of paths) {
    if (statSync(p).isDirectory()) {
      for (const f of readdirSync(p).sort()) if (f.endsWith('.json')) out.push(join(p, f));
    } else out.push(p);
  }
  return out;
}

function main() {
  const argv = process.argv.slice(2);
  const md = argv.includes('--md');
  const detail = argv.includes('--detail');
  const only = argv.find((a) => a.startsWith('--only='))?.slice(7).split(',');
  const files = listFiles(argv.filter((a) => !a.startsWith('--')));
  const variants = only ? Object.fromEntries(only.map((k) => [k, VARIANTS[k]])) : VARIANTS;
  const names = Object.keys(variants);

  const total = Object.fromEntries(names.map((n) => [n, { ok: 0, n: 0 }]));
  const table = [];
  const interval = Number(argv.find((a) => a.startsWith('--interval='))?.slice(11)) || 0;
  if (interval) console.log(`(프레임 간격 ${interval}ms로 솎아 재생: 느린 기기 흉내)`);
  for (const file of files) {
    const trace = interval ? resample(loadTrace(file), interval) : loadTrace(file);
    const rows = replayTrace(trace, variants);
    const labeled = rows.filter((r) => r.expected);
    const cells = {};
    for (const n of names) {
      const ok = labeled.filter((r) => r.results[n].verdict === r.expected).length;
      cells[n] = { ok, n: labeled.length };
      total[n].ok += ok;
      total[n].n += labeled.length;
    }
    const expected = [...new Set(labeled.map((r) => r.expected))].join('/') || '-';
    table.push({ name: trace.name || basename(file), expected, cells });
    if (detail) {
      console.log(`\n# ${trace.name || basename(file)} — ${trace.note ?? ''}`);
      rows.forEach((r, i) => {
        const res = names.map((n) => `${n}=${r.results[n].verdict ?? '?'}(${r.results[n].reason})`).join('  ');
        console.log(`  ${i + 1}. 정답 ${r.expected ?? '-'} | ${res}`);
      });
    }
  }

  const pct = (c) => (c.n ? `${c.ok}/${c.n}` : '-');
  const acc = (c) => (c.n ? `${((c.ok / c.n) * 100).toFixed(1)}%` : '-');
  if (md) {
    console.log(`| 트레이스 | 정답 | ${names.join(' | ')} |`);
    console.log(`|---|---|${names.map(() => '---').join('|')}|`);
    for (const t of table) console.log(`| ${t.name} | ${t.expected} | ${names.map((n) => pct(t.cells[n])).join(' | ')} |`);
    console.log(`| **정확도** | | ${names.map((n) => `**${acc(total[n])}**`).join(' | ')} |`);
  } else {
    const pad = (s, k) => String(s).padEnd(k);
    console.log(pad('트레이스', 26) + pad('정답', 9) + names.map((n) => pad(n, 10)).join(''));
    for (const t of table) console.log(pad(t.name, 26) + pad(t.expected, 9) + names.map((n) => pad(pct(t.cells[n]), 10)).join(''));
    console.log(pad('정확도', 35) + names.map((n) => pad(acc(total[n]), 10)).join(''));
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) main();
