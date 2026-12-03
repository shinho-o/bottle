// 내 병 기준 보정: "던지기 시작"을 누른 직후(병을 세워 든 상태) 몇 프레임의
// 높이/너비 비율과 크기를 기억해서, 서 있음 기준을 그 병에 맞춘다.
//   기준 = max(CALIB_MIN_RATIO, 보정 비율 × CALIB_RATIO_FACTOR)
//   보정 비율이 CALIB_VALID_MIN_RATIO보다 낮으면(세워 들지 않았음) 고정 기준 STANDING_RATIO를 쓴다.
import { median, longSide } from './geometry.js';

export function createCalibration(cfg) {
  const ratios = [];
  const sizes = [];
  let closed = false;

  return {
    // 던지기 전 프레임의 내 병을 넣는다. 던진 뒤(left)에는 더 받지 않는다.
    observe(bottle, left) {
      if (closed) return;
      if (left || ratios.length >= cfg.CALIB_FRAMES) {
        closed = true;
        return;
      }
      if (!bottle) return;
      ratios.push(bottle.ratio);
      sizes.push(longSide(bottle.bbox));
    },
    get ratio() {
      return ratios.length ? median(ratios) : null;
    },
    get size() {
      return sizes.length ? median(sizes) : null;
    },
    get valid() {
      return ratios.length > 0 && median(ratios) >= cfg.CALIB_VALID_MIN_RATIO;
    },
    threshold() {
      if (!cfg.CALIBRATE_ENABLED || !this.valid) return cfg.STANDING_RATIO;
      return Math.max(cfg.CALIB_MIN_RATIO, this.ratio * cfg.CALIB_RATIO_FACTOR);
    },
  };
}
