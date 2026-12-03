// 병 추적기: 던지기 시작 때 잡은 병을 IoU·위치로 따라간다.
//
// - 던지기 전(left=false): 세워 든 병 중 가장 큰 것을 "내 병"으로 잡는다. (손에 든 병이 카메라에 가장 가깝다)
//   같은 동안 내 병이 아닌 자리에 잡힌 병은 "다른 병"(방해물)으로 기억한다.
// - 던진 뒤(left=true): 마지막 위치와 IoU가 높거나 가까운 병을 계속 따라간다.
//   TRACK_LOST_MS 넘게 놓치면(날아갔다 떨어짐) 다른 자리에서 다시 찾되,
//   방해물 자리의 병과 크기가 너무 다른 병은 고르지 않는다.
// - 병을 놓친 프레임에 같은 자리에서 꽃병·컵으로 잡히면 그 상자를 병으로 친다.
import { iou, centerDist, longSide } from './geometry.js';

export function createTracker(cfg) {
  let box = null;        // 마지막으로 본 내 병 상자
  let lastSeen = -Infinity;
  const distractors = []; // { bbox, hits }

  function matches(a, b) {
    return iou(a, b) >= cfg.TRACK_MIN_IOU || centerDist(a, b) <= longSide(b) * cfg.TRACK_MAX_JUMP;
  }

  function isDistractor(b) {
    return distractors.some((d) => iou(d.bbox, b) >= cfg.TRACK_DISTRACTOR_IOU);
  }

  function noteDistractor(b) {
    const d = distractors.find((x) => iou(x.bbox, b) >= cfg.TRACK_DISTRACTOR_IOU);
    if (d) {
      d.hits++;
      d.bbox = b;
    } else if (distractors.length < 8) {
      distractors.push({ bbox: b, hits: 1 });
    }
  }

  function nearest(list, ref) {
    let best = null;
    let bestD = Infinity;
    for (const c of list) {
      const d = centerDist(c.bbox, ref);
      if (d < bestD) { bestD = d; best = c; }
    }
    return best;
  }

  return {
    // cands: score 기준 통과한 병들 [{ bbox, score, ratio, cls }], aliases: 꽃병·컵 등
    // refSize: 보정된 병 긴 변(px, 없으면 null)
    // 반환: { bottle, reacquired }
    step(cands, aliases, now, left, refSize) {
      let picked = null;
      let reacquired = false;
      const recent = box && now - lastSeen <= cfg.TRACK_LOST_MS;

      if (recent) {
        // 다른 병 자리에 있는 병은 내 병과 거의 겹칠 때만 같은 병으로 본다
        const near = cands.filter((c) => matches(c.bbox, box)
          && (!isDistractor(c.bbox) || iou(c.bbox, box) >= cfg.TRACK_DISTRACTOR_IOU));
        // 여러 개면 IoU가 가장 큰 것, 같으면 가까운 것
        near.sort((a, b) => iou(b.bbox, box) - iou(a.bbox, box) || centerDist(a.bbox, box) - centerDist(b.bbox, box));
        picked = near[0] || null;
      }

      if (!picked && !recent) {
        // 처음 잡거나 오래 놓쳐서 다시 찾기
        let pool = cands.filter((c) => !isDistractor(c.bbox));
        if (refSize) {
          // 크기가 비슷한 병을 먼저 고른다. 없으면 크기가 달라도 받는다
          // (멀리 떨어지면 손에 든 병보다 훨씬 작게 보인다: 가짜 카메라 측정에서 0.42배)
          const similar = pool.filter((c) => {
            const k = longSide(c.bbox) / refSize;
            return k >= cfg.TRACK_SIZE_MIN && k <= cfg.TRACK_SIZE_MAX;
          });
          if (similar.length) pool = similar;
        }
        if (pool.length) {
          if (!box) {
            // 처음: 세워 든 병 중 가장 큰 것, 없으면 가장 큰 것
            const area = (c) => c.bbox.w * c.bbox.h;
            const standing = pool.filter((c) => c.ratio >= cfg.STANDING_RATIO);
            const from = standing.length ? standing : pool;
            picked = from.reduce((a, b) => (area(b) > area(a) ? b : a));
          } else {
            picked = nearest(pool, box);
            reacquired = true;
          }
        }
      }

      if (!picked && box && now - lastSeen <= cfg.TRACK_LOST_MS) {
        // 내 병 자리에서 꽃병·컵 등으로 잡혔으면 병으로 친다
        const alias = aliases
          .filter((a) => iou(a.bbox, box) >= cfg.TRACK_ALIAS_MIN_IOU)
          .sort((a, b) => b.score - a.score)[0];
        if (alias) picked = { ...alias, aliasOf: alias.cls };
      }

      if (!left) {
        for (const c of cands) if (c !== picked) noteDistractor(c.bbox);
      }

      // 놓쳤다가(1프레임 이상) 다시 잡았는데 병 아래쪽이 크게 옮겨졌으면 "자리를 옮겼다"(빨리 던져서 바로 앞에 섬)
      let moved = false;
      if (picked && box && now - lastSeen > cfg.DETECT_INTERVAL_MS * 1.5) {
        const dy = Math.abs(picked.bbox.y + picked.bbox.h - (box.y + box.h));
        const dx = Math.abs(picked.bbox.x + picked.bbox.w / 2 - (box.x + box.w / 2));
        moved = Math.hypot(dx, dy) >= Math.min(picked.bbox.h, box.h) * cfg.TRACK_MOVED_FRAC;
      }

      if (picked) {
        box = picked.bbox;
        lastSeen = now;
      }
      return { bottle: picked, reacquired, moved };
    },
    get distractorCount() {
      return distractors.length;
    },
  };
}
