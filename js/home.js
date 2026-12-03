// 홈(게임 로비)과 랭킹·내 정보 화면
import * as online from './online/service.js';
import { TIERS, tierOf, tierBadge, tierIcon } from './tiers.js';
import { createUniversityView } from './online/university-screen.js';
import { h, icon, num, fmt, countUp, mascot, mono, avatar, listRow, renderStanding, skeletonRows } from './ui.js';

// 홈의 "우리 대학 순위에 이름 올리기" 안내를 닫았는지 (화면 표시 설정이라 기록 저장소와 따로 둔다)
const UNIV_CTA_KEY = 'bottle-flip.univ-cta-closed';

const RESULT_BADGE = { win: ['w', '승'], loss: ['l', '패'], draw: ['', '무'] };

export function createHome({ $, showScreen, onlineScreen }) {
  let lbScope = 'all';
  let shownElo = null; // 홈 점수 숫자가 마지막으로 보여 준 값 (다음에 거기서부터 올라간다)
  let homeSeq = 0;
  const universityView = createUniversityView({ $, showScreen });

  // ── 홈
  async function renderHome() {
    const seq = ++homeSeq;
    const p = await online.getProfile().catch(() => null);
    if (seq !== homeSeq) return;
    for (const id of ['home-tier', 'home-tier-dot', 'home-score', 'home-tierbar']) $(id).hidden = !p;
    $('home-intro').hidden = Boolean(p);
    $('home-rank').textContent = '';
    if (!p) {
      $('home-name').textContent = '닉네임 정하기';
    } else {
      const t = tierOf(p.elo);
      $('home-name').textContent = p.nickname;
      $('home-tier').replaceChildren(...tierBadge(p.elo).childNodes);
      countUp($('home-score'), shownElo ?? p.elo, p.elo);
      shownElo = p.elo;
      $('home-tier-fill').style.setProperty('--v', t.progress.toFixed(3));
      $('home-tier-next').textContent = t.next ? `${t.next.name}까지 ${fmt(t.toNext)}점` : '가장 높은 티어예요';
    }

    // 대학교: 정했으면 우리 대학 한 줄, 안 정했으면 안내 한 줄 (닫으면 다시 안 보임)
    const ctaOpen = Boolean(p) && !p.university && localStorage.getItem(UNIV_CTA_KEY) !== '1';
    $('home-univ-cta').hidden = !ctaOpen;
    $('home-univ').hidden = true;
    $('home-univ-box').hidden = !ctaOpen;
    $('home-recent-box').hidden = true;

    if (p) {
      Promise.all([
        online.getMyRanks(),
        p.university ? online.getUniversityLeaderboard().catch(() => null) : null,
      ]).then(([r, board]) => {
        if (seq !== homeSeq) return;
        if (r) {
          const parts = [`전국 ${fmt(r.all)}위`];
          if (r.region) parts.push(`${p.region.split(' ').pop()} ${fmt(r.region)}위`);
          $('home-rank').textContent = parts.join(' · ');
        }
        if (board?.mine) renderHomeUniv(board);
      }).catch(() => {});
      online.countFriendRequests().then((n) => {
        $('nav-friend-badge').textContent = n;
        $('nav-friend-badge').hidden = !n;
      }).catch(() => {});
      online.getMyMatches(1).then(([m]) => {
        if (seq !== homeSeq || !m) return;
        $('home-recent').replaceChildren(...matchLine(m));
        $('home-recent-box').hidden = false;
      }).catch(() => {});
    }

    // 1등 한 줄: 내 동네 1등, 없으면 전국 1등
    let champ = null;
    let mine = null;
    try {
      const champs = await online.getRegionChampions();
      mine = p?.region && champs.find((c) => c.region === p.region);
      champ = mine || (await online.getLeaderboard())[0];
    } catch {
      return; // 오프라인 등: 숨긴 채로 둔다
    }
    if (seq !== homeSeq || !champ) return;
    $('home-champion-title').textContent = mine ? `${p.region} 1등` : '전국 1등';
    const name = h('b', '', h('span', 'ellipsis', champ.nickname));
    if (champ.me) name.append(h('em', '', '나'));
    $('home-champion').replaceChildren(
      h('span', 'tile', icon('icon-trophy')),
      h('span', '', name, h('span', 'cap', tierBadge(champ.elo))),
      h('span', 'end', num(champ.elo)),
    );
    $('home-champion-box').hidden = false;
  }

  function renderHomeUniv({ list, mine }) {
    let cap;
    if (mine.rank === 1) cap = '대학 대항 1위예요';
    else if (mine.rank) {
      const above = list[mine.rank - 2];
      cap = `${mine.rank - 1}위 ${above.university}까지 평균 ${fmt(above.score - mine.score + 1)}점`;
    } else cap = '아직 순위에 오르기 전이에요';
    $('home-univ').replaceChildren(
      mono(mine.university),
      h('span', '', h('b', '', h('span', 'ellipsis', mine.university)), h('span', 'cap', cap)),
      mine.rank ? h('span', 'end', num(mine.rank), '위') : h('span', 'end', icon('i-chev', 'chev')),
    );
    $('home-univ').hidden = false;
    $('home-univ-box').hidden = false;
  }

  // 경기 한 줄: 결과 표식 · 상대 · 점수 변화
  function matchLine(m) {
    const [kind, mark] = RESULT_BADGE[m.outcome] ?? ['', '무'];
    const tags = [m.friendly && '친선전', m.forfeit && '기권',
      new Date(m.at).toLocaleDateString('ko-KR', { month: 'numeric', day: 'numeric' })].filter(Boolean).join(' · ');
    const end = m.friendly ? h('span', 'cap', '반영 안 됨')
      : num(m.eloDiff > 0 ? `+${m.eloDiff}` : m.eloDiff < 0 ? `−${Math.abs(m.eloDiff)}` : '0',
        m.eloDiff > 0 ? 'up' : m.eloDiff < 0 ? 'down' : 'flat');
    return [
      h('span', `result-badge ${kind}`, mark),
      h('span', '', h('b', 'ellipsis', m.opponent), h('span', 'cap', tags)),
      h('span', 'end', end),
    ];
  }

  $('home-play').addEventListener('click', () => onlineScreen.startQuickFromHome());
  $('home-player').addEventListener('click', () => showScreen('screen-online'));
  $('home-univ-go').addEventListener('click', () => openUniversity({ openSettings: true }));
  $('home-univ').addEventListener('click', () => openUniversity());
  $('home-univ-all').addEventListener('click', () => openUniversity());
  $('home-univ-close').addEventListener('click', () => {
    localStorage.setItem(UNIV_CTA_KEY, '1');
    $('home-univ-cta').hidden = true;
    $('home-univ-box').hidden = $('home-univ').hidden;
  });

  // ── 랭킹
  function setScope(scope) {
    lbScope = scope;
    for (const t of document.querySelectorAll('[data-lb]')) {
      t.classList.toggle('active', t.dataset.lb === scope);
      t.setAttribute('aria-selected', String(t.dataset.lb === scope));
    }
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

  let lbSeq = 0;
  async function renderLeaderboard() {
    const seq = ++lbSeq;
    const scope = lbScope;
    const tiersView = scope === 'tiers';
    const univView = scope === 'university';
    $('lb-tiers').hidden = !tiersView;
    $('lb-univ').hidden = !univView;
    $('lb-main').hidden = tiersView || univView;
    for (const el of document.querySelectorAll('[data-mock]')) el.hidden = !online.IS_MOCK;

    if (univView) {
      universityView.render(pendingUnivOpts ?? {});
      pendingUnivOpts = null;
      return;
    }

    const me = await online.getProfile().catch(() => null);
    if (seq !== lbSeq) return;
    if (tiersView) {
      renderTiers(me);
      return;
    }

    const standing = $('lb-standing');
    const ol = $('lb-list');
    standing.hidden = true;
    $('lb-region').textContent = '';
    if (scope === 'region' && !me?.region) {
      $('lb-region').textContent = '온라인 프로필에서 우리 동네를 정하면 동네 랭킹을 볼 수 있어요.';
      ol.replaceChildren();
      return;
    }
    ol.replaceChildren(...skeletonRows());
    let list;
    try {
      list = await online.getLeaderboard({ scope, region: me?.region });
    } catch (err) {
      if (seq !== lbSeq) return;
      ol.replaceChildren();
      $('lb-region').textContent = err.message;
      return;
    }
    if (seq !== lbSeq) return;
    const where = scope === 'region' ? me.region : '전국';
    if (!list.length) $('lb-region').textContent = `${where} · 아직 아무도 없어요. 첫 번째 주인공이 되어 보세요.`;

    // 주인공: 내 순위
    const mine = list.find((p) => p.me);
    if (mine) {
      const above = list[list.indexOf(mine) - 1];
      renderStanding(standing, {
        who: `${where}에서 내 순위`,
        place: mine.rank,
        stat: { value: mine.elo, label: '내 점수' },
        lead: mine.rank === 1 ? '지금 1위예요'
          : above && !above.outside ? h('span', '', `${above.rank}위 `, h('b', '', above.nickname), '까지 ', h('b', '', `${fmt(above.elo - mine.elo + 1)}점`)) : null,
        mascotName: mine.rank === 1 ? 'celebrate' : null,
      });
    } else if (list.length) {
      $('lb-region').textContent = `${where} 온라인 랭킹`;
    }

    ol.replaceChildren(...list.filter((p) => !p.outside).map((p) => playerRow(p, scope === 'all')));
    // 내가 목록 밖이면 맨 아래에 따로
    if (mine?.outside) ol.append(h('li', 'list-label', '내 순위'), playerRow(mine, scope === 'all'));
  }

  function playerRow(p, showRegion) {
    return listRow({
      rank: p.rank,
      badge: avatar(p.nickname),
      name: p.nickname,
      tag: p.me ? '나' : null,
      cap: [tierBadge(p.elo), showRegion && p.region ? h('span', '', `· ${p.region}`) : null],
      points: p.elo,
      me: p.me,
    });
  }

  function renderTiers(me) {
    const myTier = me ? tierOf(me.elo).id : null;
    $('lb-tier-list').replaceChildren(...[...TIERS].reverse().map((t) => {
      const name = h('b', '', t.name);
      if (t.id === myTier) name.append(h('em', '', '나'));
      return h('li', `row ${t.id === myTier ? 'me' : ''}`.trim(),
        tierIcon(t), h('span', 'name', name), h('span', 'cap', `${fmt(t.min)}점 이상`));
    }));
  }

  // ── 내 정보
  let meSeq = 0;
  async function renderMe() {
    const seq = ++meSeq;
    const card = $('me-card');
    const stats = $('me-stats');
    const ladder = $('me-ladder');
    const list = $('me-matches');
    const p = await online.getProfile().catch(() => null);
    if (seq !== meSeq) return;
    stats.hidden = !p;
    ladder.hidden = !p;
    if (!p) {
      card.replaceChildren(
        h('div', 'face', mascot('default')),
        h('div', '', h('h2', '', '아직 온라인 닉네임이 없어요'), h('p', '', '아래 "닉네임 · 동네 바꾸기"에서 만들어 주세요.')),
      );
      list.replaceChildren(h('li', 'msg', '닉네임을 만들면 경기가 여기에 쌓여요.'));
      return;
    }
    const t = tierOf(p.elo);
    const where = h('p', '', [p.university, p.region].filter(Boolean).join(' · '));
    card.replaceChildren(h('div', 'face', mascot('default')), h('div', '', h('h2', '', p.nickname), where));

    const games = p.wins + p.losses + p.draws;
    const rate = games ? Math.round((p.wins / games) * 100) : null;
    const stat = (label, ...value) => h('div', '', h('dt', '', label), h('dd', '', ...value));
    const record = [num(p.wins), '승', num(p.losses), '패'];
    if (p.draws) record.push(num(p.draws), '무');
    stats.replaceChildren(
      stat('점수', num(p.elo)),
      stat('전적', ...record),
      stat('승률', ...(rate === null ? [num('–')] : [num(rate), '%'])),
    );

    // 티어 사다리
    const idx = TIERS.findIndex((x) => x.id === t.id);
    const ol = h('ol', '', ...TIERS.map((x, i) =>
      h('li', i > idx ? 'off' : i === idx ? 'now' : '', tierIcon(x), x.name)));
    ol.style.setProperty('--v', ((idx + (t.next ? t.progress : 0)) / (TIERS.length - 1)).toFixed(3));
    const foot = h('p', 'cap', h('b', '', t.name), h('span', '', t.next ? `${t.next.name}까지 ${fmt(t.toNext)}점` : '가장 높은 티어예요'));
    ladder.replaceChildren(ol, foot);

    online.getMyRanks().then((ranks) => {
      if (seq !== meSeq || !ranks?.all) return;
      const parts = [`전국 ${fmt(ranks.all)}위`];
      if (ranks.region) parts.push(`동네 ${fmt(ranks.region)}위`);
      where.textContent = [where.textContent, parts.join(' · ')].filter(Boolean).join(' · ');
    }).catch(() => {});

    let matches = [];
    try { matches = await online.getMyMatches(20); } catch { /* 표시만 생략 */ }
    if (seq !== meSeq) return;
    list.replaceChildren(...matches.map((m) => h('li', 'line', ...matchLine(m))));
    if (!matches.length) list.replaceChildren(h('li', 'msg', '아직 온라인 경기가 없어요.'));
  }

  return { renderHome, renderLeaderboard, renderMe, openUniversity };
}
