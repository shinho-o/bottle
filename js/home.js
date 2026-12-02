// 홈(게임 로비)과 랭킹 화면
import * as online from './online/service.js';
import { TIERS, tierOf, tierBadge } from './tiers.js';
import { shortRegion } from './school.js';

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
    $('home-rank').textContent = '';
    if (p) {
      online.getMyRanks().then((r) => {
        if (!r) return;
        const parts = [`전국 ${r.all}위`];
        if (r.school) parts.push(`${p.school} ${r.school}위`);
        else if (r.region) parts.push(`${shortRegion(p.region)} ${r.region}위`);
        $('home-rank').textContent = `🏅 ${parts.join(' · ')}`;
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
      mine = champs[0] ?? null;
      champ = mine || (await online.getLeaderboard())[0];
    } catch {
      return; // 오프라인 등: 띠는 숨긴 채로 둔다
    }
    const strip = $('home-champion');
    if (champ) {
      const where = mine ? `${mine.where === p.region ? shortRegion(p.region) : mine.where} 1등` : '전국 1등';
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
    $('lb-podium').replaceChildren();
    $('lb-list').replaceChildren();
    for (const e of document.querySelectorAll('[data-mock]')) e.hidden = !online.IS_MOCK;

    if (tiersView) {
      $('lb-region').textContent = '온라인 대결 Elo 점수로 티어가 정해집니다. 시작은 실버(1000점).';
      renderTiers(me);
      return;
    }
    if (lbScope === 'schools') return renderSchools();

    if (lbScope === 'region' && !me?.region) {
      $('lb-region').textContent = '온라인 프로필에서 우리 동네를 정하면 동네 랭킹을 볼 수 있어요.';
      return;
    }
    if (lbScope === 'school' && !me?.school) {
      $('lb-region').textContent = '온라인 프로필에서 학교를 입력하면 우리 학교 랭킹을 볼 수 있어요.';
      return;
    }
    $('lb-region').textContent = {
      all: '전국 온라인 랭킹',
      region: `📍 ${me?.region}`,
      school: `🏫 ${me?.school} (${shortRegion(me?.region)})`,
    }[lbScope];
    let list;
    try {
      list = await online.getLeaderboard({ scope: lbScope, region: me?.region, school: me?.school });
    } catch (err) {
      $('lb-region').textContent = err.message;
      return;
    }
    if (!list.filter((p) => !p.outside).length) $('lb-region').textContent += ' · 아직 아무도 없어요. 첫 번째 주인공이 되어 보세요!';

    // 1~3위 단상
    const podium = $('lb-podium');
    const medals = ['🥇', '🥈', '🥉'];
    for (const i of [1, 0, 2]) {
      const p = list[i];
      if (!p || p.outside) continue;
      podium.append(podiumCol(i, p.me, p.nickname, tierBadge(p.elo), `${p.elo}`));
    }

    // 4위부터
    const ol = $('lb-list');
    for (const p of list.slice(3)) if (!p.outside) ol.append(row(p, lbScope === 'all'));

    // 내 순위
    const mine = list.find((p) => p.me);
    if (mine) {
      $('lb-me').replaceChildren(row(mine, lbScope === 'all'));
      $('lb-me').hidden = false;
    }
  }

  // 학교 대항: 학교별 상위 5명 평균 Elo
  async function renderSchools() {
    $('lb-region').textContent = '🏫 학교 대항 · 학교별 상위 5명 평균 점수';
    let list;
    try {
      list = await online.getSchoolRanking();
    } catch (err) {
      $('lb-region').textContent = err.message;
      return;
    }
    if (!list.length) $('lb-region').textContent += ' · 아직 학교를 등록한 사람이 없어요. 우리 학교를 1등으로!';
    const podium = $('lb-podium');
    for (const i of [1, 0, 2]) {
      const s = list[i];
      if (!s) continue;
      podium.append(podiumCol(i, s.mine, s.school, el('span', shortRegion(s.region), 'hint'), `${s.score}점 · ${s.members}명`));
    }
    const ol = $('lb-list');
    for (const s of list.slice(3)) ol.append(schoolRow(s));
    const mine = list.find((s) => s.mine);
    if (mine) {
      $('lb-me').replaceChildren(schoolRow(mine));
      $('lb-me').hidden = false;
    }
  }

  function podiumCol(i, me, name, badge, sub) {
    const col = document.createElement('div');
    col.className = `podium-col rank-${i + 1}` + (me ? ' me' : '');
    col.append(el('span', ['🥇', '🥈', '🥉'][i], 'podium-medal'), el('strong', name), badge,
      el('span', sub, 'podium-elo'), el('div', `${i + 1}`, 'podium-block'));
    return col;
  }

  function schoolRow(s) {
    const li = document.createElement('li');
    li.className = 'lb-row' + (s.mine ? ' me' : '');
    const info = document.createElement('span');
    info.className = 'lb-info';
    info.append(el('strong', s.mine ? `${s.school} (우리 학교)` : s.school),
      el('small', `${shortRegion(s.region)} · ${s.members}명 · 1등 ${s.topNickname}`));
    li.append(el('span', String(s.rank), 'lb-rank'), info, el('span', '', ''), el('span', String(s.score), 'lb-elo'));
    return li;
  }

  function row(p, showWhere) {
    const li = document.createElement('li');
    li.className = 'lb-row' + (p.me ? ' me' : '');
    const info = document.createElement('span');
    info.className = 'lb-info';
    info.append(el('strong', p.me ? `${p.nickname} (나)` : p.nickname));
    if (showWhere) info.append(el('small', [p.school, shortRegion(p.region)].filter(Boolean).join(' · ')));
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
    info.append(el('strong', p.nickname, 'me-name'), tierBadge(p.elo),
      el('span', [p.school && `🏫 ${p.school}`, p.region].filter(Boolean).join(' · '), 'hint'));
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
      stat('학교 순위', ranks?.school ? `${ranks.school}위` : '-'),
      stat('동네 순위', ranks?.region ? `${ranks.region}위` : '-'),
      stat('전적', `${p.wins}승 ${p.losses}패 ${p.draws}무`),
      stat('승률', games ? `${rate}%` : '-'),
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

  return { renderHome, renderLeaderboard, renderMe };
}
