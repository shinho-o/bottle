// 트레이스: 감지 결과를 프레임별 숫자로 기록한다. 영상·이미지는 절대 넣지 않는다.
//
// 형식 (format: 'bottle-trace', version: 1)
// {
//   format, version, createdAt, source: 'camera-check' | 'synthetic', name, note,
//   video: { w, h },
//   config: { 기록할 때의 판정 상수 일부 },
//   throws: [{ start: t, expected: 'success'|'fail'|null, live: { verdict, reason } | null }],
//   frames: [{
//     t: 캡처 시각(ms, performance.now 기준),
//     ms: 감지에 걸린 시간,
//     b: [[x, y, w, h, score], ...]          // score ≥ MIN_SCORE 병
//     o: [[cls, x, y, w, h, score], ...]     // 다른 물체(꽃병·컵·기준 미달 병 등, score ≥ DEBUG_OTHER_MIN_SCORE)
//     mx: 이 프레임 bottle 최고 score (기준 미달 포함),
//     roi: 1 이면 확대 감지를 함께 함 (생략 가능),
//     p: [pitch, roll] 폰 자세(도, 기울기 센서를 쓸 수 있을 때만. 판정·트레이스에만 쓰고 따로 저장·전송 안 함),
//     j: 판정 상태 'waiting-leave' | 'tracking' | 'done' (연습 던지기 중일 때만)
//   }]
// }
// 재생할 때는 frames를 판정기 프레임({ bottles, others, maxBottleScore })으로 되돌린다: traceFrameToFrame

export const TRACE_FORMAT = 'bottle-trace';
export const TRACE_VERSION = 1;

const r1 = (v) => Math.round(v * 10) / 10;
const r3 = (v) => Math.round(v * 1000) / 1000;

export function frameToTrace(result, t, ms, judgePhase) {
  const f = {
    t: r1(t),
    ms: r1(ms ?? 0),
    b: (result.bottles ?? []).map((b) => [r1(b.bbox.x), r1(b.bbox.y), r1(b.bbox.w), r1(b.bbox.h), r3(b.score)]),
    o: (result.others ?? []).map((o) => [o.cls, r1(o.bbox.x), r1(o.bbox.y), r1(o.bbox.w), r1(o.bbox.h), r3(o.score)]),
    mx: r3(result.maxBottleScore ?? 0),
  };
  if (result.roi) f.roi = 1;
  if (result.pose) f.p = [r1(result.pose.pitch), r1(result.pose.roll)];
  if (judgePhase) f.j = judgePhase;
  return f;
}

export function traceFrameToFrame(f) {
  const box = (x, y, w, h) => ({ x, y, w, h });
  const bottles = (f.b ?? []).map(([x, y, w, h, score]) => ({
    cls: 'bottle', score, bbox: box(x, y, w, h), ratio: w > 0 ? h / w : 0,
  }));
  bottles.sort((a, b) => b.score - a.score);
  const others = (f.o ?? []).map(([cls, x, y, w, h, score]) => ({
    cls, score, bbox: box(x, y, w, h), ratio: w > 0 ? h / w : 0,
  }));
  const pose = f.p ? { pitch: f.p[0], roll: f.p[1] } : null;
  return { bottle: bottles[0] ?? null, bottles, others, maxBottleScore: f.mx ?? 0, pose };
}

// 판정 상수 중 트레이스에 같이 남길 것
const CONFIG_KEYS = [
  'MIN_SCORE', 'STANDING_RATIO', 'STANDING_HOLD_MS', 'THROW_WINDOW_MS', 'LEAVE_MIN_MS', 'DROPOUT_GRACE_MS',
  'STILL_MAX_SHIFT', 'STILL_MAX_RESIZE', 'DETECT_INTERVAL_MS', 'TRACK_ENABLED', 'CALIBRATE_ENABLED',
  'SMOOTH_FRAMES', 'ROI_ENABLED', 'ANGLE_ENABLED', 'ADAPT_ENABLED',
];

// 카메라가 켜져 있는 동안 프레임을 모은다. 최대 maxFrames개 (넘으면 오래된 것부터 버림)
export function createTraceRecorder(cfg) {
  let frames = [];
  let throws = [];
  let video = { w: 0, h: 0 };

  return {
    add(result, t, ms, judgePhase, videoSize) {
      if (videoSize) video = videoSize;
      frames.push(frameToTrace(result, t, ms, judgePhase));
      if (frames.length > cfg.TRACE_MAX_FRAMES) {
        frames = frames.slice(frames.length - cfg.TRACE_MAX_FRAMES);
        const first = frames[0].t;
        throws = throws.filter((th) => th.start >= first);
      }
    },
    markThrow(start) {
      const th = { start: r1(start), expected: null, live: null };
      throws.push(th);
      return th;
    },
    clear() {
      frames = [];
      throws = [];
    },
    get frameCount() {
      return frames.length;
    },
    get throwCount() {
      return throws.length;
    },
    toJSON(extra = {}) {
      return {
        format: TRACE_FORMAT,
        version: TRACE_VERSION,
        createdAt: new Date().toISOString(),
        source: 'camera-check',
        name: '',
        note: '',
        ...extra,
        video,
        config: Object.fromEntries(CONFIG_KEYS.map((k) => [k, cfg[k]])),
        throws: throws.map((th) => ({ ...th })),
        frames,
      };
    },
  };
}

// 브라우저에서 JSON 파일로 내려받기
export function downloadJson(obj, filename) {
  const blob = new Blob([JSON.stringify(obj)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
