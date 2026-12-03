// Elo → 티어. 시작 점수(1000)는 실버.
// icon: 배지 그림(assets/tiers), color: style.css 의 티어 색 토큰
export const TIERS = [
  { id: 'bronze',   name: '브론즈',   min: 0 },
  { id: 'silver',   name: '실버',     min: 950 },
  { id: 'gold',     name: '골드',     min: 1050 },
  { id: 'platinum', name: '플래티넘', min: 1150 },
  { id: 'diamond',  name: '다이아',   min: 1250 },
  { id: 'master',   name: '마스터',   min: 1400 },
].map((t) => ({ ...t, icon: `assets/tiers/tier-${t.id}.svg`, color: `var(--tier-${t.id})` }));

// { ...tier, next: 다음 티어 | null, progress: 0~1 (다음 티어까지), toNext: 남은 점수 }
export function tierOf(elo) {
  let i = TIERS.length - 1;
  while (i > 0 && elo < TIERS[i].min) i--;
  const tier = TIERS[i];
  const next = TIERS[i + 1] ?? null;
  const floor = i === 0 ? Math.min(elo, TIERS[1].min - 100) : tier.min;
  const progress = next ? Math.max(0, Math.min(1, (elo - floor) / (next.min - floor))) : 1;
  return { ...tier, next, progress, toNext: next ? next.min - elo : 0 };
}

export function tierIcon(tier) {
  const img = document.createElement('img');
  img.src = tier.icon;
  img.alt = '';
  return img;
}

// 작은 티어 배지 요소: 배지 그림 + 이름 (+ 점수)
export function tierBadge(elo, { score = false } = {}) {
  const t = tierOf(elo);
  const el = document.createElement('span');
  el.className = 'tier';
  el.append(tierIcon(t), score ? `${t.name} ${elo.toLocaleString('ko-KR')}` : t.name);
  return el;
}
