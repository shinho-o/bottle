// COCO-SSD 로드와 병 감지
// tf, cocoSsd는 index.html에서 CDN으로 불러온 전역 객체다.
import { CONFIG } from './config.js';

let model = null;

export async function loadDetector() {
  if (model) return model;
  if (typeof tf === 'undefined' || typeof cocoSsd === 'undefined') {
    throw new Error('TensorFlow.js 또는 COCO-SSD를 불러오지 못했습니다. 인터넷 연결을 확인해 주세요.');
  }
  await tf.ready();
  model = await cocoSsd.load({ base: CONFIG.MODEL_BASE });
  return model;
}

export function backendName() {
  return typeof tf !== 'undefined' ? tf.getBackend() : '-';
}

// 한 프레임 감지.
// 반환: { bottle: 가장 score 높은 병(없으면 null), bottles: 기준 통과한 병 목록, others: 디버그용 다른 물체 }
export async function detectFrame(video) {
  if (!model) throw new Error('모델이 아직 로드되지 않았습니다.');
  const minRaw = Math.min(CONFIG.MIN_SCORE, CONFIG.DEBUG_OTHER_MIN_SCORE);
  const preds = await model.detect(video, 20, minRaw);

  const bottles = [];
  const others = [];
  for (const p of preds) {
    const [x, y, w, h] = p.bbox;
    const item = {
      cls: p.class,
      score: p.score,
      bbox: { x, y, w, h },
      ratio: w > 0 ? h / w : 0,
    };
    if (p.class === 'bottle' && p.score >= CONFIG.MIN_SCORE) {
      item.standing = item.ratio >= CONFIG.STANDING_RATIO;
      bottles.push(item);
    } else if (p.score >= CONFIG.DEBUG_OTHER_MIN_SCORE) {
      others.push(item);
    }
  }
  bottles.sort((a, b) => b.score - a.score);
  return { bottle: bottles[0] || null, bottles, others };
}
