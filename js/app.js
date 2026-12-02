// 화면 이동, 전적·설정, 카메라 점검
import { CONFIG } from './config.js';
import { CameraError } from './camera.js';
import { loadDetector, detectorStatus, backendName } from './detector.js';
import { CameraView } from './camera-view.js';
import { ensurePlayers, listMatches, listPlayers } from './storage.js';
import { downloadAttemptCsv } from './attempt-csv.js';
import { createGameScreen } from './game-screen.js';
import { createOnlineScreen } from './online/online-screen.js';
import { createHome } from './home.js';
import { createFriendsScreen } from './online/friends-screen.js';

const $ = (id) => document.getElementById(id);

const CAMERA_SCREENS = new Set(['screen-camera', 'screen-turn', 'screen-online-turn']);

const cameraView = new CameraView({
  stage: $('stage'),
  video: $('video'),
  canvas: $('overlay'),
  loading: $('loading'),
});

let mode = 'duel';
let introNext = null; // { kind: 'check' } | { kind: 'game', mode, nicknames } | { kind: 'run', title, run }
let introReturn = 'screen-home';
let bestScore = 0; // 카메라 점검 화면의 최고 score

let onlineScreen = null;
let home = null;
let friendsScreen = null;

function showScreen(id) {
  onlineScreen?.onLeave(id);
  if (!CAMERA_SCREENS.has(id)) cameraView.stop();
  const screen = $(id);
  if (CAMERA_SCREENS.has(id)) cameraView.attachTo(screen);
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s === screen));
  if (id === 'screen-records') renderRecords();
  if (id === 'screen-online') onlineScreen?.showLobby();
  if (id === 'screen-home') home?.renderHome();
  if (id === 'screen-leaderboard') home?.renderLeaderboard();
  if (id === 'screen-me') home?.renderMe();
  if (id === 'screen-friends') friendsScreen?.show();
  else friendsScreen?.leave();
  window.scrollTo(0, 0);
}

function showError(id, msg) {
  const el = $(id);
  el.textContent = msg;
  el.hidden = !msg;
}

const game = createGameScreen({ $, showScreen, showError, cameraView });
onlineScreen = createOnlineScreen({ $, showScreen, showError, cameraView, openIntro });
home = createHome({ $, showScreen, onlineScreen });
friendsScreen = createFriendsScreen({ $, showScreen, onlineScreen });
home.renderHome();

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
    .catch((err) => console.warn('오프라인 캐시를 준비하지 못했습니다.', err));
}

// ── 모델 미리 불러오기: 앱을 열자마자 시작해서 닉네임 입력하는 동안 준비한다.
function updateModelStatus() {
  const s = detectorStatus();
  const el = $('model-status');
  if (s.state === 'ready') el.textContent = 'AI 모델 준비 완료';
  else if (s.state === 'error') el.textContent = 'AI 모델을 불러오지 못했습니다. 카메라를 켜면 다시 시도합니다.';
  else el.textContent = `AI 모델 준비 중… ${Math.floor(s.elapsedMs / 1000)}초`;
  if (s.state === 'loading') setTimeout(updateModelStatus, 1000);
}
loadDetector().catch(() => {}).finally(updateModelStatus);
updateModelStatus();

// ── 화면 이동 버튼
for (const button of document.querySelectorAll('[data-screen]')) {
  button.addEventListener('click', () => showScreen(button.dataset.screen));
}

for (const button of document.querySelectorAll('[data-camera-check]')) {
  button.addEventListener('click', () => openIntro({ kind: 'check' }, button.closest('.screen').id));
}

function openIntro(next, returnTo) {
  introNext = next;
  introReturn = returnTo;
  $('intro-title').textContent = next.title ?? (next.kind === 'game' ? '카메라 준비' : '카메라 점검');
  $('intro-privacy').hidden = Boolean(next.video);
  $('intro-video').hidden = !next.video;
  showError('intro-error', '');
  showScreen('screen-intro');
}

$('intro-back').addEventListener('click', () => showScreen(introReturn));

// ── 닉네임 입력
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
    openIntro({ kind: 'game', mode, nicknames: players.map((p) => p.nickname) }, 'screen-names');
  } catch (err) {
    showError('names-error', err.message);
  }
});

// ── 카메라 시작 (안내 화면)
$('btn-start').addEventListener('click', async () => {
  if (introNext?.kind === 'game') {
    game.begin(introNext);
    return;
  }
  if (introNext?.kind === 'run') {
    introNext.run();
    return;
  }
  // 카메라 점검
  showError('intro-error', '');
  const btn = $('btn-start');
  btn.disabled = true;
  bestScore = 0;
  cameraView.onFrame = renderCheck;
  cameraView.onStop = null;
  showScreen('screen-camera');
  try {
    await cameraView.start();
    $('stat-backend').textContent = backendName();
  } catch (err) {
    showScreen('screen-intro');
    showError('intro-error', err instanceof CameraError ? err.message : `오류: ${err.message}`);
  } finally {
    btn.disabled = false;
  }
});

$('btn-stop').addEventListener('click', () => showScreen(introReturn));

// 앱이 백그라운드로 가면 카메라를 끈다.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) cameraView.stop();
});

// ── 카메라 점검 화면 표시
$('hint-thresholds').textContent =
  `기준: score ≥ ${CONFIG.MIN_SCORE}, 높이/너비 ≥ ${CONFIG.STANDING_RATIO} 이면 '서 있음' · ${CONFIG.DETECT_INTERVAL_MS}ms마다 감지`;

function renderCheck({ bottle }, _capturedAt, ms) {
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
  $('stat-res').textContent = `${$('video').videoWidth}×${$('video').videoHeight}`;
}

// ── 전적 · 랭킹
function renderSoloRecords(table, matches) {
  const byNickname = new Map();
  for (const match of matches) {
    if (match.mode !== 'solo') continue;
    const [nickname] = match.nicknames;
    const score = match.scores?.[nickname];
    if (!Number.isFinite(score)) continue;
    const record = byNickname.get(nickname) ?? { nickname, best: score, count: 0, total: 0 };
    record.best = Math.max(record.best, score);
    record.count++;
    record.total += score;
    byNickname.set(nickname, record);
  }
  const records = [...byNickname.values()].sort((a, b) =>
    b.best - a.best || a.nickname.localeCompare(b.nickname, 'ko'));
  if (!records.length) {
    const cell = table.insertRow().insertCell();
    cell.colSpan = 4;
    cell.textContent = '저장된 혼자 도전 기록이 없습니다.';
    return;
  }
  for (const { nickname, best, count, total } of records) {
    const row = table.insertRow();
    for (const value of [nickname, best, count, (total / count).toFixed(1)]) {
      row.insertCell().textContent = value;
    }
  }
}

async function renderRecords() {
  const ranking = $('ranking');
  const solo = $('solo-records');
  const history = $('match-history');
  ranking.replaceChildren();
  solo.replaceChildren();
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
    renderSoloRecords(solo, matches);
    for (const match of [...matches].reverse()) {
      const item = document.createElement('li');
      const unrated = match.mode === 'duel' && match.rated === false ? ' · 랭킹 미반영' : '';
      item.textContent = `${new Date(match.timestamp).toLocaleString('ko-KR')} · ${match.nicknames.join(' / ')} · ${match.resultLabel}${unrated}`;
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

// ── 설정
$('export-attempts').addEventListener('click', async () => {
  showError('export-error', '');
  try {
    await downloadAttemptCsv();
  } catch {
    showError('export-error', '시도 로그를 내보내지 못했습니다.');
  }
});
