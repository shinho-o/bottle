// COCO-SSD 로드와 병 감지
// tf, cocoSsd는 index.html에서 CDN으로 불러온 전역 객체다.
import { CONFIG } from './config.js';

let model = null;
let loadPromise = null;
const status = { state: 'idle', stage: '', startedAt: 0, error: null };

// 로딩 상태: state = idle | loading | ready | error
export function detectorStatus() {
  return { ...status, elapsedMs: status.startedAt ? performance.now() - status.startedAt : 0 };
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
      model = await cocoSsd.load({ base: CONFIG.MODEL_BASE, modelUrl: CONFIG.MODEL_URL });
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

// 한 프레임 감지.
// 반환: {
//   bottle: 기준 통과한 병 중 score가 가장 높은 것(없으면 null),
//   bottles: 기준(score ≥ MIN_SCORE) 통과한 병 목록,
//   others: 디버그용 다른 물체,
//   maxBottleScore: 이 프레임에서 본 bottle의 최고 score (기준 미달 포함)
// }
export async function detectFrame(video) {
  if (!model) throw new Error('모델이 아직 로드되지 않았습니다.');
  const minRaw = Math.min(CONFIG.MIN_SCORE, CONFIG.DEBUG_OTHER_MIN_SCORE);
  const preds = await model.detect(video, 20, minRaw);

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
  return { bottle: bottles[0] || null, bottles, others, maxBottleScore };
}
