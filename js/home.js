// 홈(게임 로비)과 랭킹 화면
import * as online from './online/service.js';
import { TIERS, tierOf, tierBadge } from './tiers.js';
import { createUniversityView } from './online/university-screen.js';

// 홈의 "우리 대학 순위에 이름 올리기" 안내를 닫았는지 (화면 표시 설정이라 기록 저장소와 따로 둔다)
const UNIV_CTA_KEY = 'bottle-flip.univ-cta-closed';

export function createHome({ $, showScreen, onlineScreen }) {
  let lbScope = 'all';
  const universityView = createUniversityView({ $, showScreen });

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
    $('home-rank').textContent = '';
    // 대학교를 안 정했으면 한 줄 안내 (닫으면 다시 안 보임)
    $('home-univ-cta').hidden = !p || Boolean(p.university) || localStorage.getItem(UNIV_CTA_KEY) === '1';
    if (p) {
      Promise.all([
        online.getMyRanks(),
        p.university ? online.getUniversityLeaderboard().catch(() => null) : null,
      ]).then(([r, board]) => {
        if (!r) return;
        const parts = [`전국 ${r.all}위`];
        if (r.region) parts.push(`${p.region.split(' ').pop()} ${r.region}위`);
        let text = `🏅 ${parts.join(' · ')}`;
        if (board?.mine) text += ` · 🎓 ${board.mine.university}${board.mine.rank ? ` ${board.mine.rank}위` : ''}`;
        $('home-rank').textContent = text;
      }).catch(() => {});
      online.countFriendRequests().then((n) => {
        $('nav-friend-badge').textContent = n;
        $('nav-friend-badge').hidden = !n;
      }).catch(() => {});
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
  $('home-univ-go').addEventListener('click', () => openUniversity({ openSettings: true }));
  $('home-univ-close').addEventListener('click', () => {
    localStorage.setItem(UNIV_CTA_KEY, '1');
    $('home-univ-cta').hidden = true;
  });

  // ── 랭킹
  function setScope(scope) {
    lbScope = scope;
    for (const t of document.querySelectorAll('[data-lb]')) t.classList.toggle('active', t.dataset.lb === scope);
  }
  for (const tab of document.querySelectorAll('[data-lb]')) {
    tab.addEventListener('click', () => {
      setScope(tab.dataset.lb);
      renderLeaderboard();
    });
  }

  // 랭킹 화면의 대학교 탭 열기 (showScreen 이 renderLeaderboard 를 부른다)
  // 다른 화면(혼자 도전 결과 등)에서는 document 에 'open-university' 이벤트를 보낸다.
  document.addEventListener('open-university', (e) => openUniversity(e.detail ?? {}));
  let pendingUnivOpts = null;
  function openUniversity(opts = {}) {
    setScope('university');
    pendingUnivOpts = opts;
    showScreen('screen-leaderboard');
  }

  async function renderLeaderboard() {
    const me = await online.getProfile().catch(() => null);
    const tiersView = lbScope === 'tiers';
    const univView = lbScope === 'university';
    $('lb-tiers').hidden = !tiersView;
    $('lb-univ').hidden = !univView;
    $('lb-region').hidden = univView;
    $('lb-list').hidden = tiersView || univView;
    $('lb-podium').hidden = tiersView || univView;
    $('lb-me').hidden = true;
    for (const el of document.querySelectorAll('[data-mock]')) el.hidden = !online.IS_MOCK;

    if (univView) {
      universityView.render(pendingUnivOpts ?? {});
      pendingUnivOpts = null;
      return;
    }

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

  // ── 내 정보
  async function renderMe() {
    const card = $('me-card');
    const stats = $('me-stats');
    const list = $('me-matches');
    list.replaceChildren();
    stats.replaceChildren();
    const p = await online.getProfile().catch(() => null);
    if (!p) {
      card.replaceChildren(el('p', '아직 온라인 닉네임이 없어요. 아래 버튼으로 만들어 주세요.', 'hint'));
      return;
    }
    const t = tierOf(p.elo);
    const avatar = el('span', [...p.nickname][0], 'avatar avatar-big');
    avatar.style.setProperty('--tier', t.color);
    const info = document.createElement('div');
    info.className = 'me-info';
    info.append(el('strong', p.nickname, 'me-name'), tierBadge(p.elo), el('span', p.region ?? '', 'hint'));
    card.replaceChildren(avatar, info);

    const games = p.wins + p.losses + p.draws;
    const rate = games ? Math.round((p.wins / games) * 100) : 0;
    const ranks = await online.getMyRanks().catch(() => null);
    const stat = (label, value) => {
      const d = document.createElement('div');
      d.append(el('span', label, 'hint'), el('strong', String(value)));
      return d;
    };
    stats.append(
      stat('Elo', p.elo),
      stat('전국 순위', ranks?.all ? `${ranks.all}위` : '-'),
      stat('동네 순위', ranks?.region ? `${ranks.region}위` : '-'),
      stat('전적', `${p.wins}승 ${p.losses}패 ${p.draws}무`),
      stat('승률', games ? `${rate}%` : '-'),
      stat(t.next ? `${t.next.name}까지` : '티어', t.next ? `${t.toNext}점` : '최고!'),
    );

    let matches = [];
    try { matches = await online.getMyMatches(20); } catch { /* 표시만 생략 */ }
    if (!matches.length) list.append(el('li', '아직 온라인 경기가 없어요.', 'hint'));
    for (const m of matches) {
      const li = document.createElement('li');
      li.className = `me-match ${m.outcome}`;
      const res = { win: '승', loss: '패', draw: '무' }[m.outcome];
      const tags = [m.friendly && '🤝 친선', m.forfeit && '기권'].filter(Boolean).join(' · ');
      const diff = m.friendly ? '' : m.eloDiff > 0 ? `+${m.eloDiff}` : m.eloDiff < 0 ? `${m.eloDiff}` : '±0';
      li.append(
        el('span', res, 'me-res'),
        el('span', `vs ${m.opponent}${tags ? ` · ${tags}` : ''}`, 'me-opp'),
        el('span', diff, 'me-diff'),
        el('span', new Date(m.at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' }), 'hint'),
      );
      list.append(li);
    }
  }

  function el(tag, text, className) {
    const e = document.createElement(tag);
    e.textContent = text;
    if (className) e.className = className;
    return e;
  }

  return { renderHome, renderLeaderboard, renderMe, openUniversity };
}
