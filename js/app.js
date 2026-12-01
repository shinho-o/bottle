// 1단계: 카메라 + 병 인식 확인용 화면
import { CONFIG } from './config.js';
import { startCamera, stopCamera, CameraError } from './camera.js';
import { loadDetector, detectFrame, backendName } from './detector.js';

const $ = (id) => document.getElementById(id);

const video = $('video');
const canvas = $('overlay');
const ctx = canvas.getContext('2d');

let running = false;
let timer = null;
let bestScore = 0;

function showScreen(id) {
  document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === id));
}

function showIntroError(msg) {
  const el = $('intro-error');
  el.textContent = msg;
  el.hidden = !msg;
}

$('hint-thresholds').textContent =
  `기준: score ≥ ${CONFIG.MIN_SCORE}, 높이/너비 ≥ ${CONFIG.STANDING_RATIO} 이면 '서 있음' · ${CONFIG.DETECT_INTERVAL_MS}ms마다 감지`;

$('btn-start').addEventListener('click', async () => {
  showIntroError('');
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
    showIntroError(err instanceof CameraError ? err.message : `오류: ${err.message}`);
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
