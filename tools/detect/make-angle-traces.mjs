// 촬영 각도별 합성 트레이스.  node tools/detect/make-angle-traces.mjs
// js/detect/angle.js 원기둥 모델로 자세(피치·롤)마다 서 있는 병·누운 병(방향 무작위)의 상자를 만든다.
//   피치 0/15/30/45/60/75°, 롤 0/±15/±30° → 30개 트레이스, 각 24번 던짐 (성공 12 · 실패 12 번갈아)
//   던질 때마다 병 종류(높이/지름 1.35 낮고 넓은 병, 2.2 1.5L, 2.6 500ml, 3.4 가는 병)와
//   거리(지름 70px 가까움 / 40px 보통 / 22px 멂, 멀수록 상자 흔들림 큼)를 바꾼다.
//   손에 든 병(보정)은 손 때문에 상자가 8% 넓게 잡힌다고 둔다. 폰 기울기 값은 ±2° 오차.
// 결과: tools/detect/traces/angle/angle-p{피치}-r{롤}.json
import { writeFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { projectBottle } from '../../js/detect/angle.js';

const OUT = join(dirname(fileURLToPath(import.meta.url)), 'traces', 'angle');
const THROWS = 24;
const INTERVAL = 150;
const BOTTLES = [1.35, 2.2, 2.6, 3.4];
const DIST = [70, 40, 22];

function mulberry32(seed) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

function makeTrace(pitch, roll, seed) {
  const u = mulberry32(seed);
  const gauss = () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u());
  const frames = [];
  const throws = [];
  let t = 1000;
  const pose = { pitch, roll };
  const tick = () => {
    t += INTERVAL + gauss() * 8;
    const f = { t: r1(t), ms: 40, b: [], o: [], mx: 0, p: [r1(pitch + gauss() * 2), r1(roll + gauss() * 2)] };
    frames.push(f);
    return f;
  };
  // 상자 하나 넣기. D: 지름(px), cx·bottom: 아래쪽 중심, widen: 손 때문에 넓어지는 비율
  const emit = (f, A, D, cx, bottom, opts, { drop = 0.05, widen = 1, score = 0.75 } = {}) => {
    if (u() < drop) return;
    const sd = 0.03 + 0.5 / D;
    const box = projectBottle(A, pose, opts);
    const w = box.w * D * widen * (1 + gauss() * sd);
    const h = box.h * D * (1 + gauss() * sd);
    const s = Math.min(0.99, score + gauss() * 0.07);
    if (s < 0.5) return;
    f.b.push([r1(cx - w / 2), r1(bottom - h), r1(w), r1(h), r3(s)]);
    f.mx = Math.max(f.mx, r3(s));
  };

  for (let k = 0; k < THROWS; k++) {
    const A = BOTTLES[Math.floor(u() * BOTTLES.length)];
    const D = DIST[Math.floor(u() * DIST.length)];
    const success = k % 2 === 0;
    const yaw = u() * 180;
    for (let end = t + 1000; t < end;) tick(); // 쉬는 중 (병 없음)
    const start = t + 1;
    const heldMs = 300 + u() * 600;
    const flightMs = 400 + u() * 300;
    throws.push({ start: r1(start), expected: success ? 'success' : 'fail', live: null, A, D, yaw: success ? null : r1(yaw) });
    while (t < start + 8600) {
      const f = tick();
      const e = t - start;
      if (e < heldMs) emit(f, A, D * 1.2, 320, 300, {}, { widen: 1.08, score: 0.8 });
      else if (e < heldMs + flightMs) { /* 날아가는 중: 못 잡음 */ }
      else if (success) emit(f, A, D, 300 + (k % 3) * 20, 400, {});
      else emit(f, A, D, 300 + (k % 3) * 20, 405, { lying: true, yaw }, { drop: 0.25, score: 0.65 });
    }
  }
  return {
    format: 'bottle-trace',
    version: 1,
    createdAt: '2026-12-04T00:00:00.000Z',
    source: 'synthetic',
    name: `angle-p${pitch}-r${roll}`,
    note: `피치 ${pitch}° 롤 ${roll}°. 병 종류·거리 무작위, 실패는 누운 방향 무작위`,
    video: { w: 640, h: 480 },
    config: { DETECT_INTERVAL_MS: INTERVAL },
    throws,
    frames,
  };
}

mkdirSync(OUT, { recursive: true });
let seed = 11;
for (const pitch of [0, 15, 30, 45, 60, 75]) {
  for (const roll of [0, 15, -15, 30, -30]) {
    const tr = makeTrace(pitch, roll, 5000 + seed++ * 104729);
    writeFileSync(join(OUT, `${tr.name}.json`), JSON.stringify(tr));
  }
}
console.log('각도 트레이스 30개 생성:', OUT);
