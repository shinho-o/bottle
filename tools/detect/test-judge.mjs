// 판정기 테스트 9개 (9단계 판정 규칙). 기준선 설정과 지금 설정(추적·보정 켬) 둘 다에서 통과해야 한다.
//   node tools/detect/test-judge.mjs
import assert from 'node:assert/strict';
import { CONFIG } from '../../js/config.js';
import { createJudge, SUCCESS, FAIL } from '../../js/games/bottle.js';

const STEP = CONFIG.DETECT_INTERVAL_MS;
const BASE = { ...CONFIG, TRACK_ENABLED: false, CALIBRATE_ENABLED: false, SMOOTH_FRAMES: 1 };

// 상자 하나로 프레임 만들기. kind: 'stand' | 'lie' | null(못 잡음)
function frame(kind, { dx = 0, dy = 0, held = false } = {}) {
  if (!kind) return { bottle: null, bottles: [], others: [], maxBottleScore: 0.2 };
  const bbox = kind === 'stand'
    ? (held ? { x: 290 + dx, y: 120 + dy, w: 70, h: 180 } : { x: 300 + dx, y: 250 + dy, w: 60, h: 150 })
    : { x: 260 + dx, y: 340 + dy, w: 150, h: 60 };
  const ratio = bbox.h / bbox.w;
  const b = { cls: 'bottle', score: 0.8, bbox, ratio, standing: ratio >= CONFIG.STANDING_RATIO };
  return { bottle: b, bottles: [b], others: [], maxBottleScore: 0.8 };
}

// script: [[ms, frameFn(t)], ...] 구간별로 STEP 간격 프레임을 넣는다.
function run(cfg, script) {
  const judge = createJudge(cfg);
  let t = 0;
  let s;
  for (const [ms, fn] of script) {
    for (const end = t + ms; t < end; t += STEP) {
      s = judge.update(fn(t), t);
      if (s.done) return s;
    }
  }
  // 창이 끝날 때까지 못 잡음
  while (!s.done) { s = judge.update(frame(null), t); t += STEP; }
  return s;
}

const held = () => frame('stand', { held: true });
const stand = () => frame('stand');
const tests = {
  '정상 성공': [[450, held], [450, () => frame(null)], [1500, stand]],
  '깜빡임(한 프레임 놓침은 던짐 아님)': [[450, held], [150, () => frame(null)], [9000, held]],
  '짧은 놓침 허용': [[450, held], [450, () => frame(null)], [450, stand], [300, () => frame(null)], [900, stand]],
  '긴 놓침은 끊음': [[450, held], [450, () => frame(null)], [600, stand], [750, () => frame(null)], [600, stand], [9000, () => frame('lie')]],
  '흔들림(계속 움직임)': [[450, held], [450, () => frame(null)], [9000, (t) => frame('stand', { dy: (Math.floor(t / STEP) % 2) * 40 })]],
  '짧게 섬': [[450, held], [450, () => frame(null)], [600, stand], [9000, () => frame('lie')]],
  '누움': [[450, held], [450, () => frame(null)], [9000, () => frame('lie')]],
  '손떨림 허용': [[450, held], [450, () => frame(null)], [1500, (t) => frame('stand', { dx: (Math.floor(t / STEP) % 3) * 2, dy: (Math.floor(t / STEP) % 2) * 3 })]],
  '안 던짐': [[9000, held]],
};
const expect = {
  '정상 성공': [SUCCESS, 'stood'],
  '깜빡임(한 프레임 놓침은 던짐 아님)': [FAIL, 'never-left'],
  '짧은 놓침 허용': [SUCCESS, 'stood'],
  '긴 놓침은 끊음': [FAIL, 'short'],
  '흔들림(계속 움직임)': [FAIL, 'unstable'],
  '짧게 섬': [FAIL, 'short'],
  '누움': [FAIL, 'no-standing'],
  '손떨림 허용': [SUCCESS, 'stood'],
  '안 던짐': [FAIL, 'never-left'],
};

let pass = 0;
let fail = 0;
for (const [label, cfg] of [['기준선', BASE], ['지금 설정', CONFIG]]) {
  for (const [name, script] of Object.entries(tests)) {
    try {
      const s = run(cfg, script);
      assert.deepEqual([s.verdict, s.reason], expect[name]);
      pass++;
    } catch (err) {
      fail++;
      console.log(`✗ [${label}] ${name}: ${err.message.split('\n')[0]}`);
    }
  }
}
console.log(`판정 테스트: ${pass} 통과, ${fail} 실패 (9개 × 설정 2개)`);
process.exitCode = fail ? 1 : 0;
