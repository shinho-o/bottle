// 카메라 영상 + 감지 루프 + 상자 그리기.
// 카메라 점검 화면과 턴 화면이 같은 stage를 옮겨 가며 함께 쓴다.
import { CONFIG } from './config.js';
import { startCamera, stopCamera } from './camera.js';
import { loadDetector, detectFrame, detectorStatus } from './detector.js';
import { createPerfMeter } from './detect/perf.js';
import { createTraceRecorder } from './detect/trace.js';
import { getPose, poseAdvice } from './detect/orientation.js';

export class CameraView {
  // advice: 촬영 각도 안내 글자 요소 (없으면 안내를 표시하지 않는다)
  constructor({ stage, video, canvas, loading, advice = null }) {
    this.stage = stage;
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.loading = loading;
    this.advice = advice;
    this.running = false;
    this.gen = 0; // stop/start 때마다 올려서 이전 루프를 멈춘다
    this.timer = null;
    this.loadingTimer = null;
    // (result, capturedAt, detectMs) => void | string
    // 문자열을 돌려주면 판정 상태로 보고 트레이스에 함께 남긴다 (카메라 점검의 연습 던지기)
    this.onFrame = null;
    this.onStop = null;
    this.perf = createPerfMeter(CONFIG);
    // 카메라가 켜져 있는 동안의 감지 기록(숫자만). 카메라 점검 화면에서 내려받는다.
    this.trace = createTraceRecorder(CONFIG);
    this.hint = null; // 확대 감지 위치: { bbox, t } 마지막으로 본 병
    this.scanIndex = 0; // 병 위치를 모를 때 훑을 칸 번호
    this.hintMisses = 0; // 확대 위치에서 연속으로 못 찾은 프레임 수
    this.theme = null; // 상자 글꼴·색 (style.css 토큰에서 읽는다)
    this.showRoi = false; // 확대 감지 영역 점선 표시 (카메라 점검 화면)
  }

  // 이 화면의 .stage-slot으로 카메라 영역을 옮긴다.
  attachTo(screenEl) {
    const slot = screenEl.querySelector('.stage-slot');
    if (slot && this.stage.parentElement !== slot) slot.append(this.stage);
  }

  async start() {
    if (this.running) return;
    await startCamera(this.video);
    this.running = true;
    const gen = ++this.gen;
    this.showLoading();
    try {
      await loadDetector();
    } catch (err) {
      this.loading.textContent = `모델을 불러오지 못했습니다: ${err.message}`;
      throw err;
    }
    if (gen !== this.gen) return;
    this.hideLoading();
    this.perf.reset();
    this.perf.warmupMs = detectorStatus().warmupMs;
    this.hint = null;
    this.hintMisses = 0;
    this.loop(gen);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.gen++;
    clearTimeout(this.timer);
    this.hideLoading();
    stopCamera(this.video);
    this.ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    this.setAdvice(null);
    this.onStop?.();
  }

  showLoading() {
    const update = () => {
      const s = detectorStatus();
      if (s.state === 'ready') return this.hideLoading();
      const sec = Math.floor(s.elapsedMs / 1000);
      this.loading.textContent =
        `${s.stage || '모델 불러오는 중'}… ${sec}초\n처음 방문하면 모델을 다운로드해요.`;
    };
    this.loading.hidden = false;
    update();
    clearInterval(this.loadingTimer);
    this.loadingTimer = setInterval(update, 500);
  }

  hideLoading() {
    clearInterval(this.loadingTimer);
    this.loading.hidden = true;
  }

  async loop(gen) {
    if (gen !== this.gen) return;
    const startedAt = performance.now();
    try {
      if (this.video.readyState >= 2 && this.video.videoWidth > 0) {
        const result = await detectFrame(this.video, {
          ...this.roiOptions(startedAt),
          roi: this.roiAllowed(),
          scan: this.scanIndex++,
        });
        if (gen !== this.gen) return;
        result.pose = getPose(); // 폰 기울기 (모르면 null) → 판정기 각도 보정·트레이스
        const ms = performance.now() - startedAt;
        this.perf.record(startedAt, ms, result.roiMs);
        if (result.bottle) {
          this.hint = { bbox: result.bottle.bbox, t: startedAt };
          this.hintMisses = 0;
        } else if (this.hint) {
          this.hintMisses++;
        }
        this.draw(result);
        const phase = this.onFrame?.(result, startedAt, ms);
        const size = { w: this.video.videoWidth, h: this.video.videoHeight };
        this.trace.add(result, startedAt, ms, typeof phase === 'string' ? phase : null, size);
      }
    } catch (err) {
      console.error(err);
    }
    if (gen !== this.gen) return;
    const elapsed = performance.now() - startedAt;
    this.timer = setTimeout(() => this.loop(gen), Math.max(0, this.perf.interval() - elapsed));
  }

  // 마지막으로 본 병이 ROI_HINT_TTL_MS 안이면 그 자리를 확대 감지 후보로.
  // 그 자리를 확대해도 못 찾으면(모델이 몇 px 차이에도 놓친다) 칸 훑기와 번갈아 하고, 확대 배율도 바꿔 본다.
  roiOptions(now) {
    if (!this.hint || now - this.hint.t > CONFIG.ROI_HINT_TTL_MS) return { hint: null };
    if (!this.hintMisses) return { hint: this.hint.bbox };
    if (this.hintMisses % 2 === 1) return { hint: null };
    const scales = CONFIG.ROI_RETRY_SCALES;
    return { hint: this.hint.bbox, roiScale: scales[(this.hintMisses >> 1) % scales.length] };
  }

  // 확대 감지를 더해도 감지 간격 안에 들어오면 매 프레임, 아니면 한 프레임 걸러 한 번
  roiAllowed() {
    const p = this.perf;
    if (!p.avgRoiMs || p.avgMs <= CONFIG.DETECT_INTERVAL_MS) return true;
    return p.frames % 2 === 0;
  }

  // 상자 글꼴·색은 style.css 토큰을 따른다 (캔버스의 --overlay-font, 카메라 위 색 토큰)
  readTheme() {
    const css = getComputedStyle(this.canvas);
    const token = (name, fallback) => css.getPropertyValue(name).trim() || fallback;
    return {
      font: token('--overlay-font', CONFIG.OVERLAY_FONT_FAMILY),
      standing: token('--ok-on-dark', 'white'),
      other: token('--on-cam', 'white'),
      dim: token('--on-cam-2', 'white'),
      chip: token('--cam-chip', 'black'),
    };
  }

  // 촬영 각도 안내는 글자 요소로 보여 준다 (좁은 화면에서도 줄바꿈되어 잘리지 않게)
  setAdvice(text) {
    if (!this.advice) return;
    if (this.advice.textContent !== (text ?? '')) this.advice.textContent = text ?? '';
    this.advice.hidden = !text;
  }

  draw({ bottle, bottles, others, roi, pose }) {
    const { video, canvas, ctx } = this;
    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (canvas.width !== vw || canvas.height !== vh) {
      canvas.width = vw;
      canvas.height = vh;
    }
    ctx.clearRect(0, 0, vw, vh);
    const lw = Math.max(2, Math.round(vw / 160));
    const fontSize = Math.max(14, Math.round(vw / 24));
    const theme = this.theme ??= this.readTheme();
    ctx.font = `600 ${fontSize}px ${theme.font}`;
    ctx.textBaseline = 'middle';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 확대 감지 영역 (카메라 점검 화면에서만)
    if (roi && this.showRoi) {
      ctx.save();
      ctx.strokeStyle = theme.dim;
      ctx.lineWidth = Math.max(1, lw / 2);
      ctx.setLineDash([4, 4]);
      ctx.strokeRect(roi.x, roi.y, roi.side, roi.side);
      ctx.restore();
    }
    // 다른 물체 (디버그용, 흐리게)
    for (const o of CONFIG.SHOW_OTHER_OBJECTS ? others : []) {
      this.drawBox(o.bbox, theme.dim, lw, `${o.cls} ${o.score.toFixed(2)}`, fontSize, [6, 6]);
    }
    // 병: 초록 모서리 = 서 있음, 흰 모서리 = 누움. 카메라 점검 화면에서는 score · 높이/너비도 함께.
    for (const b of bottles) {
      const color = b.standing ? theme.standing : theme.other;
      const state = b.standing ? '서 있음' : '누움';
      const label = this.showRoi ? `${state} ${b.score.toFixed(2)} · ${b.ratio.toFixed(2)}` : state;
      this.drawBox(b.bbox, color, lw * (b === bottle ? 1.5 : 1), label, fontSize);
    }
    this.setAdvice(poseAdvice(pose)); // 폰 기울기를 알 때만
  }

  // 모서리만 둥글게 그린 감지 틀 + 위쪽 이름표 (dash가 있으면 점선 사각형)
  drawBox({ x, y, w, h }, color, lw, label, fontSize, dash = []) {
    const { ctx, theme } = this;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    if (dash.length) {
      ctx.setLineDash(dash);
      ctx.strokeRect(x, y, w, h);
    } else {
      const arm = Math.min(w, h) * 0.22;
      const r = Math.min(arm, lw * 4);
      const corner = (cx, cy, dx, dy) => {
        ctx.beginPath();
        ctx.moveTo(cx, cy + dy * arm);
        ctx.arcTo(cx, cy, cx + dx * arm, cy, r);
        ctx.lineTo(cx + dx * arm, cy);
        ctx.stroke();
      };
      corner(x, y, 1, 1);
      corner(x + w, y, -1, 1);
      corner(x + w, y + h, -1, -1);
      corner(x, y + h, 1, -1);
    }
    const padX = fontSize * 0.6;
    const tw = ctx.measureText(label).width + padX * 2;
    const th = fontSize * 1.8;
    const gap = fontSize * 0.4;
    const tx = Math.max(0, Math.min(this.canvas.width - tw, x + w / 2 - tw / 2));
    const ty = y - th - gap >= 0 ? y - th - gap : y + gap;
    ctx.fillStyle = theme.chip;
    ctx.beginPath();
    ctx.roundRect(tx, ty, tw, th, th / 2);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.fillText(label, tx + padX, ty + th / 2);
    ctx.restore();
  }
}