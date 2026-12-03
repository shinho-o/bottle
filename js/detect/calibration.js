// 내 병 기준 보정: "던지기 시작"을 누른 직후(병을 세워 든 상태) 몇 프레임의
// 높이/너비 비율과 크기, 폰 자세(있으면)를 기억해서 서 있음 기준을 그 병·그 각도에 맞춘다.
//
//   자세를 모를 때: 기준 = max(CALIB_MIN_RATIO, 보정 비율 × CALIB_RATIO_FACTOR)
//   자세를 알 때(ANGLE_ENABLED): 원기둥 모델(angle.js)로 병의 높이/지름을 거꾸로 구해
//     "이 각도에서 누운 병이 가질 수 있는 최대 비율"과 "서 있는 병 예상 비율" 사이(기하 평균)를 기준으로.
//     둘이 너무 가까우면 ambiguous(이 각도에선 구분 어려움)
//   보정 비율이 CALIB_VALID_MIN_RATIO보다 낮으면(세워 들지 않았음) 고정 기준 STANDING_RATIO
//   adaptFn(보정 자세) → 기기에 쌓인 사람 확정으로 스스로 맞춘 배율 k (adapt.js), 기준 × exp(k)
import { median, longSide } from './geometry.js';
import { angleThreshold, solveAspect } from './angle.js';

export function createCalibration(cfg, adaptFn = () => 0) {
  const ratios = [];
  const sizes = [];
  const pitches = [];
  const rolls = [];
  let closed = false;
  let cache = null; // { key, result }

  function poseCal() {
    return pitches.length ? { pitch: median(pitches), roll: median(rolls) } : null;
  }

  return {
    // 던지기 전 프레임의 내 병과 그때 폰 자세를 넣는다. 던진 뒤(left)에는 더 받지 않는다.
    observe(bottle, left, pose) {
      if (closed) return;
      if (left || ratios.length >= cfg.CALIB_FRAMES) {
        closed = true;
        return;
      }
      if (!bottle) return;
      ratios.push(bottle.ratio);
      sizes.push(longSide(bottle.bbox));
      if (pose) {
        pitches.push(Math.abs(pose.pitch));
        rolls.push(Math.abs(pose.roll));
      }
    },
    get ratio() {
      return ratios.length ? median(ratios) : null;
    },
    get size() {
      return sizes.length ? median(sizes) : null;
    },
    get pose() {
      return poseCal();
    },
    // 세워 든 병으로 보정했는지. 자세를 알면 롤 때문에 비율이 낮아진 것을 감안해
    // 원기둥 모델로 구한 병의 높이/지름으로 본다 (롤 30°면 500ml 병도 상자 비율 1.27).
    get valid() {
      if (!ratios.length) return false;
      const pc = poseCal();
      if (cfg.ANGLE_ENABLED && pc) return solveAspect(median(ratios), pc) >= cfg.ANGLE_VALID_MIN_ASPECT;
      return median(ratios) >= cfg.CALIB_VALID_MIN_RATIO;
    },
    // 지금 자세(poseNow, 없으면 보정 때 자세)에서의 기준. { threshold, ambiguous, mode }
    detail(poseNow) {
      if (!cfg.CALIBRATE_ENABLED || !this.valid) {
        return { threshold: cfg.STANDING_RATIO, ambiguous: false, mode: 'fixed' };
      }
      const pc = poseCal();
      const scale = Math.exp(adaptFn(pc));
      if (cfg.ANGLE_ENABLED && pc) {
        const now = poseNow ? { pitch: Math.abs(poseNow.pitch), roll: Math.abs(poseNow.roll) } : pc;
        // 자세는 1° 단위로 묶어 다시 계산하지 않게
        const key = `${Math.round(now.pitch)}|${Math.round(now.roll)}|${ratios.length}`;
        if (!cache || cache.key !== key) cache = { key, result: angleThreshold(this.ratio, pc, now, cfg) };
        const r = cache.result;
        return { ...r, threshold: r.threshold * scale, threshold0: r.threshold, mode: 'angle' };
      }
      const t = Math.max(cfg.CALIB_MIN_RATIO, this.ratio * cfg.CALIB_RATIO_FACTOR);
      return { threshold: t * scale, ambiguous: false, mode: 'calib', threshold0: t };
    },
    threshold(poseNow) {
      return this.detail(poseNow).threshold;
    },
  };
}
