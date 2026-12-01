import { CONFIG } from './config.js';
import { startCamera, stopCamera, CameraError } from './camera.js';
import { loadDetector, detectFrame, backendName } from './detector.js';
import { ensurePlayers, listMatches, listPlayers } from './storage.js';
import { downloadAttemptCsv } from './attempt-csv.js';

const $ = (id) => document.getElementById(id);

const video = $('video');
const canvas = $('overlay');
const ctx = canvas.getContext('2d');

let running = false;
let timer = null;
let bestScore = 0;
let mode = 'duel';
let introReturn = 'screen-settings';

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}

function showError(id, msg) {
  const el = $(id);
  el.textContent = msg;
  el.hidden = !msg;
}

for (const button of document.querySelectorAll('[data-screen]')) {
  button.addEventListener('click', () => {
    const { screen } = button.dataset;
    if (screen === 'screen-intro') {
      introReturn = button.closest('.screen').id;
      showError('intro-error', '');
    }
    showScreen(screen);
    if (screen === 'screen-records') renderRecords();
  });
}

const namesForm = $('names-form');
const secondInput = namesForm.elements.namedItem('second');
for (const button of document.querySelectorAll('[data-mode]')) {
  button.addEventListener('click', () => {
    mode = button.dataset.mode;
    const solo = mode === 'solo';
    $('second-player').hidden = solo;
    secondInput.disabled = solo;
    secondInput.required = !solo;
    showError('names-error', '');
    showScreen('screen-names');
  });
}

namesForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const names = [...new FormData(namesForm).values()].map((name) => name.trim());
  if (new Set(names).size !== names.length) {
    showError('names-error', '서로 다른 닉네임을 입력해 주세요.');
    return;
  }
  try {
    const players = await ensurePlayers(names);
    $('turn-player').textContent = `첫 턴 · ${players[0].nickname}`;
    // TODO(Claude): 종목 상태 머신을 연결해 턴 진행과 결과 확정을 처리한다.
    showScreen('screen-turn');
  } catch (err) {
    showError('names-error', err.message);
  }
});

async function renderRecords() {
  const ranking = $('ranking');
  const history = $('match-history');
  ranking.replaceChildren();
  history.replaceChildren();
  showError('records-error', '');
  try {
    const [players, matches] = await Promise.all([listPlayers(), listMatches()]);
    players.sort((a, b) => b.elo - a.elo || a.nickname.localeCompare(b.nickname, 'ko'));
    for (const player of players) {
      const row = ranking.insertRow();
      for (const value of [player.nickname, player.elo, player.wins, player.losses, player.draws]) {
        row.insertCell().textContent = value;
      }
    }
    if (!players.length) {
      const empty = ranking.insertRow().insertCell();
      empty.colSpan = 5;
      empty.textContent = '등록된 선수가 없습니다.';
    }
    for (const match of matches.reverse()) {
      const item = document.createElement('li');
      item.textContent = `${new Date(match.timestamp).toLocaleString('ko-KR')} · ${match.nicknames.join(' / ')} · ${match.resultLabel}`;
      history.append(item);
    }
    if (!matches.length) {
      const empty = document.createElement('li');
      empty.textContent = '저장된 경기가 없습니다.';
      history.append(empty);
    }
  } catch {
    showError('records-error', '저장된 전적을 불러오지 못했습니다.');
  }
}

$('export-attempts').addEventListener('click', async () => {
  showError('export-error', '');
  try {
    await downloadAttemptCsv();
  } catch {
    showError('export-error', '시도 로그를 내보내지 못했습니다.');
  }
});

$('intro-back').addEventListener('click', () => showScreen(introReturn));

$('hint-thresholds').textContent =
  `기준: score ≥ ${CONFIG.MIN_SCORE}, 높이/너비 ≥ ${CONFIG.STANDING_RATIO} 이면 '서 있음' · ${CONFIG.DETECT_INTERVAL_MS}ms마다 감지`;

$('btn-start').addEventListener('click', async () => {
  showError('intro-error', '');
  const btn = $('btn-start');
  btn.disabled = true;
  try {
    await startCamera(video);
    showScreen('screen-camera');
    $('loading').hidden = false;
    await loadDetector();
    $('loading').hidden = true;
    $('stat-backend').textContent = backendName();
    bestScore = 0;
    running = true;
    loop();
  } catch (err) {
    stopCamera(video);
    showScreen('screen-intro');
    showError('intro-error', err instanceof CameraError ? err.message : `오류: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
});

$('btn-stop').addEventListener('click', stop);

function stop() {
  running = false;
  clearTimeout(timer);
  stopCamera(video);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  showScreen('screen-intro');
}

// 앱이 백그라운드로 가면 카메라를 끈다.
document.addEventListener('visibilitychange', () => {
  if (document.hidden && running) stop();
});

async function loop() {
  if (!running) return;
  const started = performance.now();
  try {
    if (video.readyState >= 2 && video.videoWidth > 0) {
      const result = await detectFrame(video);
      const ms = performance.now() - started;
      if (running) render(result, ms);
    }
  } catch (err) {
    console.error(err);
  }
  if (!running) return;
  const elapsed = performance.now() - started;
  timer = setTimeout(loop, Math.max(0, CONFIG.DETECT_INTERVAL_MS - elapsed));
}

function render({ bottle, bottles, others }, ms) {
  const vw = video.videoWidth;
  const vh = video.videoHeight;
  if (canvas.width !== vw || canvas.height !== vh) {
    canvas.width = vw;
    canvas.height = vh;
  }
  ctx.clearRect(0, 0, vw, vh);
  const lw = Math.max(2, Math.round(vw / 160));
  const fontSize = Math.max(14, Math.round(vw / 22));
  ctx.font = `bold ${fontSize}px sans-serif`;
  ctx.textBaseline = 'top';

  // 다른 물체 (디버그용, 흐리게)
  for (const o of others) {
    drawBox(o.bbox, 'rgba(200,200,200,0.7)', lw, `${o.cls} ${o.score.toFixed(2)}`, fontSize, [6, 6]);
  }
  // 병
  for (const b of bottles) {
    const color = b.standing ? '#22c55e' : '#f59e0b';
    drawBox(b.bbox, color, lw * (b === bottle ? 1.5 : 1), `병 ${b.score.toFixed(2)} · ${b.ratio.toFixed(2)}`, fontSize);
  }

  // 상태
  const status = $('status');
  if (!bottle) {
    status.textContent = '병 없음';
    status.className = 'status status-none';
  } else if (bottle.standing) {
    status.textContent = '✅ 서 있음';
    status.className = 'status status-standing';
  } else {
    status.textContent = '↘ 누움 / 기울어짐';
    status.className = 'status status-fallen';
  }

  if (bottle) bestScore = Math.max(bestScore, bottle.score);
  $('stat-score').textContent = bottle ? bottle.score.toFixed(2) : '-';
  $('stat-ratio').textContent = bottle ? bottle.ratio.toFixed(2) : '-';
  $('stat-best').textContent = bestScore ? bestScore.toFixed(2) : '-';
  $('stat-ms').textContent = `${Math.round(ms)}ms`;
  $('stat-res').textContent = `${vw}×${vh}`;
}

function drawBox({ x, y, w, h }, color, lw, label, fontSize, dash = []) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.setLineDash(dash);
  ctx.strokeRect(x, y, w, h);
  ctx.setLineDash([]);
  const pad = 4;
  const tw = ctx.measureText(label).width + pad * 2;
  const th = fontSize + pad * 2;
  const ty = y - th >= 0 ? y - th : y;
  ctx.fillStyle = color;
  ctx.fillRect(x, ty, tw, th);
  ctx.fillStyle = '#000';
  ctx.fillText(label, x + pad, ty + pad);
  ctx.restore();
}
