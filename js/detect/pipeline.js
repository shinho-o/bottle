// 판정기 앞단: 한 프레임의 감지 결과에서 "판정할 병 하나"를 고르고 서 있는지 정한다.
//   추적(TRACK_ENABLED) → 보정(CALIBRATE_ENABLED) → 안정화(SMOOTH_FRAMES) 순서.
// 모두 끄면 예전 동작과 같다: score 최고 병, 높이/너비 ≥ STANDING_RATIO 이면 서 있음.
import { createTracker } from './tracker.js';
import { createCalibration } from './calibration.js';
import { createSmoother } from './smoothing.js';

const ratioOf = (bbox) => (bbox.w > 0 ? bbox.h / bbox.w : 0);

function normalize(item, cls = 'bottle') {
  return { cls: item.cls ?? cls, score: item.score ?? 1, bbox: item.bbox, ratio: item.ratio ?? ratioOf(item.bbox) };
}

// frame = { bottle, bottles, others } (detector.js의 detectFrame 결과 또는 트레이스 재생 프레임)
export function frameCandidates(frame, cfg) {
  const bottles = (frame.bottles ?? (frame.bottle ? [frame.bottle] : [])).map((b) => normalize(b));
  const aliasSet = new Set(cfg.TRACK_ALIAS_CLASSES ?? []);
  const aliases = (frame.others ?? [])
    .filter((o) => aliasSet.has(o.cls) && o.score >= cfg.TRACK_ALIAS_MIN_SCORE)
    .map((o) => normalize(o, o.cls));
  return { bottles, aliases };
}

export function createBottlePipeline(cfg) {
  const tracker = cfg.TRACK_ENABLED ? createTracker(cfg) : null;
  const calib = createCalibration(cfg);
  const smoother = createSmoother(cfg);

  return {
    calib,
    // left: 판정기가 "던졌다"고 본 뒤면 true
    // 반환: 판정할 병 { bbox, score, ratio, smoothRatio, standing, cls } 또는 null
    step(frame, now, left) {
      const { bottles, aliases } = frameCandidates(frame, cfg);
      let picked;
      let reacquired = false;
      let moved = false;
      if (tracker) {
        const r = tracker.step(bottles, aliases, now, left, cfg.CALIBRATE_ENABLED ? calib.size : null);
        picked = r.bottle;
        reacquired = r.reacquired;
        moved = r.moved;
      } else {
        picked = bottles.reduce((a, b) => (!a || b.score > a.score ? b : a), null);
      }
      calib.observe(picked, left);
      if (!picked) return null;
      // 안정화는 던진 뒤에만: 던지기 전에 쓰면 날아가는 순간의 '누움' 프레임이 가려져 던진 걸 놓친다.
      const smoothRatio = left ? smoother.push(picked.ratio, now, reacquired) : picked.ratio;
      const threshold = calib.threshold();
      return { ...picked, smoothRatio, threshold, standing: smoothRatio >= threshold, moved };
    },
  };
}
