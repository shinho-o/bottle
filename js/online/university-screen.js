// 🏆 랭킹 화면의 "대학교" 탭: 대학 대항 랭킹, 우리 대학 랭킹, 내 대학교 설정
// 대학교 이름만 받는다. 실명·학번·학과는 받지 않는다.
import * as online from './service.js';
import { tierBadge } from '../tiers.js';
import { normalizeUniversity, universityError, UNIVERSITY_MAX_LEN } from '../university.js';

export function createUniversityView({ $, showScreen }) {
  let view = 'vs'; // 'vs' 대학 대항 | 'mine' 우리 대학
  let me = null;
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
  input.maxLength = UNIVERSITY_MAX_LEN + 10; // "대학교" 등 줄어들 글자 여유
  input.addEventListener('input', () => {
    const v = normalizeUniversity(input.value);
    const msg = v && universityError(v);
    $('univ-preview').textContent = !v ? '' : msg || `"${v}"(으)로 저장돼요.`;
    $('univ-msg').textContent = '';
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const v = normalizeUniversity(input.value);
    if (!v) { $('univ-msg').textContent = '대학교 이름을 적어 주세요.'; return; }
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
    input.dispatchEvent(new Event('input'));
    const clear = $('univ-clear');
    clear.hidden = !me?.university;
    clear.dataset.confirm = '';
    clear.textContent = '대학교 지우기';
    input.focus();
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
      bar.append(el('p', '아직 내 대학교를 정하지 않았어요. 정하면 우리 대학 순위에 오르고 대학 대항전 점수에 보탬이 돼요.'), btn);
      bar.className = 'notice guide univ-me';
      return;
    }
    const btn = el('button', '변경', 'btn btn-secondary btn-inline');
    btn.addEventListener('click', openForm);
    bar.append(el('span', `🎓 내 대학교: `), el('strong', me.university), btn);
    bar.className = 'univ-me univ-me-set';
  }

  async function render() {
    const seq = ++renderSeq;
    for (const t of document.querySelectorAll('[data-univ]')) t.classList.toggle('active', t.dataset.univ === view);
    const info = $('univ-info');
    const list = $('univ-list');
    const mineBox = $('univ-mine');
    list.replaceChildren();
    mineBox.hidden = true;
    info.textContent = '불러오는 중…';
    me = await online.getProfile().catch(() => null);
    if (seq !== renderSeq) return;
    renderMeBar();

    try {
      if (view === 'vs') await renderVs(seq);
      else await renderMine(seq);
    } catch (err) {
      if (seq === renderSeq) info.textContent = err.message;
    }
  }

  async function renderVs(seq) {
    const { list, mine, topN, minMembers } = await online.getUniversityLeaderboard();
    if (seq !== renderSeq) return;
    $('univ-info').textContent = `대학별 상위 ${topN}명 평균 점수 · ${minMembers}명 이상 모인 대학만 순위에 올라요.`;
    if (!list.length) $('univ-info').textContent += ' 아직 순위에 오른 대학이 없어요. 친구들을 모아 보세요!';
    const ol = $('univ-list');
    for (const u of list) ol.append(univRow(u));
    if (mine) {
      const box = $('univ-mine');
      if (mine.rank) box.replaceChildren(univRow({ ...mine, mine: true }));
      else {
        const need = Math.max(minMembers - mine.members, 0);
        box.replaceChildren(el('p', `🎓 ${mine.university}: 지금 ${mine.members}명 · ${need}명 더 모이면 순위에 올라요!`, 'notice univ-need'));
      }
      box.hidden = false;
    }
  }

  async function renderMine(seq) {
    if (!me?.university) {
      $('univ-info').textContent = me
        ? '내 대학교를 정하면 우리 대학 학생들 순위를 볼 수 있어요.'
        : '온라인 닉네임과 대학교를 정하면 우리 대학 학생들 순위를 볼 수 있어요.';
      return;
    }
    const { university, members, list } = await online.getUniversityRanking({ university: me.university });
    if (seq !== renderSeq) return;
    $('univ-info').textContent = `🎓 ${university} · ${members}명 · 온라인 대결 Elo 순`;
    const ol = $('univ-list');
    for (const p of list) if (!p.outside) ol.append(playerRow(p));
    const mine = list.find((p) => p.me);
    if (mine) {
      $('univ-mine').replaceChildren(playerRow(mine));
      $('univ-mine').hidden = false;
    }
  }

  const MEDALS = ['🥇', '🥈', '🥉'];
  const rankText = (rank) => MEDALS[rank - 1] ?? String(rank);

  function univRow(u) {
    const li = document.createElement('li');
    li.className = 'lb-row univ-row' + (u.mine ? ' me' : '');
    const info = el('span', '', 'lb-info');
    info.append(el('strong', u.mine ? `${u.university} (우리 대학)` : u.university));
    info.append(el('small', u.topNickname ? `${u.members}명 · 1위 ${u.topNickname} ${u.topElo}` : `${u.members}명`));
    li.append(el('span', rankText(u.rank), 'lb-rank'), info, tierBadge(u.score), el('span', String(u.score), 'lb-elo'));
    return li;
  }

  function playerRow(p) {
    const li = document.createElement('li');
    li.className = 'lb-row' + (p.me ? ' me' : '');
    const info = el('span', '', 'lb-info');
    info.append(el('strong', p.me ? `${p.nickname} (나)` : p.nickname));
    info.append(el('small', `${p.wins}승 ${p.losses}패 ${p.draws}무`));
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
