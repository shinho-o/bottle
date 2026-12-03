// 감지 성능 기록: 최근 프레임의 감지 시간 평균, 실제 FPS, 자동 감지 간격
export function createPerfMeter(cfg) {
  let items = []; // { t, ms, roiMs }
  let roiCount = 0;
  let frames = 0;

  const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);

  return {
    warmupMs: null,
    record(t, ms, roiMs = 0) {
      items.push({ t, ms, roiMs });
      if (items.length > cfg.PERF_WINDOW) items.shift();
      frames++;
      if (roiMs) roiCount++;
    },
    reset() {
      items = [];
      roiCount = 0;
      frames = 0;
    },
    get avgMs() {
      return avg(items.map((i) => i.ms));
    },
    // 확대 감지를 한 프레임의 확대 감지 시간 평균
    get avgRoiMs() {
      return avg(items.filter((i) => i.roiMs).map((i) => i.roiMs));
    },
    get roiShare() {
      return frames ? roiCount / frames : 0;
    },
    get fps() {
      if (items.length < 2) return 0;
      const span = items[items.length - 1].t - items[0].t;
      return span > 0 ? ((items.length - 1) * 1000) / span : 0;
    },
    get frames() {
      return frames;
    },
    // 다음 감지까지 간격: 느린 기기에서는 감지 시간에 맞춰 늘린다 (상한 DETECT_INTERVAL_MAX_MS)
    interval() {
      if (!cfg.ADAPT_INTERVAL || items.length < 3) return cfg.DETECT_INTERVAL_MS;
      const want = this.avgMs * cfg.ADAPT_HEADROOM;
      return Math.round(Math.min(cfg.DETECT_INTERVAL_MAX_MS, Math.max(cfg.DETECT_INTERVAL_MS, want)));
    },
  };
}
