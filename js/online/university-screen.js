// 랭킹 화면의 "대학교" 탭: 대학 대항 랭킹, 우리 대학 랭킹, 이번 주 도전, 내 대학교 설정
// 대학교 이름만 받는다. 실명·학번·학과는 받지 않는다.
import * as online from './service.js';
import { tierBadge } from '../tiers.js';
import {
  normalizeUniversity, universityError, universityChange,
  UNIVERSITY_MAX_LEN, UNIVERSITY_LOCK_DAYS, UNIVERSITY_FIX_MINUTES, UNIVERSITY_TOP_N, UNIVERSITY_MIN_MEMBERS,
  UNIVERSITY_MIN_OPPONENTS, CHALLENGE_DAILY_POINTS,
} from '../university.js';
import { h, fmt, mono, avatar, button, listRow, renderStanding, emptyState, skeletonRows } from '../ui.js';

const CRITERIA = `대학 점수는 서로 다른 상대 ${UNIVERSITY_MIN_OPPONENTS}명 이상과 랭킹 경기를 한 학생 중 상위 ${UNIVERSITY_TOP_N}명의 평균이에요. 그런 학생이 ${UNIVERSITY_MIN_MEMBERS}명 이상이면 순위에 올라요.`;
const CHALLENGE_CRITERIA = `혼자 도전에서 AI와 내 확정이 둘 다 성공인 던지기 1번이 1점(하루 ${CHALLENGE_DAILY_POINTS}점까지)이에요. 매주 월요일 0시에 새로 시작해서 새 대학도 1위 할 수 있어요.`;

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
  let view = 'vs'; // 'vs' 대학 대항 | 'mine' 우리 대학 | 'challenge' 이번 주 도전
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
      lock.textContent = `대학교는 ${UNIVERSITY_LOCK_DAYS}일에 한 번만 바꿀 수 있어요. ${change.daysLeft}일 뒤에 바꿀 수 있어요.`;
    } else if (change.startsLock) {
      lock.textContent = `저장하면 ${UNIVERSITY_LOCK_DAYS}일 동안 다른 대학으로 못 바꿔요. (${UNIVERSITY_FIX_MINUTES}분 안에는 오타 수정 가능)`;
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
      saveBtn.textContent = '한 번 더';
      $('univ-msg').textContent = '한 번 더 누르면 저장돼요.';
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
      btn.textContent = '한 번 더 누르면 지워요';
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
  // 닉네임·대학교가 없을 때의 빈 상태 (정했으면 아래 순위 묶음이 대신한다)
  function renderMeBar() {
    const bar = $('univ-me');
    if (!me) {
      bar.replaceChildren(emptyState({
        title: '먼저 온라인 닉네임이 필요해요',
        text: '대학교 랭킹에 참여하려면 닉네임을 만들어 주세요.',
        action: button('닉네임 정하러 가기', 'btn btn-lime', () => showScreen('screen-online')),
      }));
    } else if (!me.university) {
      bar.replaceChildren(emptyState({
        title: '아직 대학교를 정하지 않았어요',
        text: '대학교를 정하면 우리 대학 순위에 오르고, 내 점수가 대학 대항에 들어가요.',
        action: button('내 대학교 정하기', 'btn btn-lime', openForm, 'icon-school'),
        cap: '대학교 이름만 받아요. 학과·학번·실명은 받지 않아요.',
      }));
    } else {
      bar.replaceChildren();
    }
  }

  // 순위 묶음: 우리 대학 몇 위 + 한 줄 동기 문구 + 행동 버튼
  // primary: 이 보기의 주요 행동(라임, 화면당 한 곳). 없으면 친구 부르기가 주요 행동.
  function renderGoal({ who, place, stat, lead, mascotName, shareAs = myUniv && shareText(myUniv), primary = null, shareLime = false }) {
    const box = $('univ-goal');
    if (!me?.university || !myUniv) { box.hidden = true; return; }
    const change = button('변경', 'btn-text', openForm);
    const share = button('같은 학교 친구 부르기', `btn btn-m ${shareLime ? 'btn-lime' : 'btn-quiet'}`, async () => {
      const r = await shareUniversity(myUniv, shareAs);
      const msg = { copied: '복사했어요. 친구에게 붙여 넣어 보내세요.', failed: '공유할 수 없어요. 주소를 직접 알려 주세요.' }[r];
      if (msg) $('univ-share-msg').textContent = msg;
    }, 'icon-share');
    renderStanding(box, {
      who: h('span', 'ellipsis', who), place, stat, lead, mascotName,
      actions: [primary, share].filter(Boolean),
    });
    box.querySelector('.who').append(change);
  }

  async function render({ openSettings = false, view: startView } = {}) {
    if (startView) view = startView;
    const seq = ++renderSeq;
    for (const t of document.querySelectorAll('[data-univ]')) {
      t.classList.toggle('active', t.dataset.univ === view);
      t.setAttribute('aria-selected', String(t.dataset.univ === view));
    }
    const info = $('univ-info');
    $('univ-list').replaceChildren(...skeletonRows());
    $('univ-contrib-box').hidden = true;
    $('univ-goal').hidden = true;
    $('univ-share-msg').textContent = '';
    info.textContent = view === 'challenge' ? CHALLENGE_CRITERIA : CRITERIA;
    me = await online.getProfile().catch(() => null);
    if (seq !== renderSeq) return;
    renderMeBar();
    if (openSettings && me) openForm();

    try {
      // 우리 대학 정보(순위·인원)는 세 보기 모두 순위 묶음에 쓴다
      const board = await online.getUniversityLeaderboard();
      if (seq !== renderSeq) return;
      myUniv = board.mine;
      $('univ-list').replaceChildren();
      if (view === 'vs') renderVs(board);
      else if (view === 'mine') await renderMine(seq);
      else await renderChallenge(seq);
    } catch (err) {
      if (seq !== renderSeq) return;
      $('univ-list').replaceChildren(h('li', 'msg', err.message));
    }
  }

  const to = (rank, name, gap) => h('span', '', `${rank}위 `, h('b', '', name), '까지 ', h('b', '', gap));

  function renderVs({ list, mine }) {
    // 목표 문구
    let lead = null;
    if (mine?.rank === 1) {
      const next = list[1];
      lead = next ? h('span', '', '2위 ', h('b', '', next.university), '와 평균 ', h('b', '', `${fmt(mine.score - next.score)}점`), ' 차이예요') : '지금 1위예요';
    } else if (mine?.rank) {
      const above = list[mine.rank - 2];
      lead = to(above.rank, above.university, `평균 ${fmt(above.score - mine.score + 1)}점`);
    } else if (mine) {
      const need = Math.max(UNIVERSITY_MIN_MEMBERS - mine.active, 1);
      lead = h('span', '', `점수에 들어가는 학생 ${mine.active}명 · `, h('b', '', `${need}명 더`), ' 모이면 순위에 올라요');
    }
    if (mine) {
      renderGoal({
        who: mine.university,
        place: mine.rank,
        stat: mine.rank ? { value: mine.score, label: '대학 점수' } : { value: mine.active, label: '집계 학생' },
        lead,
        mascotName: mine.rank === 1 ? 'celebrate' : null,
        shareLime: true,
      });
    }

    const ol = $('univ-list');
    for (const u of list) ol.append(univRow(u));
    if (!list.length) ol.append(h('li', 'msg', '아직 순위에 오른 대학이 없어요. 첫 대학이 되어 보세요.'));
    // 내 대학이 순위에 있는데 목록에 안 보일 때만 아래에 따로
    if (mine?.rank && !list.some((u) => u.mine)) {
      ol.append(h('li', 'list-label', '우리 대학'), univRow({ ...mine, mine: true }));
    }
  }

  async function renderMine(seq) {
    const ol = $('univ-list');
    if (!me?.university) {
      ol.append(h('li', 'msg', me
        ? '내 대학교를 정하면 우리 대학 학생들 순위를 볼 수 있어요.'
        : '온라인 닉네임과 대학교를 정하면 우리 대학 학생들 순위를 볼 수 있어요.'));
      return;
    }
    const { university, members, active, list, mine } = await online.getUniversityRanking({ university: me.university });
    if (seq !== renderSeq) return;
    const waiting = members - active;

    // 목표 문구: 내 점수가 대학 점수(상위 N명)에 들어가는지
    let lead = null;
    if (mine && !mine.active) {
      const need = Math.max(UNIVERSITY_MIN_OPPONENTS - (mine.opponents ?? 0), 1);
      lead = h('span', '', '서로 다른 상대 ', h('b', '', `${need}명`), `과 더 랭킹 대결하면 순위에 오르고 대학 점수에 들어가요 (지금 ${mine.opponents ?? 0}명)`);
    } else if (mine?.rank && mine.rank <= UNIVERSITY_TOP_N) {
      lead = `내 점수가 대학 점수(상위 ${UNIVERSITY_TOP_N}명)에 들어가요`;
    } else if (mine?.rank) {
      const cut = list[UNIVERSITY_TOP_N - 1];
      lead = cut ? h('span', '', `상위 ${UNIVERSITY_TOP_N}명까지 `, h('b', '', `${fmt(cut.elo - mine.elo + 1)}점`), ' · 들어가면 대학 점수에 반영돼요') : null;
    }
    renderGoal({
      who: `${university} 안에서`,
      place: mine?.rank ?? null,
      stat: { value: active, label: waiting > 0 ? `집계 학생 · 대기 ${waiting}명` : '집계 학생' },
      lead,
    });

    for (const p of list) ol.append(playerRow(p));
    if (!list.length) ol.append(h('li', 'msg', '아직 기준을 넘은 학생이 없어요. 서로 다른 상대와 랭킹 대결을 해 보세요.'));
    // 내가 목록 밖(순위 100위 밖이거나 아직 집계 전)일 때만 아래에 따로
    if (mine?.outside) ol.append(h('li', 'list-label', mine.active === false ? '아직 집계 전' : '내 순위'), playerRow(mine));
  }

  // 이번 주 도전: 대학별 혼자 도전 성공 합계 + 우리 대학 기여 순위
  async function renderChallenge(seq) {
    const [{ list, mine }, contrib] = await Promise.all([
      online.getChallengeLeaderboard(),
      me?.university ? online.getChallengeContributors({ university: me.university }) : null,
    ]);
    if (seq !== renderSeq) return;

    const myPoints = contrib?.list.find((c) => c.me)?.points ?? 0;
    let lead = null;
    if (mine?.rank === 1) {
      const next = list[1];
      lead = next ? h('span', '', '2위 ', h('b', '', next.university), '와 ', h('b', '', `${fmt(mine.points - next.points)}점`), ' 차이예요') : '이번 주 1위예요';
    } else if (mine?.rank) {
      const above = list[mine.rank - 2];
      lead = to(above.rank, above.university, `${fmt(above.points - mine.points + 1)}점`);
    } else if (mine) {
      lead = '이번 주 아직 0점 · 혼자 도전 한 판이면 바로 순위에 올라요';
    }
    if (mine) {
      myUniv = { ...myUniv, ...mine };
      renderGoal({
        who: `${mine.university} · 이번 주`,
        place: mine.rank,
        stat: { value: myPoints, label: '내 기여 점수' },
        lead,
        mascotName: mine.rank === 1 ? 'celebrate' : null,
        shareAs: challengeShareText(mine),
        primary: button('혼자 도전하러 가기', 'btn btn-lime btn-m',
          () => document.querySelector('[data-mode="solo"]')?.click(), 'icon-solo-target'),
      });
    }

    const ol = $('univ-list');
    const max = list[0]?.points ?? 0;
    for (const u of list) ol.append(challengeRow(u, max));
    if (!list.length) ol.append(h('li', 'msg', '이번 주 첫 점수를 올려 보세요.'));

    // 우리 대학 기여 순위
    if (contrib) {
      const box = $('univ-contrib');
      $('univ-contrib-title').textContent = `${contrib.university} 이번 주 기여 순위`;
      box.replaceChildren(...contrib.list.map((c) => listRow({
        rank: c.rank, badge: avatar(c.nickname), name: c.nickname, tag: c.me ? '나' : null, points: c.points, me: c.me,
      })));
      if (!contrib.list.length) box.append(h('li', 'msg', '아직 아무도 안 했어요. 첫 기여자가 되어 보세요.'));
      $('univ-contrib-box').hidden = false;
    }
  }

  function challengeRow(u, max) {
    const row = listRow({
      rank: u.rank, badge: mono(u.university), name: u.university, tag: u.mine ? '우리 대학' : null,
      cap: `참여 ${fmt(u.contributors)}명`, points: u.points, me: u.mine,
    });
    const fill = h('i');
    fill.style.setProperty('--v', (max ? u.points / max : 0).toFixed(3));
    row.querySelector('.name').append(h('div', 'meter', fill));
    return row;
  }

  function univRow(u) {
    return listRow({
      rank: u.rank, badge: mono(u.university), name: u.university, tag: u.mine ? '우리 대학' : null,
      cap: `집계 ${fmt(u.active)}명${u.topNickname ? ` · 1위 ${u.topNickname} ${fmt(u.topElo)}` : ''}`,
      points: u.score, me: u.mine,
    });
  }

  function playerRow(p) {
    return listRow({
      rank: p.rank, badge: avatar(p.nickname), name: p.nickname, tag: p.me ? '나' : null,
      cap: p.active === false
        ? `랭킹 상대 ${p.opponents ?? 0}/${UNIVERSITY_MIN_OPPONENTS}명 · 집계 전`
        : [tierBadge(p.elo), h('span', '', `· ${p.wins}승 ${p.losses}패${p.draws ? ` ${p.draws}무` : ''}`)],
      points: p.elo, me: p.me,
    });
  }

  return { render };
}
