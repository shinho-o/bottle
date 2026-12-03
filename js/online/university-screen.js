// 🏆 랭킹 화면의 "대학교" 탭: 대학 대항 랭킹, 우리 대학 랭킹, 내 대학교 설정
// 대학교 이름만 받는다. 실명·학번·학과는 받지 않는다.
import * as online from './service.js';
import { tierBadge } from '../tiers.js';
import {
  normalizeUniversity, universityError, universityChange,
  UNIVERSITY_MAX_LEN, UNIVERSITY_LOCK_DAYS, UNIVERSITY_FIX_MINUTES, UNIVERSITY_TOP_N, UNIVERSITY_MIN_MEMBERS,
  UNIVERSITY_MIN_OPPONENTS, CHALLENGE_DAILY_POINTS,
} from '../university.js';

const CRITERIA = `대학 점수 = 서로 다른 상대 ${UNIVERSITY_MIN_OPPONENTS}명 이상과 랭킹 경기를 한 학생 중 상위 ${UNIVERSITY_TOP_N}명 평균 · 그런 학생이 ${UNIVERSITY_MIN_MEMBERS}명 이상이면 순위에 올라요.`;
const CHALLENGE_CRITERIA = `이번 주(월요일 0시 시작) 혼자 도전 성공 합계 · AI와 내 확정이 둘 다 성공인 던지기만 1점(하루 ${CHALLENGE_DAILY_POINTS}점까지) · 매주 새로 시작해서 새 대학도 1위 할 수 있어요!`;

// 같은 학교 친구 부르기 문구 (이름·순위 외 개인정보는 넣지 않는다)
export function shareText(mine) {
  const where = mine.rank ? `대학 순위 ${mine.rank}위!` : `대학 순위에 오르려면 ${Math.max(UNIVERSITY_MIN_MEMBERS - mine.active, 1)}명 더 필요해!`;
  return `${mine.university} 병 세우기 ${where} 같이 올리자 🍾`;
}

function challengeShareText(mine) {
  const where = mine.rank ? `이번 주 도전 ${mine.rank}위!` : '이번 주 도전 시작!';
  return `${mine.university} 병 세우기 ${where} 혼자 10번 던지기로 같이 올리자 🍾`;
}

export async function shareUniversity(mine, text = shareText(mine)) {
  const url = location.origin + location.pathname.replace(/index\.html$/, '');
  if (navigator.share) {
    try {
      await navigator.share({ title: '병 세우기 대결', text, url });
      return 'shared';
    } catch (err) {
      if (err?.name === 'AbortError') return 'cancelled';
    }
  }
  try {
    await navigator.clipboard.writeText(`${text} ${url}`);
    return 'copied';
  } catch {
    return 'failed';
  }
}

export function createUniversityView({ $, showScreen }) {
  let view = 'vs'; // 'vs' 대학 대항 | 'mine' 우리 대학
  let me = null;
  let myUniv = null; // 대학 대항 결과의 내 대학 (공유 문구용)
  let renderSeq = 0;

  for (const tab of document.querySelectorAll('[data-univ]')) {
    tab.addEventListener('click', () => {
      view = tab.dataset.univ;
      render();
    });
  }

  // ── 내 대학교 설정
  const form = $('univ-form');
  const input = $('univ-input');
  const saveBtn = $('univ-save');
  input.maxLength = UNIVERSITY_MAX_LEN + 10; // "대학교" 등 줄어들 글자 여유
  input.addEventListener('input', updatePreview);

  function updatePreview() {
    const v = normalizeUniversity(input.value);
    const msg = v && universityError(v);
    const change = universityChange(me, v);
    $('univ-preview').textContent = !v ? '' : msg || `"${v}"(으)로 저장돼요.`;
    $('univ-msg').textContent = '';
    saveBtn.dataset.confirm = '';
    saveBtn.textContent = '저장';
    const lock = $('univ-lock');
    if (!change.ok) {
      lock.textContent = `🔒 대학교는 ${UNIVERSITY_LOCK_DAYS}일에 한 번만 바꿀 수 있어요. ${change.daysLeft}일 뒤에 바꿀 수 있어요.`;
    } else if (change.startsLock) {
      lock.textContent = `⚠️ 저장하면 ${UNIVERSITY_LOCK_DAYS}일 동안 다른 대학으로 못 바꿔요. (${UNIVERSITY_FIX_MINUTES}분 안에는 오타 수정 가능)`;
    } else {
      lock.textContent = '';
    }
    lock.hidden = !lock.textContent;
    saveBtn.disabled = Boolean(v && (msg || !change.ok));
  }

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = normalizeUniversity(input.value);
    if (!v) { $('univ-msg').textContent = '대학교 이름을 적어 주세요.'; return; }
    // 7일 잠금이 시작되는 저장은 한 번 더 눌러야 한다
    if (universityChange(me, v).startsLock && saveBtn.dataset.confirm !== '1') {
      saveBtn.dataset.confirm = '1';
      saveBtn.textContent = '한 번 더 눌러 저장';
      return;
    }
    save(v);
  });
  $('univ-cancel').addEventListener('click', () => { form.hidden = true; });
  $('univ-clear').addEventListener('click', () => {
    const btn = $('univ-clear');
    // 두 번 눌러야 지운다
    if (btn.dataset.confirm !== '1') {
      btn.dataset.confirm = '1';
      btn.textContent = '한 번 더 누르면 지워져요';
      return;
    }
    save('');
  });

  async function save(name) {
    const buttons = form.querySelectorAll('button');
    for (const b of buttons) b.disabled = true;
    $('univ-msg').textContent = '저장 중…';
    try {
      me = await online.setUniversity(name);
      form.hidden = true;
      $('univ-msg').textContent = '';
      view = me.university ? 'mine' : 'vs';
      render();
    } catch (err) {
      $('univ-msg').textContent = err.message;
    } finally {
      for (const b of buttons) b.disabled = false;
    }
  }

  async function openForm() {
    form.hidden = false;
    input.value = me?.university ?? '';
    const clear = $('univ-clear');
    clear.hidden = !me?.university;
    clear.dataset.confirm = '';
    clear.textContent = '대학교 지우기';
    updatePreview();
    input.focus();
    form.scrollIntoView({ block: 'nearest' });
    // 이미 등록된 대학교 이름 자동완성
    try {
      const names = await online.listUniversities();
      $('univ-options').replaceChildren(...names.map((n) => Object.assign(document.createElement('option'), { value: n })));
    } catch { /* 자동완성 없이 진행 */ }
  }

  // ── 그리기
  function renderMeBar() {
    const bar = $('univ-me');
    bar.replaceChildren();
    if (!me) {
      const link = el('button', '닉네임 정하러 가기 →', 'link-btn');
      link.addEventListener('click', () => showScreen('screen-online'));
      bar.append(el('p', '대학교 랭킹에 참여하려면 먼저 온라인 닉네임이 필요해요.'), link);
      bar.className = 'notice guide univ-me';
      return;
    }
    if (!me.university) {
      const btn = el('button', '🎓 내 대학교 정하기', 'btn btn-primary');
      btn.addEventListener('click', openForm);
      bar.append(el('p', '내 대학교를 정하면 우리 대학 순위에 오르고, 내 점수가 대학 대항전에 들어가요.'), btn);
      bar.className = 'notice guide univ-me';
      return;
    }
    const btn = el('button', '변경', 'btn btn-secondary btn-inline');
    btn.addEventListener('click', openForm);
    bar.append(el('span', '🎓'), el('strong', me.university), btn);
    bar.className = 'univ-me univ-me-set';
  }

  // 목표 카드: 한 줄 동기 문구 + 친구 부르기
  function renderGoal(lines, { text = myUniv && shareText(myUniv), extra = [] } = {}) {
    const box = $('univ-goal');
    box.replaceChildren();
    if (!me?.university || !myUniv) { box.hidden = true; return; }
    for (const line of lines.filter(Boolean)) box.append(el('p', line));
    box.append(...extra);
    const share = el('button', '🎓 같은 학교 친구 부르기', 'btn btn-primary univ-share');
    share.addEventListener('click', async () => {
      const r = await shareUniversity(myUniv, text);
      const msg = { copied: '복사했어요. 친구에게 붙여 넣어 보내세요!', failed: '공유할 수 없어요. 주소를 직접 알려 주세요.' }[r];
      if (msg) $('univ-share-msg').textContent = msg;
    });
    box.append(share, Object.assign(el('p', '', 'hint'), { id: 'univ-share-msg', role: 'status' }));
    box.hidden = false;
  }

  async function render({ openSettings = false, view: startView } = {}) {
    if (startView) view = startView;
    const seq = ++renderSeq;
    for (const t of document.querySelectorAll('[data-univ]')) t.classList.toggle('active', t.dataset.univ === view);
    const info = $('univ-info');
    $('univ-list').replaceChildren();
    $('univ-podium').replaceChildren();
    $('univ-podium').hidden = view === 'mine';
    $('univ-contrib-box').hidden = true;
    $('univ-mine').hidden = true;
    $('univ-goal').hidden = true;
    info.textContent = '불러오는 중…';
    me = await online.getProfile().catch(() => null);
    if (seq !== renderSeq) return;
    renderMeBar();
    if (openSettings && me) openForm();

    try {
      // 우리 대학 정보(순위·인원)는 두 보기 모두 목표 카드에 쓴다
      const board = await online.getUniversityLeaderboard();
      if (seq !== renderSeq) return;
      myUniv = board.mine;
      if (view === 'vs') renderVs(board);
      else if (view === 'mine') await renderMine(seq);
      else await renderChallenge(seq);
    } catch (err) {
      if (seq === renderSeq) info.textContent = err.message;
    }
  }

  function renderVs({ list, mine }) {
    $('univ-info').textContent = list.length ? CRITERIA : `${CRITERIA} 아직 순위에 오른 대학이 없어요. 첫 대학이 되어 보세요!`;

    // 목표 문구
    let goal = null;
    if (mine?.rank === 1) {
      const next = list[1];
      goal = next ? `🏆 ${mine.university} 1위! 2위 ${next.university}와 평균 ${mine.score - next.score}점 차이예요.` : `🏆 ${mine.university} 1위!`;
    } else if (mine?.rank) {
      const above = list[mine.rank - 2];
      goal = `🏫 ${mine.university} ${mine.rank}위 · 위 ${above.university}까지 평균 ${above.score - mine.score + 1}점`;
    } else if (mine) {
      const need = Math.max(UNIVERSITY_MIN_MEMBERS - mine.active, 1);
      goal = `🎓 ${mine.university}: 점수에 들어가는 학생 ${mine.active}명 · ${need}명 더 모이면 순위에 올라요!`;
    }
    renderGoal([goal]);

    // 1~3위 시상대
    const podium = $('univ-podium');
    const medals = ['🥇', '🥈', '🥉'];
    for (const i of [1, 0, 2]) {
      const u = list[i];
      if (!u) continue;
      const col = document.createElement('div');
      col.className = `podium-col rank-${i + 1}` + (u.mine ? ' me' : '');
      col.append(
        el('span', medals[i], 'podium-medal'),
        el('strong', u.university),
        el('span', `👥 ${u.active}명`, 'univ-chip'),
        el('span', `평균 ${u.score}`, 'podium-elo'),
        el('div', `${i + 1}`, 'podium-block'),
      );
      podium.append(col);
    }

    const ol = $('univ-list');
    for (const u of list.slice(3)) ol.append(univRow(u));
    // 내 대학이 순위에 있는데 목록에 안 보일 때만 아래 고정
    if (mine?.rank && !list.some((u) => u.mine)) {
      $('univ-mine').replaceChildren(univRow({ ...mine, mine: true }));
      $('univ-mine').hidden = false;
    }
  }

  async function renderMine(seq) {
    if (!me?.university) {
      $('univ-info').textContent = me
        ? '내 대학교를 정하면 우리 대학 학생들 순위를 볼 수 있어요.'
        : '온라인 닉네임과 대학교를 정하면 우리 대학 학생들 순위를 볼 수 있어요.';
      return;
    }
    const { university, members, active, list, mine } = await online.getUniversityRanking({ university: me.university });
    if (seq !== renderSeq) return;
    const waiting = members - active;
    $('univ-info').textContent = `🎓 ${university} · 점수에 들어가는 학생 ${active}명` + (waiting > 0 ? ` · 아직 ${waiting}명` : '') + ' · Elo 순';

    // 목표 문구: 내 점수가 대학 점수(상위 N명)에 들어가는지
    let goal = null;
    if (mine && !mine.active) {
      const need = Math.max(UNIVERSITY_MIN_OPPONENTS - (mine.opponents ?? 0), 1);
      goal = `🎯 서로 다른 상대 ${need}명과 더 랭킹 대결하면 순위에 오르고 우리 대학 점수에 들어가요. (지금 ${mine.opponents ?? 0}명)`;
    } else if (mine?.rank && mine.rank <= UNIVERSITY_TOP_N) {
      goal = `⭐ 내 점수가 우리 대학 점수에 들어가요 (상위 ${UNIVERSITY_TOP_N}명 안)`;
    } else if (mine?.rank) {
      const cut = list[UNIVERSITY_TOP_N - 1];
      goal = cut ? `🎯 상위 ${UNIVERSITY_TOP_N}명까지 ${cut.elo - mine.elo + 1}점 · 들어가면 우리 대학 점수에 반영돼요` : null;
    }
    renderGoal([goal]);

    const ol = $('univ-list');
    for (const p of list) ol.append(playerRow(p));
    if (!list.length) ol.append(el('li', '아직 기준을 넘은 학생이 없어요. 서로 다른 상대와 랭킹 대결을 해 보세요!', 'hint'));
    // 내가 목록 밖(순위 100위 밖이거나 아직 경기 전)일 때만 아래 고정
    if (mine?.outside) {
      $('univ-mine').replaceChildren(playerRow(mine));
      $('univ-mine').hidden = false;
    }
  }

  // 🎯 이번 주 도전: 대학별 혼자 도전 성공 합계 + 우리 대학 기여 순위
  async function renderChallenge(seq) {
    const [{ list, mine }, contrib] = await Promise.all([
      online.getChallengeLeaderboard(),
      me?.university ? online.getChallengeContributors({ university: me.university }) : null,
    ]);
    if (seq !== renderSeq) return;
    $('univ-info').textContent = list.length ? CHALLENGE_CRITERIA : `${CHALLENGE_CRITERIA} 이번 주 첫 점수를 올려 보세요!`;

    const myPoints = contrib?.list.find((c) => c.me)?.points ?? 0;
    let goal = null;
    if (mine?.rank === 1) {
      const next = list[1];
      goal = next ? `🏆 ${mine.university} 이번 주 1위! 2위 ${next.university}와 ${mine.points - next.points}점 차이예요.` : `🏆 ${mine.university} 이번 주 1위!`;
    } else if (mine?.rank) {
      const above = list[mine.rank - 2];
      goal = `🎯 ${mine.university} 이번 주 ${mine.rank}위 · 위 ${above.university}까지 ${above.points - mine.points + 1}점`;
    } else if (mine) {
      goal = `🎯 ${mine.university} 이번 주 아직 0점 · 혼자 도전 한 판이면 바로 순위에 올라요!`;
    }
    const play = el('button', '🎯 혼자 도전 하러 가기', 'btn btn-secondary univ-share');
    play.addEventListener('click', () => document.querySelector('[data-mode="solo"]')?.click());
    if (mine) myUniv = { ...myUniv, ...mine };
    renderGoal([goal, mine ? `내 이번 주 기여 ${myPoints}점` : null], {
      text: mine && challengeShareText(mine), extra: [play],
    });

    const podium = $('univ-podium');
    const medals = ['🥇', '🥈', '🥉'];
    for (const i of [1, 0, 2]) {
      const u = list[i];
      if (!u) continue;
      const col = document.createElement('div');
      col.className = `podium-col rank-${i + 1}` + (u.mine ? ' me' : '');
      col.append(
        el('span', medals[i], 'podium-medal'),
        el('strong', u.university),
        el('span', `👥 ${u.contributors}명`, 'univ-chip'),
        el('span', `${u.points}점`, 'podium-elo'),
        el('div', `${i + 1}`, 'podium-block'),
      );
      podium.append(col);
    }
    const ol = $('univ-list');
    for (const u of list.slice(3)) ol.append(challengeRow(u));

    // 우리 대학 기여 순위
    if (contrib) {
      const box = $('univ-contrib');
      box.replaceChildren();
      $('univ-contrib-title').textContent = `🎓 ${contrib.university} 이번 주 기여 순위`;
      for (const c of contrib.list) {
        const li = document.createElement('li');
        li.className = 'lb-row univ-row' + (c.me ? ' me' : '');
        const info = el('span', '', 'lb-info');
        info.append(el('strong', c.me ? `${c.nickname} (나)` : c.nickname));
        li.append(el('span', rankText(c.rank), 'lb-rank'), info, el('span', ''), el('span', `${c.points}`, 'lb-elo'));
        box.append(li);
      }
      if (!contrib.list.length) box.append(el('li', '아직 아무도 안 했어요. 첫 기여자가 되어 보세요!', 'hint'));
      $('univ-contrib-box').hidden = false;
    }
  }

  function challengeRow(u) {
    const li = document.createElement('li');
    li.className = 'lb-row univ-row' + (u.mine ? ' me' : '');
    const info = el('span', '', 'lb-info');
    info.append(el('strong', u.mine ? `${u.university} (우리 대학)` : u.university));
    li.append(el('span', rankText(u.rank), 'lb-rank'), info, el('span', `👥 ${u.contributors}명`, 'univ-chip'), el('span', `${u.points}`, 'lb-elo'));
    return li;
  }

  const MEDALS = ['🥇', '🥈', '🥉'];
  const rankText = (rank) => (rank ? MEDALS[rank - 1] ?? String(rank) : '-');

  function univRow(u) {
    const li = document.createElement('li');
    li.className = 'lb-row univ-row' + (u.mine ? ' me' : '');
    const info = el('span', '', 'lb-info');
    info.append(el('strong', u.mine ? `${u.university} (우리 대학)` : u.university));
    if (u.topNickname) info.append(el('small', `1위 ${u.topNickname} ${u.topElo}`));
    li.append(el('span', rankText(u.rank), 'lb-rank'), info, el('span', `👥 ${u.active}명`, 'univ-chip'), el('span', String(u.score), 'lb-elo'));
    return li;
  }

  function playerRow(p) {
    const li = document.createElement('li');
    li.className = 'lb-row' + (p.me ? ' me' : '');
    const info = el('span', '', 'lb-info');
    info.append(el('strong', p.me ? `${p.nickname} (나)` : p.nickname));
    info.append(el('small', p.active === false
      ? `랭킹 상대 ${p.opponents ?? 0}/${UNIVERSITY_MIN_OPPONENTS}명 · 집계 전`
      : `${p.wins}승 ${p.losses}패 ${p.draws}무`));
    li.append(el('span', rankText(p.rank), 'lb-rank'), info, tierBadge(p.elo), el('span', String(p.elo), 'lb-elo'));
    return li;
  }

  function el(tag, text, className) {
    const e = document.createElement(tag);
    e.textContent = text;
    if (className) e.className = className;
    return e;
  }

  return { render };
}
