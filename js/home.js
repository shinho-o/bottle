// 홈(게임 로비)과 랭킹 화면
import * as online from './online/service.js';
import { TIERS, tierOf, tierBadge } from './tiers.js';

export function createHome({ $, showScreen, onlineScreen }) {
  let lbScope = 'all';

  // ── 홈
  async function renderHome() {
    const p = await online.getProfile().catch(() => null);
    if (!p) {
      $('home-avatar').textContent = '?';
      $('home-name').textContent = '닉네임 정하기';
      $('home-tier').textContent = '눌러서 프로필을 만드세요';
      $('home-tier-fill').style.width = '0';
      $('home-tier-next').textContent = '';
    } else {
      const t = tierOf(p.elo);
      $('home-avatar').textContent = [...p.nickname][0];
      $('home-avatar').style.setProperty('--tier', t.color);
      $('home-name').textContent = p.nickname;
      $('home-tier').replaceChildren(tierBadge(p.elo), ` ${p.elo}점`);
      $('home-tier-fill').style.width = `${Math.round(t.progress * 100)}%`;
      $('home-tier-fill').style.background = t.color;
      $('home-tier-next').textContent = t.next ? `${t.next.name}까지 ${t.toNext}점` : '최고 티어!';
    }

    // 지역 1등 띠: 내 동네 1등, 없으면 전국 1등
    let champ = null;
    let mine = null;
    try {
      const champs = await online.getRegionChampions();
      mine = p?.region && champs.find((c) => c.region === p.region);
      champ = mine || (await online.getLeaderboard())[0];
    } catch {
      return; // 오프라인 등: 띠는 숨긴 채로 둔다
    }
    const strip = $('home-champion');
    if (champ) {
      const where = mine ? `${p.region} 1등` : '전국 1등';
      const you = champ.me ? ' — 바로 당신!' : '';
      strip.textContent = `👑 ${where}: ${champ.nickname} (${tierOf(champ.elo).name} ${champ.elo})${you}`;
      strip.hidden = false;
    }
  }

  $('home-play').addEventListener('click', () => onlineScreen.startQuickFromHome());
  $('home-player').addEventListener('click', () => showScreen('screen-online'));

  // ── 랭킹
  for (const tab of document.querySelectorAll('[data-lb]')) {
    tab.addEventListener('click', () => {
      lbScope = tab.dataset.lb;
      for (const t of document.querySelectorAll('[data-lb]')) t.classList.toggle('active', t === tab);
      renderLeaderboard();
    });
  }

  async function renderLeaderboard() {
    const me = await online.getProfile().catch(() => null);
    const tiersView = lbScope === 'tiers';
    $('lb-tiers').hidden = !tiersView;
    $('lb-list').hidden = tiersView;
    $('lb-podium').hidden = tiersView;
    $('lb-me').hidden = true;
    for (const el of document.querySelectorAll('[data-mock]')) el.hidden = !online.IS_MOCK;

    if (tiersView) {
      $('lb-region').textContent = '온라인 대결 Elo 점수로 티어가 정해집니다. 시작은 실버(1000점).';
      renderTiers(me);
      return;
    }

    if (lbScope === 'region' && !me?.region) {
      $('lb-region').textContent = '온라인 프로필에서 우리 동네를 정하면 동네 랭킹을 볼 수 있어요.';
      $('lb-podium').replaceChildren();
      $('lb-list').replaceChildren();
      return;
    }
    $('lb-region').textContent = lbScope === 'region' ? `📍 ${me.region}` : '전국 온라인 랭킹';
    let list;
    try {
      list = await online.getLeaderboard({ scope: lbScope, region: me?.region });
    } catch (err) {
      $('lb-region').textContent = err.message;
      return;
    }
    if (!list.length) $('lb-region').textContent += ' · 아직 아무도 없어요. 첫 번째 주인공이 되어 보세요!';

    // 1~3위 단상
    const podium = $('lb-podium');
    podium.replaceChildren();
    const medals = ['🥇', '🥈', '🥉'];
    for (const i of [1, 0, 2]) {
      const p = list[i];
      if (!p || p.outside) continue;
      const col = document.createElement('div');
      col.className = `podium-col rank-${i + 1}` + (p.me ? ' me' : '');
      col.append(
        el('span', medals[i], 'podium-medal'),
        el('strong', p.nickname),
        tierBadge(p.elo),
        el('span', `${p.elo}`, 'podium-elo'),
        el('div', `${i + 1}`, 'podium-block'),
      );
      podium.append(col);
    }

    // 4위부터
    const ol = $('lb-list');
    ol.replaceChildren();
    for (const p of list.slice(3)) if (!p.outside) ol.append(row(p, lbScope === 'all'));

    // 내 순위
    const mine = list.find((p) => p.me);
    if (mine) {
      $('lb-me').replaceChildren(row(mine, lbScope === 'all'));
      $('lb-me').hidden = false;
    }
  }

  function row(p, showRegion) {
    const li = document.createElement('li');
    li.className = 'lb-row' + (p.me ? ' me' : '');
    const info = document.createElement('span');
    info.className = 'lb-info';
    info.append(el('strong', p.me ? `${p.nickname} (나)` : p.nickname));
    if (showRegion) info.append(el('small', p.region ?? ''));
    li.append(el('span', String(p.rank), 'lb-rank'), info, tierBadge(p.elo), el('span', String(p.elo), 'lb-elo'));
    return li;
  }

  function renderTiers(me) {
    const box = $('lb-tiers');
    box.replaceChildren();
    const myTier = me ? tierOf(me.elo).id : null;
    for (const t of [...TIERS].reverse()) {
      const item = document.createElement('div');
      item.className = 'tier-item' + (t.id === myTier ? ' me' : '');
      item.style.setProperty('--tier', t.color);
      item.append(el('span', t.icon, 'tier-icon'), el('strong', t.name), el('span', `${t.min}점 이상`, 'hint'));
      if (t.id === myTier) item.append(el('span', '← 나', 'tier-me'));
      box.append(item);
    }
  }

  function el(tag, text, className) {
    const e = document.createElement(tag);
    e.textContent = text;
    if (className) e.className = className;
    return e;
  }

  return { renderHome, renderLeaderboard };
}
