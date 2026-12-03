// 화면 이동, 전적·설정, 카메라 점검
import { CONFIG } from './config.js';
import { CameraError } from './camera.js';
import { loadDetector, detectorStatus, backendName, isDetectorReady } from './detector.js';
import { CameraView } from './camera-view.js';
import { ensurePlayers, listMatches, listPlayers } from './storage.js';
import { downloadAttemptCsv } from './attempt-csv.js';
import { createGameScreen } from './game-screen.js';
import { createOnlineScreen } from './online/online-screen.js';
import { createHome } from './home.js';
import { createFriendsScreen } from './online/friends-screen.js';
import { createJudge, REASON_TEXT, SUCCESS, FAIL, verdictLabel } from './games/bottle.js';
import { downloadJson } from './detect/trace.js';
import { setAdaptState, getAdaptState, applyFeedback, judgeLog } from './detect/adapt.js';
import { getPose, orientationPermission } from './detect/orientation.js';
import { loadJudgeAdapt, saveJudgeAdapt, resetJudgeAdapt } from './storage.js';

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
  cameraView.showRoi = id === 'screen-camera';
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
  cameraView.onStop = () => checkUi.stopPractice();
  checkUi.refresh();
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
  `기준: score ≥ ${CONFIG.MIN_SCORE}, 높이/너비 ≥ ${CONFIG.STANDING_RATIO} 이면 '서 있음' · ${CONFIG.DETECT_INTERVAL_MS}ms마다 감지` +
  (CONFIG.CALIBRATE_ENABLED ? ` · 경기·연습에선 시작 때 세워 든 병 비율 × ${CONFIG.CALIB_RATIO_FACTOR}을 기준으로 씀` : '');

function renderCheck(frame, capturedAt, ms) {
  const { bottle } = frame;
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
  checkUi.renderPerf();
  return checkUi.practiceFrame(frame, capturedAt); // 연습 중이면 판정 상태를 트레이스에 남긴다
}

// ── 카메라 점검: 성능 표시 · 연습 던지기 · 감지 기록(트레이스) 내려받기
// 화면 요소는 index.html을 건드리지 않고 여기서 만든다.
function createCheckUi() {
  const screen = $('screen-camera');
  const stats = screen.querySelector('.stats');
  const addStat = (label) => {
    const div = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = '-';
    div.append(dt, dd);
    stats.append(div);
    return dd;
  };
  const el = {
    avg: addStat('평균 감지'),
    fps: addStat('FPS'),
    interval: addStat('감지 간격'),
    roi: addStat('확대 감지'),
    warmup: addStat('예열'),
    pose: addStat('폰 기울기'),
  };

  const make = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text) node.textContent = text;
    return node;
  };
  const practiceBtn = make('button', 'btn btn-primary', '연습 던지기 (AI 판정 시험)');
  const practiceStatus = make('p', 'hint');
  const labelBox = make('div');
  const labelQ = make('p', 'hint', '실제로는 어땠나요? (기록에 정답으로 남아요)');
  const labelRow = make('div', 'btn-row');
  const okBtn = make('button', 'btn btn-ok', '실제 성공');
  const badBtn = make('button', 'btn btn-danger', '실제 실패');
  labelRow.append(okBtn, badBtn);
  labelBox.append(labelQ, labelRow);
  labelBox.hidden = true;
  const downloadBtn = make('button', 'btn btn-secondary', '감지 기록 내려받기 (숫자만 · 영상 없음)');
  const clearBtn = make('button', 'btn btn-secondary', '감지 기록 비우기');
  const traceInfo = make('p', 'hint');
  $('btn-stop').before(practiceBtn, practiceStatus, labelBox, downloadBtn, clearBtn, traceInfo);

  let judge = null;
  let throwRec = null;     // 트레이스에 남긴 이번 연습 던지기
  let labelTarget = null;  // 정답을 기다리는 던지기
  let labelSummary = null; // 그 던지기의 판정 요약 (자동 보정용)

  function refresh() {
    const t = cameraView.trace;
    traceInfo.textContent = `감지 기록 ${t.frameCount}프레임 · 연습 던지기 ${t.throwCount}번 (이 기기 안에만 있음)`;
    practiceBtn.disabled = Boolean(judge);
    practiceBtn.textContent = judge ? '판정 중…' : '연습 던지기 (AI 판정 시험)';
  }

  function stopPractice() {
    if (judge) practiceStatus.textContent = '카메라가 꺼져서 연습 던지기를 취소했어요.';
    judge = null;
    throwRec = null;
    refresh();
  }

  practiceBtn.addEventListener('click', () => {
    if (!cameraView.running || !isDetectorReady()) {
      practiceStatus.textContent = '카메라와 AI가 준비된 뒤에 눌러 주세요.';
      return;
    }
    judge = createJudge();
    throwRec = null;
    labelTarget = null;
    labelBox.hidden = true;
    practiceStatus.textContent = '병을 세워 든 채로 시작했어요. 던지세요!';
    refresh();
  });

  function label(expected) {
    if (labelTarget) labelTarget.expected = expected;
    learnFromConfirm(labelSummary, expected);
    labelSummary = null;
    labelBox.hidden = true;
    practiceStatus.textContent += ` · 정답 "${verdictLabel(expected)}" 기록함`;
    labelTarget = null;
  }
  okBtn.addEventListener('click', () => label(SUCCESS));
  badBtn.addEventListener('click', () => label(FAIL));

  downloadBtn.addEventListener('click', () => {
    const t = cameraView.trace;
    if (!t.frameCount) {
      traceInfo.textContent = '아직 기록이 없어요. 카메라를 켜고 병을 비춰 주세요.';
      return;
    }
    const stamp = new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 15);
    downloadJson(t.toJSON({
      name: `camera-check-${stamp}`,
      perf: { backend: backendName(), avgMs: Math.round(cameraView.perf.avgMs), warmupMs: cameraView.perf.warmupMs },
    }), `bottle-trace-${stamp}.json`);
  });

  clearBtn.addEventListener('click', () => {
    cameraView.trace.clear();
    refresh();
  });

  return {
    refresh,
    stopPractice,
    renderPerf() {
      const p = cameraView.perf;
      el.avg.textContent = `${Math.round(p.avgMs)}ms`;
      el.fps.textContent = p.fps ? p.fps.toFixed(1) : '-';
      el.interval.textContent = `${p.interval()}ms`;
      el.roi.textContent = p.avgRoiMs ? `${Math.round(p.roiShare * 100)}% · ${Math.round(p.avgRoiMs)}ms` : '안 함';
      el.warmup.textContent = p.warmupMs != null ? `${Math.round(p.warmupMs)}ms` : '-';
      const pose = getPose();
      el.pose.textContent = pose
        ? `위 ${Math.round(pose.pitch)}° · 옆 ${Math.round(pose.roll)}°`
        : orientationPermission() === 'denied' ? '권한 없음' : '모름';
      refresh();
    },
    // 연습 던지기 중이면 판정기에 프레임을 넣고 판정 상태를 돌려준다
    practiceFrame(frame, capturedAt) {
      if (!judge) return null;
      if (!throwRec) throwRec = cameraView.trace.markThrow(capturedAt);
      const s = judge.update(frame, capturedAt);
      const base = `서 있음 기준 ${s.threshold.toFixed(2)}${s.calibRatio ? ` (내 병 ${s.calibRatio.toFixed(2)})` : ''}`;
      if (s.done) {
        throwRec.live = { verdict: s.verdict, reason: s.reason };
        practiceStatus.textContent = `AI 판정: ${verdictLabel(s.verdict)} — ${REASON_TEXT[s.reason] ?? ''} · ${base}`;
        labelTarget = throwRec;
        labelSummary = s.summary;
        labelBox.hidden = false;
        judge = null;
        throwRec = null;
        refresh();
        return 'done';
      }
      const left = (s.remainingMs / 1000).toFixed(1);
      const state = s.phase === 'waiting-leave' ? '던지세요!'
        : s.standingMs > 0 ? `서 있음 ${(s.standingMs / 1000).toFixed(1)}초…` : '지켜보는 중';
      practiceStatus.textContent = `${state} · ${left}초 · ${base}`;
      return s.phase;
    },
  };
}
const checkUi = createCheckUi();

// ── 판정 자동 보정: 사람이 확정한 결과(숫자 요약만)로 이 기기·각도의 서 있음 기준을 조금씩 맞춘다
loadJudgeAdapt().then(setAdaptState).catch(() => {});

async function learnFromConfirm(summary, humanVerdict) {
  if (!summary) return;
  const day = new Date().toISOString().slice(0, 10);
  const { state, changed } = applyFeedback(getAdaptState(), summary, humanVerdict, CONFIG, day);
  setAdaptState(state);
  try {
    await saveJudgeAdapt(state);
  } catch (err) {
    console.warn('자동 보정 저장 실패', err);
  }
  return changed;
}

// 턴 화면의 "맞음/아님" (판정 확정). 판정기는 끝날 때 judgeLog.last에 요약을 남긴다.
// TODO(Claude): game-screen.js 수정이 풀리면 confirm() 안에서 직접 부르도록 옮긴다.
for (const [id, agree] of [['btn-agree', true], ['btn-disagree', false]]) {
  $(id)?.addEventListener('click', () => {
    const last = judgeLog.last;
    if (!last || Date.now() - last.at > CONFIG.THROW_WINDOW_MS * 10) return;
    judgeLog.last = null; // 한 번만 반영
    const human = agree ? last.verdict : last.verdict === SUCCESS ? FAIL : SUCCESS;
    learnFromConfirm(last, human);
  });
}

// 설정 화면: 자동 보정 상태와 초기화
(function createAdaptSettings() {
  const screen = $('screen-settings');
  const home = screen.querySelector('[data-screen="screen-home"]');
  const info = document.createElement('p');
  info.className = 'hint';
  const btn = document.createElement('button');
  btn.className = 'btn btn-secondary';
  btn.textContent = '판정 자동 보정 초기화';
  const render = () => {
    const b = Object.entries(getAdaptState().buckets);
    btn.hidden = !CONFIG.ADAPT_ENABLED && !b.length;
    info.hidden = btn.hidden;
    info.textContent = b.length
      ? `판정 자동 보정 (이 기기, 숫자만 저장): ${b.map(([k, v]) => `${k === 'none' ? '각도 모름' : `피치 ${k.slice(1)}°~`} ${v.k >= 0 ? '+' : ''}${Math.round((Math.exp(v.k) - 1) * 100)}%`).join(' · ')}`
      : '판정 자동 보정: 아직 없음 (판정 확정이 쌓이면 이 기기에 맞춰 조금씩 바뀌어요, 최대 ±20%)';
  };
  btn.addEventListener('click', async () => {
    await resetJudgeAdapt();
    setAdaptState(null);
    render();
  });
  home.before(btn, info);
  render();
  for (const b of document.querySelectorAll('[data-screen="screen-settings"]')) b.addEventListener('click', render);
})();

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
