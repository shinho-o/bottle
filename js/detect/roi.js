// 관심 영역 확대 감지 계산 (순수 함수, Node에서도 시험 가능)
// 모델은 입력을 300×300으로 줄여서 보므로, 640×480 화면에서 높이 60px 병은 약 37px로 작아진다.
// 병 주변을 잘라 300×300으로 넣으면 같은 병이 2~3배 크게 보인다.
import { iou, longSide } from './geometry.js';

// hint: 마지막으로 본 병 상자. 작을 때만 잘라 낼 정사각형 { x, y, side }을 돌려준다.
// scale: 잘라 낼 배율 (기본 ROI_SCALE, 못 찾을 때 바꿔 가며 다시 시도)
export function roiRect(hint, vw, vh, cfg, scale = cfg.ROI_SCALE) {
  if (!hint || !vw || !vh) return null;
  if (hint.h >= vh * cfg.ROI_SMALL_FRAC) return null;
  const minSide = Math.min(vw, vh) * cfg.ROI_MIN_SIDE_FRAC;
  const side = Math.min(Math.min(vw, vh), Math.max(minSide, longSide(hint) * scale));
  const cx = hint.x + hint.w / 2;
  const cy = hint.y + hint.h / 2;
  const x = Math.min(Math.max(0, cx - side / 2), vw - side);
  const y = Math.min(Math.max(0, cy - side / 2), vh - side);
  return { x, y, side };
}

// 병을 한 번도 못 봐서 위치를 모를 때: 화면을 겹치는 정사각형 칸으로 나눠 프레임마다 한 칸씩 확대 감지한다.
// i번째 칸 { x, y, side }. 칸 수는 scanTileCount.
function scanGrid(vw, vh, cfg) {
  const side = Math.min(vw, vh) * cfg.ROI_SCAN_SIDE_FRAC;
  const step = side * cfg.ROI_SCAN_STEP;
  const pos = (len) => {
    const out = [];
    for (let p = 0; p + side < len; p += step) out.push(p);
    out.push(len - side);
    return out;
  };
  const xs = pos(vw);
  const ys = pos(vh);
  return { side, xs, ys };
}

export function scanTileCount(vw, vh, cfg) {
  const g = scanGrid(vw, vh, cfg);
  return g.xs.length * g.ys.length;
}

export function scanRect(i, vw, vh, cfg) {
  if (!vw || !vh) return null;
  const g = scanGrid(vw, vh, cfg);
  const n = g.xs.length * g.ys.length;
  const k = ((i % n) + n) % n;
  return { x: g.xs[k % g.xs.length], y: g.ys[Math.floor(k / g.xs.length)], side: g.side };
}

// 잘라 낸 영역에서 나온 예측(입력 크기 기준)을 화면 좌표로 옮긴다.
// 잘린 가장자리에 걸친 상자(화면 가장자리가 아닌 곳)는 병이 잘렸을 수 있어 버린다.
export function mapRoiPreds(preds, rect, inputSize, vw, vh, cfg) {
  const k = rect.side / inputSize;
  const e = cfg.ROI_EDGE_PX;
  const out = [];
  for (const p of preds) {
    const [bx, by, bw, bh] = p.bbox;
    const touches =
      (bx <= e && rect.x > 0) ||
      (by <= e && rect.y > 0) ||
      (bx + bw >= inputSize - e && rect.x + rect.side < vw) ||
      (by + bh >= inputSize - e && rect.y + rect.side < vh);
    if (touches) continue;
    out.push({ ...p, bbox: [rect.x + bx * k, rect.y + by * k, bw * k, bh * k], fromRoi: true });
  }
  return out;
}

// 전체 감지와 확대 감지 결과를 합친다. 같은 종류이고 IoU가 높으면 score가 높은 쪽만 남긴다.
export function mergePreds(full, roi, cfg) {
  const toBox = ([x, y, w, h]) => ({ x, y, w, h });
  const out = [...full];
  for (const r of roi) {
    const i = out.findIndex((p) => p.class === r.class && iou(toBox(p.bbox), toBox(r.bbox)) >= cfg.ROI_MERGE_IOU);
    if (i < 0) out.push(r);
    else if (r.score > out[i].score) out[i] = r;
  }
  return out;
}
