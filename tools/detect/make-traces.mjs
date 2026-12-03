// 합성 트레이스 묶음 만들기.  node tools/detect/make-traces.mjs
// 실제 카메라 기록이 아니라, 실제로 겪은 실패 유형을 숫자로 흉내 낸 것이다.
// 시나리오마다 시드를 바꿔 THROWS번 던진 기록을 한 파일(트레이스)에 담는다.
// 결과는 tools/detect/traces/synthetic-*.json (같은 시드면 항상 같은 파일)
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'traces');
const THROWS = 12;
const W = 640;
const H = 480;
const MIN_SCORE = 0.5;   // config.js MIN_SCORE와 같게
const OTHER_MIN = 0.4;   // config.js DEBUG_OTHER_MIN_SCORE와 같게
const INTERVAL = 150;

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeRand(seed) {
  const u = mulberry32(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  return {
    u,
    range: (a, b) => a + (b - a) * u(),
    gauss: (sd = 1) => gauss() * sd,
    chance: (p) => u() < p,
  };
}

const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

// 한 물체를 이 프레임에 감지된 것으로 넣는다. box = { cx, bottom, w, h } (아래쪽 중심 기준)
// sizeSd: 크기 흔들림(비율), posSd: 위치 흔들림(px), score: [평균, 표준편차]
function emit(frame, R, cls, box, { sizeSd = 0.03, posSd = 2, score = [0.75, 0.08], drop = 0 } = {}) {
  if (R.chance(drop)) return;
  const w = Math.max(4, box.w * (1 + R.gauss(sizeSd)));
  const h = Math.max(4, box.h * (1 + R.gauss(sizeSd)));
  const cx = box.cx + R.gauss(posSd);
  const bottom = box.bottom + R.gauss(posSd);
  const x = Math.max(0, cx - w / 2);
  const y = Math.max(0, bottom - h);
  const s = Math.min(0.99, Math.max(0.05, score[0] + R.gauss(score[1])));
  if (cls === 'bottle' && s >= MIN_SCORE) frame.b.push([r1(x), r1(y), r1(w), r1(h), r3(s)]);
  else if (s >= OTHER_MIN) frame.o.push([cls, r1(x), r1(y), r1(w), r1(h), r3(s)]);
  if (cls === 'bottle') frame.mx = Math.max(frame.mx, r3(s));
}

// 시나리오 공통 흐름: 세워 들기(시작 누름) → 던짐(날아감) → 착지 후 → 다음 던지기 전 쉬기
// sc = { held(f,R,k), flight(f,R,k), landed(f,R,k,ms), idle(f,R), background(f,R), heldMs, flightMs }
function runScenario(sc, seed) {
  const R = makeRand(seed);
  const frames = [];
  const throws = [];
  let t = 1000;
  const tick = () => {
    t += INTERVAL + R.gauss(8);
    const f = { t: r1(t), ms: r1(40 + R.range(0, 25)), b: [], o: [], mx: 0 };
    frames.push(f);
    return f;
  };
  for (let i = 0; i < THROWS; i++) {
    const k = i; // 던지기 번호 (위치 변화용)
    // 쉬는 중
    for (let end = t + 1200; t < end;) {
      const f = tick();
      sc.background?.(f, R, k);
      sc.idle?.(f, R, k);
    }
    const start = t + 1;
    const heldMs = R.range(...(sc.heldMs ?? [300, 900]));
    const flightMs = R.range(...(sc.flightMs ?? [400, 700]));
    throws.push({ start: r1(start), expected: sc.expected, live: null });
    while (t < start + 8600) {
      const f = tick();
      const e = t - start;
      sc.background?.(f, R, k);
      if (e < heldMs) sc.held(f, R, k, e);
      else if (e < heldMs + flightMs) sc.flight?.(f, R, k, e - heldMs);
      else sc.landed(f, R, k, e - heldMs - flightMs);
    }
  }
  return { frames, throws };
}

// ── 공통 조각
const TALL = { w: 58, h: 150 };        // 500ml 생수병 정도 (높이/너비 2.6)
const held = (size = TALL, k = 0) => ({ cx: 300 + (k % 3) * 20, bottom: 330, w: size.w * 1.15, h: size.h * 1.15 }); // 손에 든 병: 약간 크고 손 때문에 넓음
const spot = (k, size = TALL) => ({ cx: 260 + (k % 4) * 40, bottom: 400, w: size.w, h: size.h });
const lying = (k, size = TALL) => ({ cx: 270 + (k % 4) * 40, bottom: 405, w: size.h * 0.95, h: size.w * 1.05 });
const flight = (f, R) => {
  // 날아가는 중: 대부분 못 잡고, 가끔 비스듬한 상자
  if (R.chance(0.3)) emit(f, R, 'bottle', { cx: R.range(200, 440), bottom: R.range(200, 380), w: 90, h: 80 }, { score: [0.55, 0.06] });
};
const idleLying = (f, R, k) => emit(f, R, 'bottle', lying(k), { score: [0.6, 0.1], drop: 0.4 });

const scenarios = {
  // 1. 정상 성공
  'normal-success': {
    expected: 'success',
    note: '키 큰 병(2.6)을 세워 들고 던짐 → 바로 섬',
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.8, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', spot(k), { score: [0.8, 0.07], drop: 0.05 }),
    idle: idleLying,
  },
  // 1-2. 빨리 던져 바로 앞에 섬 (사라진 시간이 짧음)
  'quick-flip-success': {
    expected: 'success',
    note: '손 바로 아래로 빨리 던져(0.15~0.35초) 섬. 사라진 시간이 LEAVE_MIN_MS(250ms) 근처',
    flightMs: [150, 350],
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.8, 0.06] }),
    flight: () => {},
    landed: (f, R, k) => emit(f, R, 'bottle', { ...spot(k), cx: held(TALL, k).cx }, { score: [0.8, 0.07], drop: 0.05 }),
    idle: idleLying,
  },
  // 2. 정상 실패 (누움)
  'normal-fall': {
    expected: 'fail',
    note: '던져서 누움',
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.8, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', lying(k), { score: [0.62, 0.1], drop: 0.3 }),
    idle: idleLying,
  },
  // 3. 깜빡임: 서 있지만 자주 놓치고 상자가 가끔 넓게 튐
  flicker: {
    expected: 'success',
    note: '서 있는데 감지가 자주 끊기고(25%), 가끔 상자가 넓게 튐(10%, 비율 1.3 정도)',
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.75, 0.08] }),
    flight,
    landed: (f, R, k) => {
      if (R.chance(0.1)) emit(f, R, 'bottle', { ...spot(k), w: TALL.w * 2, h: TALL.h * 0.95 }, { score: [0.6, 0.05] });
      else emit(f, R, 'bottle', spot(k), { score: [0.68, 0.1], drop: 0.25 });
    },
    idle: idleLying,
  },
  // 4. 섰다가 넘어짐
  'stand-then-fall': {
    expected: 'fail',
    note: '착지 후 0.4~0.8초 흔들리며 서 있다가 넘어짐',
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.8, 0.06] }),
    flight,
    landed: (f, R, k, ms) => {
      const standFor = 400 + ((k * 137) % 400);
      if (ms < standFor) emit(f, R, 'bottle', { ...spot(k), cx: spot(k).cx + Math.sin(ms / 60) * 6 }, { score: [0.75, 0.08] });
      else emit(f, R, 'bottle', lying(k), { score: [0.6, 0.1], drop: 0.3 });
    },
    idle: idleLying,
  },
  // 5. 손에 든 병: 기울였다가 손에 든 채 세워 듦 (안 던짐)
  'held-in-hand': {
    expected: 'fail',
    note: '시작 후 병을 기울였다(0.5초) 손에 든 채 다시 세워 들고 있음. 손떨림 작음',
    heldMs: [300, 600],
    flightMs: [500, 700],
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.72, 0.08] }),
    flight: (f, R, k) => emit(f, R, 'bottle', { ...held(TALL, k), w: 150, h: 110 }, { score: [0.6, 0.08] }),
    landed: (f, R, k, ms) => {
      const sway = Math.sin(ms / 400) * 8; // 천천히 흔들리는 손
      emit(f, R, 'bottle', { ...held(TALL, k), cx: held(TALL, k).cx + sway, bottom: 330 + sway / 2 }, { score: [0.68, 0.08], posSd: 2.5 });
    },
    idle: idleLying,
  },
  // 6. 멀리 작은 병
  'small-far': {
    expected: 'success',
    note: '카메라에서 멀리 둔 작은 병(높이 60px). score가 기준(0.5) 근처라 자주 끊기고 상자 흔들림 큼',
    held: (f, R, k) => emit(f, R, 'bottle', { cx: 320, bottom: 300, w: 30, h: 75 }, { score: [0.6, 0.08], sizeSd: 0.07 }),
    flight: (f, R) => { if (R.chance(0.1)) emit(f, R, 'bottle', { cx: 320, bottom: 280, w: 35, h: 30 }, { score: [0.5, 0.05] }); },
    landed: (f, R, k) => emit(f, R, 'bottle', { cx: 300 + (k % 3) * 15, bottom: 320, w: 24, h: 60 }, { score: [0.56, 0.08], sizeSd: 0.08, posSd: 1.5 }),
    idle: (f, R, k) => emit(f, R, 'bottle', { cx: 310, bottom: 322, w: 58, h: 26 }, { score: [0.5, 0.08], drop: 0.5 }),
  },
  // 7·8. 병 두 개 (다른 병이 탁자에 계속 서 있음, score가 더 높음)
  'two-bottles-success': {
    expected: 'success',
    note: '탁자 오른쪽에 다른 병이 계속 서 있음(score 0.85). 던진 병은 섬',
    background: (f, R) => emit(f, R, 'bottle', { cx: 520, bottom: 395, w: 55, h: 135 }, { score: [0.86, 0.04], drop: 0.05 }),
    held: (f, R, k) => emit(f, R, 'bottle', { ...held(TALL, k), w: 80, h: 210 }, { score: [0.75, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', spot(k), { score: [0.72, 0.08], drop: 0.05 }),
    idle: idleLying,
  },
  'two-bottles-fall': {
    expected: 'fail',
    note: '탁자 오른쪽에 다른 병이 계속 서 있음(score 0.85). 던진 병은 누움',
    background: (f, R) => emit(f, R, 'bottle', { cx: 520, bottom: 395, w: 55, h: 135 }, { score: [0.86, 0.04], drop: 0.05 }),
    held: (f, R, k) => emit(f, R, 'bottle', { ...held(TALL, k), w: 80, h: 210 }, { score: [0.75, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', lying(k), { score: [0.62, 0.1], drop: 0.3 }),
    idle: idleLying,
  },
  // 9. 꽃병을 병으로 오인 (던진 병은 누움, 누운 병은 잘 안 잡힘)
  'vase-as-bottle-fall': {
    expected: 'fail',
    note: '뒤쪽 꽃병이 가끔 병(0.5~0.6)으로 잡힘. 던진 병은 누웠고 누운 병은 25%만 잡힘',
    background: (f, R) => {
      if (R.chance(0.7)) emit(f, R, 'bottle', { cx: 120, bottom: 250, w: 45, h: 95 }, { score: [0.56, 0.04] });
      else emit(f, R, 'vase', { cx: 120, bottom: 250, w: 45, h: 95 }, { score: [0.6, 0.06] });
    },
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.8, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', lying(k), { score: [0.6, 0.08], drop: 0.75 }),
    idle: idleLying,
  },
  // 10. 서 있는 병을 꽃병·컵으로 오인
  'bottle-as-vase-success': {
    expected: 'success',
    note: '선 병이 병(45%)·꽃병(30%)·컵(15%)으로 번갈아 잡힘, 10%는 못 잡음',
    held: (f, R, k) => emit(f, R, 'bottle', held(TALL, k), { score: [0.75, 0.06] }),
    flight,
    landed: (f, R, k) => {
      const u = R.u();
      if (u < 0.45) emit(f, R, 'bottle', spot(k), { score: [0.65, 0.07] });
      else if (u < 0.75) emit(f, R, 'vase', spot(k), { score: [0.6, 0.08] });
      else if (u < 0.9) emit(f, R, 'cup', spot(k), { score: [0.55, 0.06] });
    },
    idle: idleLying,
  },
  // 11·12. 낮고 넓은 병 (높이/너비 1.35)
  'squat-success': {
    expected: 'success',
    note: '낮고 넓은 병(1.35)이 섬. 고정 기준 1.5로는 서 있음이 안 됨',
    held: (f, R, k) => emit(f, R, 'bottle', held({ w: 100, h: 135 }, k), { score: [0.75, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', spot(k, { w: 100, h: 135 }), { score: [0.75, 0.07], drop: 0.05 }),
    idle: (f, R, k) => emit(f, R, 'bottle', lying(k, { w: 100, h: 135 }), { score: [0.6, 0.1], drop: 0.4 }),
  },
  'squat-fall': {
    expected: 'fail',
    note: '낮고 넓은 병(1.35)이 누움',
    held: (f, R, k) => emit(f, R, 'bottle', held({ w: 100, h: 135 }, k), { score: [0.75, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', lying(k, { w: 100, h: 135 }), { score: [0.62, 0.1], drop: 0.3 }),
    idle: (f, R, k) => emit(f, R, 'bottle', lying(k, { w: 100, h: 135 }), { score: [0.6, 0.1], drop: 0.4 }),
  },
  // 13. 누운 병이 세로로 보임 (카메라 쪽을 향해 누워서 상자가 세로로 김)
  'lying-looks-tall': {
    expected: 'fail',
    note: '키 큰 병(2.8)이 카메라 방향으로 누워 상자 비율이 1.6~1.7. 고정 기준 1.5로는 서 있음으로 보임',
    held: (f, R, k) => emit(f, R, 'bottle', held({ w: 64, h: 180 }, k), { score: [0.8, 0.06] }),
    flight,
    landed: (f, R, k) => emit(f, R, 'bottle', { cx: 300 + (k % 3) * 30, bottom: 410, w: 62, h: 102 }, { score: [0.62, 0.08], drop: 0.1 }),
    idle: idleLying,
  },
  // 14. 안 던짐
  'never-thrown': {
    expected: 'fail',
    note: '시작을 누르고 병을 탁자에 내려놓기만 함 (계속 서 있음)',
    heldMs: [9000, 9000],
    held: (f, R, k) => emit(f, R, 'bottle', spot(k), { score: [0.8, 0.06], drop: 0.03 }),
    landed: () => {},
    idle: (f, R, k) => emit(f, R, 'bottle', spot(k), { score: [0.8, 0.06], drop: 0.03 }),
  },
};

mkdirSync(OUT, { recursive: true });
let seed = 1;
for (const [name, sc] of Object.entries(scenarios)) {
  const { frames, throws } = runScenario(sc, 1000 + seed++ * 7919);
  const trace = {
    format: 'bottle-trace',
    version: 1,
    createdAt: '2026-12-03T00:00:00.000Z',
    source: 'synthetic',
    name,
    note: sc.note,
    video: { w: W, h: H },
    config: { MIN_SCORE, DETECT_INTERVAL_MS: INTERVAL },
    throws,
    frames,
  };
  writeFileSync(join(OUT, `synthetic-${name}.json`), JSON.stringify(trace));
  console.log(`${name}: ${throws.length}번 던지기, ${frames.length} 프레임`);
}
