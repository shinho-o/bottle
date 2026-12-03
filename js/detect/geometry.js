// 상자 계산 도우미. bbox = { x, y, w, h } (영상 픽셀)

export function iou(a, b) {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.w, b.x + b.w);
  const y2 = Math.min(a.y + a.h, b.y + b.h);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

export function center(b) {
  return { cx: b.x + b.w / 2, cy: b.y + b.h / 2 };
}

export function centerDist(a, b) {
  const p = center(a);
  const q = center(b);
  return Math.hypot(p.cx - q.cx, p.cy - q.cy);
}

export const longSide = (b) => Math.max(b.w, b.h);

export function median(values) {
  if (!values.length) return NaN;
  const s = [...values].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
