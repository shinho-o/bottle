// Elo → 티어. 시작 점수(1000)는 실버.
export const TIERS = [
  { id: 'bronze',   name: '브론즈',   icon: '🥉', min: 0,    color: '#b4774a' },
  { id: 'silver',   name: '실버',     icon: '🥈', min: 950,  color: '#cbd5e1' },
  { id: 'gold',     name: '골드',     icon: '🥇', min: 1050, color: '#facc15' },
  { id: 'platinum', name: '플래티넘', icon: '💠', min: 1150, color: '#5eead4' },
  { id: 'diamond',  name: '다이아',   icon: '💎', min: 1250, color: '#60a5fa' },
  { id: 'master',   name: '마스터',   icon: '👑', min: 1400, color: '#c084fc' },
];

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

// 작은 티어 배지 요소
export function tierBadge(elo) {
  const t = tierOf(elo);
  const el = document.createElement('span');
  el.className = 'tier-badge';
  el.style.setProperty('--tier', t.color);
  el.textContent = `${t.icon} ${t.name}`;
  return el;
}
