// 화면 공용 조각: 아이콘·마스코트·숫자·목록 줄. 모양은 전부 style.css 클래스가 정한다.
import { CONFIG } from './config.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

// h('span', 'cap', '글자', 요소…) — 클래스가 없으면 '' 또는 null
export function h(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}

// index.html 맨 위 스프라이트의 아이콘 (#icon-*, #i-*)
export function icon(name, className = '') {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('class', `icon ${className}`.trim());
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(SVG_NS, 'use');
  use.setAttribute('href', `#${name}`);
  svg.append(use);
  return svg;
}

export const MASCOT = (name) => `assets/mascot/bottle-${name}.svg`;
// 그림 120 정사각 틀 안의 빈 여백 비율(위 오른쪽 아래 왼쪽). 겹침 검사 도구가 실제 그려진 범위를 잴 때 쓴다.
const MASCOT_INSET = {
  default: '.12 .32 .06 .32', waiting: '.1 .15 .06 .2', surprised: '.1 .2 .06 .2',
  cheer: '.08 .15 .06 .2', fallen: '.3 .1 .08 .1', celebrate: '.06 .2 .06 .2',
};

// 이미 있는 img의 마스코트 표정을 바꾼다
export function setMascot(img, name) {
  img.src = MASCOT(name);
  img.dataset.inset = MASCOT_INSET[name] ?? '';
}

// 마스코트: default | waiting | surprised | cheer | fallen | celebrate
export function mascot(name, className = '') {
  const img = document.createElement('img');
  setMascot(img, name);
  img.alt = '';
  if (className) img.className = className;
  return img;
}

export const fmt = (n) => Number(n).toLocaleString('ko-KR');

export function num(value, className = '') {
  return h('span', `num ${className}`.trim(), typeof value === 'number' ? fmt(value) : String(value));
}

// 숫자가 from에서 to까지 올라간다 (움직임 줄이기 설정이면 바로)
export function countUp(node, from, to, ms = CONFIG.COUNT_UP_MS) {
  cancelAnimationFrame(node._count);
  if (reducedMotion() || from === to || !Number.isFinite(from)) {
    node.textContent = fmt(to);
    return;
  }
  const t0 = performance.now();
  const step = (now) => {
    const p = Math.min(1, (now - t0) / ms);
    const eased = 1 - (1 - p) ** 3;
    node.textContent = fmt(Math.round(from + (to - from) * eased));
    if (p < 1) node._count = requestAnimationFrame(step);
  };
  node._count = requestAnimationFrame(step);
}

// 점수 변화: ▲18 / ▼14
export function delta(diff, className = '') {
  const box = h('span', `delta ${diff >= 0 ? 'up' : 'down'} ${className}`.trim());
  const tri = icon('i-tri', diff >= 0 ? 'tri' : 'tri tri-down');
  box.append(tri, String(Math.abs(diff)));
  box.setAttribute('aria-label', `${diff >= 0 ? '올라감' : '내려감'} ${Math.abs(diff)}`);
  return box;
}

export const initial = (name) => [...String(name || '?')][0] ?? '?';
export const avatar = (name, className = '') => h('span', `avatar ${className}`.trim(), initial(name));
export const mono = (name) => h('span', 'mono', initial(name));

// 던지기 표시: ● 성공, ✕ 실패, ○ 아직, 서든데스는 선 뒤에
// throws = [{ nickname, phase, success }], currentPhase = 지금 이 사람이 던질 차례면 'regular' | 'sudden'
export function marks(throws, name, total, currentPhase = null) {
  const box = h('div', 'marks');
  box.setAttribute('role', 'img');
  const mine = throws.filter((t) => t.nickname === name);
  const regular = mine.filter((t) => t.phase === 'regular');
  const sudden = mine.filter((t) => t.phase === 'sudden');
  const mark = (t) => h('i', `mark ${t.success ? 's' : 'f'}`);
  for (let i = 0; i < total; i++) {
    if (regular[i]) box.append(mark(regular[i]));
    else box.append(h('i', currentPhase === 'regular' && i === regular.length ? 'mark c' : 'mark'));
  }
  if (sudden.length || currentPhase === 'sudden') {
    box.append(h('i', 'sd'));
    for (const t of sudden) box.append(mark(t));
    if (currentPhase === 'sudden') box.append(h('i', 'mark c'));
  }
  const ok = mine.filter((t) => t.success).length;
  box.setAttribute('aria-label', `성공 ${ok}번, 실패 ${mine.length - ok}번`);
  return box;
}

// 결과 화면 위쪽: 결과 칩 + 큰 숫자(점수 변화가 주인공) + 마스코트
//   chip: { text, tone: 'ok' | 'no' | 'flat', icon }
//   value: 숫자면 from에서 올라간다. text면 그대로.
export function renderOutcome(box, { chip, cap, value, from, text, unit, diff, mascotName, goal }) {
  const chipEl = h('span', `verdict-chip ${chip.tone ?? 'flat'}`, chip.icon ? icon(chip.icon, 'icon-s') : null, chip.text);
  const big = h('span', 'big num', text ?? '');
  const gain = h('div', 'gain', big);
  if (unit) gain.append(h('span', 'unit', unit));
  if (Number.isFinite(diff) && diff !== 0) gain.append(delta(diff));
  if (mascotName) gain.append(mascot(mascotName, 'gain-mascot'));
  box.replaceChildren(chipEl, h('span', 'cap', cap), gain);
  if (goal) box.append(goal);
  if (text === undefined) countUp(big, from ?? value, value);
}

// 티어 진행 막대 + "플래티넘까지 8점"
export function tierGoal(tier, badge) {
  const fill = h('i');
  fill.style.setProperty('--v', tier.progress.toFixed(3));
  const next = tier.next ? `${tier.next.name}까지 ${fmt(tier.toNext)}점` : '가장 높은 티어예요';
  return h('div', 'goal', h('div', 'bar', fill), h('p', 'cap', badge, h('span', '', next)));
}

// 랭킹 화면 위쪽 "우리 대학 2위" 묶음
//   who: 글자 또는 요소, place: 숫자 | null, unit: '위', stat: { value, label }, lead: 글자 | 요소, actions: 버튼들
export function renderStanding(box, { who, place, unit = '위', stat, lead, mascotName, actions = [] }) {
  // 순위가 없으면 큰 숫자 대신 "순위 전"
  const placeEl = place ? h('p', 'place', num(place), h('span', '', unit)) : h('p', 'place none', h('span', '', '순위 전'));
  if (mascotName) placeEl.append(mascot(mascotName));
  box.replaceChildren(h('div', '', h('p', 'who', h('i'), who), placeEl));
  if (stat) box.append(h('div', 'side-stat', num(stat.value), h('span', 'cap', stat.label)));
  if (lead) box.append(h('p', 'lead', lead));
  box.append(...actions);
  box.hidden = false;
}

// 빈 상태: 마스코트 + 한 줄 설명 + 버튼
export function emptyState({ mascotName = 'default', title, text, action, cap }) {
  const box = h('section', 'empty', h('div', 'spot', mascot(mascotName)), h('h2', '', title));
  if (text) box.append(h('p', '', text));
  if (action) box.append(action);
  if (cap) box.append(h('p', 'cap', cap));
  return box;
}

// 목록 한 줄: 순위 · 표식 · 이름(+설명) · 점수
export function listRow({ rank, badge, name, tag, cap, points, me = false, className = '' }) {
  const title = h('b', '', h('span', 'ellipsis', name));
  if (tag) title.append(h('em', '', tag));
  const info = h('span', 'name', title);
  if (cap) info.append(h('span', 'cap', ...[].concat(cap)));
  return h('li', `row ${me ? 'me' : ''} ${className}`.trim(),
    num(rank ?? '–', 'rank'), badge, info, points === undefined ? h('span', 'pts') : num(points, 'pts'));
}

export function skeletonRows(count = 5) {
  const widths = [62, 48, 56, 44, 60, 40];
  return Array.from({ length: count }, (_, i) => {
    const bar = h('i', 'sk');
    bar.style.setProperty('--w', `${widths[i % widths.length]}%`);
    return h('li', 'sk-row', h('i', 'sk'), h('i', 'sk'), bar, h('i', 'sk'));
  });
}

export function button(text, className, onClick, iconName) {
  const b = h('button', className, iconName ? icon(iconName) : null, text);
  b.type = 'button';
  if (onClick) b.addEventListener('click', onClick);
  return b;
}
