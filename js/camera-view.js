// 카메라 영상 + 감지 루프 + 상자 그리기.
// 카메라 점검 화면과 턴 화면이 같은 stage를 옮겨 가며 함께 쓴다.
import { CONFIG } from './config.js';
import { startCamera, stopCamera } from './camera.js';
import { loadDetector, detectFrame, detectorStatus } from './detector.js';

export class CameraView {
  constructor({ stage, video, canvas, loading }) {
    this.stage = stage;
    this.video = video;
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.loading = loading;
    this.running = false;
    this.gen = 0; // stop/start 때마다 올려서 이전 루프를 멈춘다
    this.timer = null;
    this.loadingTimer = null;
    this.onFrame = null; // (result, capturedAt, detectMs) => void
    this.onStop = null;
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
        const result = await detectFrame(this.video);
        if (gen !== this.gen) return;
        this.draw(result);
        this.onFrame?.(result, startedAt, performance.now() - startedAt);
      }
    } catch (err) {
      console.error(err);
    }
    if (gen !== this.gen) return;
    const elapsed = performance.now() - startedAt;
    this.timer = setTimeout(() => this.loop(gen), Math.max(0, CONFIG.DETECT_INTERVAL_MS - elapsed));
  }

  draw({ bottle, bottles, others }) {
    const { video, canvas, ctx } = this;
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
    for (const o of CONFIG.SHOW_OTHER_OBJECTS ? others : []) {
      this.drawBox(o.bbox, 'rgba(200,200,200,0.7)', lw, `${o.cls} ${o.score.toFixed(2)}`, fontSize, [6, 6]);
    }
    // 병: 초록 = 서 있음, 주황 = 누움
    for (const b of bottles) {
      const color = b.standing ? '#22c55e' : '#f59e0b';
      this.drawBox(b.bbox, color, lw * (b === bottle ? 1.5 : 1), `병 ${b.score.toFixed(2)} · ${b.ratio.toFixed(2)}`, fontSize);
    }
  }

  drawBox({ x, y, w, h }, color, lw, label, fontSize, dash = []) {
    const { ctx } = this;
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
}
