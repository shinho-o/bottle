// 점수 안정화: 따라가는 병의 높이/너비 비율을 최근 N 프레임 중앙값으로 본다.
// 한두 프레임 상자가 튀어서 '서 있음'이 끊기는 것을 줄인다.
// 지연: N=3이면 서 있음으로 바뀌는 데 1프레임(약 150ms) 늦다. 1초 정지 규칙에는 영향 없음(시작만 늦어짐).
import { median } from './geometry.js';

export function createSmoother(cfg) {
  const n = Math.max(1, cfg.SMOOTH_FRAMES | 0);
  let values = [];
  let lastAt = -Infinity;

  return {
    // 병을 놓친 시간이 DROPOUT_GRACE_MS를 넘거나 다른 병으로 바뀌면 처음부터 다시 모은다.
    push(ratio, now, reset = false) {
      if (reset || now - lastAt > cfg.DROPOUT_GRACE_MS) values = [];
      values.push(ratio);
      if (values.length > n) values.shift();
      lastAt = now;
      return median(values);
    },
  };
}
