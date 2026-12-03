// COCO-SSD 로드와 병 감지
// tf, cocoSsd는 index.html에서 CDN으로 불러온 전역 객체다.
import { CONFIG } from './config.js';
import { roiRect, mapRoiPreds, mergePreds, scanRect } from './detect/roi.js';

let model = null;
let loadPromise = null;
let roiCanvas = null;
const status = { state: 'idle', stage: '', startedAt: 0, error: null, warmupMs: null };

// 로딩 상태: state = idle | loading | ready | error
export function detectorStatus() {
  return { ...status, elapsedMs: status.startedAt ? performance.now() - status.startedAt : 0 };
}

// 첫 감지는 webgl 셰이더를 만드느라 오래 걸린다(수백 ms~수 초).
// 빈 이미지로 미리 한 번 돌려 두면 첫 던지기 프레임이 늦지 않다.
async function warmup(m) {
  const t0 = performance.now();
  const blank = tf.zeros([CONFIG.ROI_INPUT_SIZE, CONFIG.ROI_INPUT_SIZE, 3], 'int32');
  try {
    await m.detect(blank, 1, 0.99);
  } finally {
    blank.dispose();
  }
  return performance.now() - t0;
}

// 여러 곳에서 불러도 한 번만 로드한다. 실패하면 다음 호출 때 다시 시도한다.
export function loadDetector() {
  if (model) return Promise.resolve(model);
  if (!loadPromise) {
    status.state = 'loading';
    status.error = null;
    status.startedAt = performance.now();
    loadPromise = (async () => {
      if (typeof tf === 'undefined' || typeof cocoSsd === 'undefined') {
        throw new Error('TensorFlow.js 또는 COCO-SSD를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
      }
      status.stage = 'AI 엔진 준비';
      await tf.ready();
      status.stage = '모델 다운로드 · 준비';
      const m = await cocoSsd.load({ base: CONFIG.MODEL_BASE, modelUrl: CONFIG.MODEL_URL });
      if (CONFIG.WARMUP_ENABLED) {
        status.stage = 'AI 예열';
        try {
          status.warmupMs = await warmup(m);
        } catch (err) {
          console.warn('모델 예열 실패 (감지는 계속 됩니다)', err);
        }
      }
      model = m;
      status.state = 'ready';
      status.stage = '';
      return model;
    })().catch((err) => {
      loadPromise = null;
      status.state = 'error';
      status.error = err;
      throw err;
    });
  }
  return loadPromise;
}

export function isDetectorReady() {
  return model !== null;
}

export function backendName() {
  return typeof tf !== 'undefined' ? tf.getBackend() : '-';
}

// 관심 영역을 잘라 ROI_INPUT_SIZE 정사각형으로 늘려 감지한다.
async function detectRoi(video, rect, minRaw) {
  const S = CONFIG.ROI_INPUT_SIZE;
  if (!roiCanvas) {
    roiCanvas = document.createElement('canvas');
    roiCanvas.width = S;
    roiCanvas.height = S;
  }
  const ctx = roiCanvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(video, rect.x, rect.y, rect.side, rect.side, 0, 0, S, S);
  const preds = await model.detect(roiCanvas, 20, minRaw);
  return mapRoiPreds(preds, rect, S, video.videoWidth, video.videoHeight, CONFIG);
}

// 한 프레임 감지.
// opts.hint: 마지막으로 본 병 상자(작으면 그 주변을 확대 감지), opts.roi: false면 확대 감지 안 함
// opts.roiScale: 확대 배율 (생략하면 ROI_SCALE)
// opts.scan: 위치를 모를 때 확대 감지할 칸 번호 (프레임마다 하나씩 올려서 화면을 훑는다)
// 반환: {
//   bottle: 기준 통과한 병 중 score가 가장 높은 것(없으면 null),
//   bottles: 기준(score ≥ MIN_SCORE) 통과한 병 목록,
//   others: 다른 물체 (판정기가 꽃병·컵 오인 확인에 씀, 화면 표시는 SHOW_OTHER_OBJECTS),
//   maxBottleScore: 이 프레임에서 본 bottle의 최고 score (기준 미달 포함),
//   roi: 확대 감지한 영역 { x, y, side } 또는 null, fullMs / roiMs: 감지 시간
// }
export async function detectFrame(video, opts = {}) {
  if (!model) throw new Error('모델이 아직 로드되지 않았습니다.');
  const minRaw = Math.min(CONFIG.MIN_SCORE, CONFIG.DEBUG_OTHER_MIN_SCORE);
  const t0 = performance.now();
  let preds = await model.detect(video, 20, minRaw);
  const fullMs = performance.now() - t0;

  let rect = null;
  let roiMs = 0;
  if (CONFIG.ROI_ENABLED && opts.roi !== false) {
    rect = roiRect(opts.hint, video.videoWidth, video.videoHeight, CONFIG, opts.roiScale);
    if (!rect && !opts.hint && CONFIG.ROI_SCAN_ENABLED && opts.scan != null) {
      rect = scanRect(opts.scan, video.videoWidth, video.videoHeight, CONFIG);
    }
    if (rect) {
      const t1 = performance.now();
      preds = mergePreds(preds, await detectRoi(video, rect, minRaw), CONFIG);
      roiMs = performance.now() - t1;
    }
  }

  const bottles = [];
  const others = [];
  let maxBottleScore = 0;
  for (const p of preds) {
    const [x, y, w, h] = p.bbox;
    const item = {
      cls: p.class,
      score: p.score,
      bbox: { x, y, w, h },
      ratio: w > 0 ? h / w : 0,
      fromRoi: Boolean(p.fromRoi),
    };
    if (p.class === 'bottle') maxBottleScore = Math.max(maxBottleScore, p.score);
    if (p.class === 'bottle' && p.score >= CONFIG.MIN_SCORE) {
      item.standing = item.ratio >= CONFIG.STANDING_RATIO;
      bottles.push(item);
    } else if (p.score >= CONFIG.DEBUG_OTHER_MIN_SCORE) {
      others.push(item);
    }
  }
  bottles.sort((a, b) => b.score - a.score);
  return { bottle: bottles[0] || null, bottles, others, maxBottleScore, roi: rect, fullMs, roiMs };
}
