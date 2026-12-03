// 시안용 스크립트: 화면 전환(#해시), 목록 그리기, 숫자 카운트업. 실제 앱 로직 아님.
const $ = (id) => document.getElementById(id);
const fmt = (n) => n.toLocaleString('en-US');
const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
const use = (id, cls = 'icon') => `<svg class="${cls}"><use href="#${id}"/></svg>`;

// ── 예시 데이터 (대학교는 이름만. 색은 --school 토큰 자리에 들어갈 값)
const MY_UNIV = '고려대학교';
const UNIV_COLOR = {
  연세대학교: '#003876', 고려대학교: '#8b0029', 서울대학교: '#0f0f70', 성균관대학교: '#0a6b3d',
  한양대학교: '#0e4a84', KAIST: '#004191', 부산대학교: '#005baa', 경희대학교: '#9e1b32',
};
const VS = [
  ['연세대학교', 58, 1212], ['고려대학교', 42, 1198], ['서울대학교', 37, 1187], ['성균관대학교', 33, 1164],
  ['한양대학교', 29, 1151], ['KAIST', 21, 1139], ['부산대학교', 26, 1122], ['경희대학교', 24, 1108],
];
const WEEK = [
  ['연세대학교', 41, 214], ['서울대학교', 35, 187], ['고려대학교', 31, 175], ['한양대학교', 27, 142],
  ['성균관대학교', 22, 128], ['부산대학교', 19, 96], ['KAIST', 14, 81],
];
const MINE = [
  ['귤껍질', '31승 9패', 1268], ['초록우산', '26승 11패', 1231], ['모래시계', '19승 10패', 1170],
  ['한강바람', '14승 6패', 1124, true], ['새벽버스', '17승 13패', 1097], ['솜사탕', '9승 7패', 1065],
  ['종이비행기', '11승 10패', 1041], ['도토리', '6승 6패', 1012],
];
const TIERS = [['bronze', '브론즈', 0], ['silver', '실버', 950], ['gold', '골드', 1050],
  ['platinum', '플래티넘', 1150], ['diamond', '다이아', 1250], ['master', '마스터', 1400]];
const tierOf = (elo) => [...TIERS].reverse().find((t) => elo >= t[2]);
const GAMES = [
  ['w', '승', '모카번', '빠른 매칭 · 어제', '+16'], ['l', '패', '유리구슬', '빠른 매칭 · 어제', '−14'],
  ['', '무', '달고나', '방 코드 · 2일 전', '0'], ['w', '승', '귤껍질', '친선전 · 3일 전', null],
];

// ── 목록
const univRow = ([name, people, pts], i, unit, max) => {
  const me = name === MY_UNIV;
  return `<li class="row${me ? ' me' : ''}">
    <span class="rank num">${i + 1}</span>
    <span class="mono" style="--c:${UNIV_COLOR[name]}">${name[0]}</span>
    <span class="name"><b>${name}${me ? '<em>우리 대학</em>' : ''}</b>
      ${max ? `<div class="meter"><i style="--v:${(pts / max).toFixed(3)}"></i></div>` : `<span class="cap">${unit} ${people}명</span>`}</span>
    <span class="pts num">${fmt(pts)}</span></li>`;
};
$('l-vs').innerHTML = VS.map((u, i) => univRow(u, i, '집계')).join('');
$('l-week').innerHTML = WEEK.map((u, i) => univRow(u, i, '참여', WEEK[0][2])).join('');
$('l-mine').innerHTML = MINE.map(([nick, record, elo, me], i) => {
  const [id, tier] = tierOf(elo);
  return `<li class="row${me ? ' me' : ''}">
    <span class="rank num">${i + 1}</span><span class="avatar">${nick[0]}</span>
    <span class="name"><b>${nick}${me ? '<em>나</em>' : ''}</b>
      <span class="cap"><img src="assets/tiers/tier-${id}.svg" alt="">${tier} · ${record}</span></span>
    <span class="pts num">${fmt(elo)}</span></li>`;
}).join('') + `<li class="list-label">아직 집계 전</li>
  <li class="row"><span class="rank num">–</span><span class="avatar">민</span>
    <span class="name"><b>민트초코</b><span class="cap">랭킹 상대 1/3명 · 2명 더 만나면 집계돼요</span></span><span class="pts"></span></li>`;
$('l-loading').innerHTML = [62, 48, 56, 44, 60, 40].map((w) =>
  `<div class="sk-row"><i class="sk"></i><i class="sk"></i><i class="sk" style="--w:${w}%"></i><i class="sk"></i></div>`).join('');
$('l-games').innerHTML = GAMES.map(([k, mark, nick, where, d]) => `<li class="line">
  <span class="result-badge ${k}">${mark}</span><span><b>${nick}</b><span class="cap">${where}</span></span>
  ${d === null ? '<span class="cap">반영 안 됨</span>' : `<span class="num ${d[0] === '+' ? 'up' : d[0] === '−' ? 'down' : 'flat'}">${d}</span>`}</li>`).join('');
$('ladder').innerHTML = TIERS.map(([id, name, min]) => {
  const state = id === 'gold' ? 'now' : min > 1124 ? 'off' : '';
  return `<li class="${state}"><img src="assets/tiers/tier-${id}.svg" alt="">${name}</li>`;
}).join('');

// 바코드: 정산표 아래 작은 디테일 한 곳
let x = 0;
$('barcode').innerHTML = [2, 1, 1, 3, 1, 2, 1, 1, 2, 3, 1, 1, 2, 1, 3, 1, 1, 2, 1, 2, 2, 1, 1, 3, 1, 1, 2].map((w, i) => {
  const r = i % 2 ? '' : `<rect x="${x}" width="${w}" height="16"/>`;
  x += w + 1;
  return r;
}).join('');

// ── 던지기 표시: s 성공, f 실패, c 지금, p 아직. '|' 뒤는 서든데스
const MARK_NAME = { s: '성공', f: '실패', c: '던지는 중', p: '아직' };
function marks(el, code) {
  el.innerHTML = [...code].map((c) => (c === '|' ? '<i class="sd"></i>' : `<i class="mark ${c === 'p' ? '' : c}"></i>`)).join('');
  el.setAttribute('aria-label', [...code].map((c) => (c === '|' ? '서든데스' : MARK_NAME[c])).join(', '));
}
const PLAY = {
  turn: { me: 'sfc', opp: 'sfp', score: [1, 1], round: '3번째 던지기', v: 0.6, left: '0.4초만 더 그대로' },
  'turn-sd': { me: 'sfs|c', opp: 'sfs|p', score: [2, 2], round: '서든데스 1 / 3', sd: true, v: 0.3, left: '0.7초만 더 그대로' },
  verdict: { me: 'sfc', opp: 'sfp', score: [1, 1], round: '3번째 던지기', verdict: 'ok', v: 1,
    title: '성공으로 봤어요', why: '1초 동안 흔들림 없이 서 있었어요' },
  'verdict-fail': { me: 'sfc', opp: 'sfp', score: [1, 1], round: '3번째 던지기', verdict: 'no', v: 0.7,
    title: '실패로 봤어요', why: '0.7초 서 있다가 넘어졌어요' },
};
function renderPlay(key) {
  const s = PLAY[key];
  const el = $('s-play');
  marks($('p-me').querySelector('.marks'), s.me);
  marks($('p-opp').querySelector('.marks'), s.opp);
  $('p-sa').textContent = s.score[0];
  $('p-sb').textContent = s.score[1];
  $('p-round').textContent = s.round;
  $('p-round').classList.toggle('sd', Boolean(s.sd));
  el.dataset.v = s.verdict ?? '';
  $('p-turn').hidden = Boolean(s.verdict);
  $('p-verdict').hidden = !s.verdict;
  $('p-seal').hidden = !s.verdict;
  $('p-chip').textContent = s.verdict ? '판정 끝' : s.sd ? '내 차례 · 서든데스' : '내 차례';
  el.querySelector('.detect').style.display = s.verdict === 'no' ? 'none' : '';
  el.querySelector('.tag').style.display = s.verdict ? 'none' : '';
  if (s.verdict) {
    $('p-seal-icon').setAttribute('href', s.verdict === 'ok' ? '#icon-check' : '#icon-close');
    $('v-ring').style.setProperty('--v', s.v);
    $('v-sec').textContent = s.v.toFixed(1);
    $('v-title').textContent = s.title;
    $('v-why').textContent = s.why;
    const m = $('v-mascot');
    m.src = `assets/mascot/bottle-${s.verdict === 'ok' ? 'cheer' : 'fallen'}.svg`;
    m.dataset.inset = s.verdict === 'ok' ? '.08 .15 .06 .2' : '.3 .1 .08 .1';
  } else {
    $('p-ring').style.setProperty('--v', s.v);
    $('p-sec').textContent = s.v.toFixed(1);
    $('p-left').textContent = s.left;
  }
}
marks($('r-me'), 'sfs|s');
marks($('r-opp'), 'sfs|f');

// ── 화면 전환
const ROUTES = {
  home: ['s-home', 'home', '홈'], match: ['s-match', null, '매칭 대기'],
  turn: ['s-play', null, '던지는 턴'], 'turn-sd': ['s-play', null, '턴(서든데스)'],
  verdict: ['s-play', null, '판정 확정'], 'verdict-fail': ['s-play', null, '판정(실패)'],
  result: ['s-result', null, '결과'],
  'rank-vs': ['s-rank', 'rank', '대학 대항'], 'rank-mine': ['s-rank', 'rank', '우리 대학'],
  'rank-week': ['s-rank', 'rank', '이번 주 도전'], me: ['s-me', 'me', '내 정보'],
  'rank-loading': ['s-rank', 'rank', '로딩'], 'rank-empty': ['s-rank', 'rank', '빈 상태'],
};
$('viewer').innerHTML = Object.entries(ROUTES).map(([k, r]) => `<a href="#${k}" data-route="${k}">${r[2]}</a>`).join('');
document.documentElement.style.setProperty('--school', UNIV_COLOR[MY_UNIV]);

function countUp(el) {
  const to = Number(el.dataset.count);
  const from = Number(el.dataset.from ?? to);
  if (reduced || from === to) { el.textContent = fmt(to); return; }
  const t0 = performance.now();
  const dur = 700;
  const tick = (t) => {
    const p = Math.min(1, (t - t0) / dur);
    el.textContent = fmt(Math.round(from + (to - from) * (1 - (1 - p) ** 3)));
    if (p < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function show() {
  const key = ROUTES[location.hash.slice(1)] ? location.hash.slice(1) : 'home';
  const [id, tab] = ROUTES[key];
  for (const s of document.querySelectorAll('.screen')) { s.hidden = s.id !== id; s.classList.remove('in'); }
  $('tabbar').hidden = !tab;
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('on', t.dataset.tab === tab);
  for (const a of document.querySelectorAll('[data-route]')) a.classList.toggle('on', a.dataset.route === key);
  if (id === 's-play') renderPlay(key);
  if (id === 's-rank') {
    const panel = key.slice(5);
    const seg = panel === 'loading' ? 'vs' : panel === 'empty' ? 'mine' : panel;
    for (const p of document.querySelectorAll('[data-panel]')) p.hidden = p.dataset.panel !== panel;
    for (const a of document.querySelectorAll('[data-seg]')) a.classList.toggle('on', a.dataset.seg === seg);
  }
  const screen = $(id);
  screen.querySelector('.scroll')?.scrollTo(0, 0);
  // 다음 프레임에 .in 을 붙여 막대·링이 0에서 자라게 한다
  requestAnimationFrame(() => requestAnimationFrame(() => {
    screen.classList.add('in');
    screen.querySelectorAll('[data-count]').forEach(countUp);
  }));
}
addEventListener('hashchange', show);
show();
