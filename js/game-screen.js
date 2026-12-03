// 턴 화면(던지기·판정·확정)과 결과 화면(인정·저장)
import { CameraError } from './camera.js';
import { isDetectorReady } from './detector.js';
import { saveAttempt } from './storage.js';
import { buildMatchRecord, commitMatch } from './ranking.js';
import { BottleMatch, createJudge, verdictLabel, SUCCESS, FAIL, REASON_TEXT } from './games/bottle.js';
import * as online from './online/service.js';
import { CHALLENGE_THROWS } from './university.js';

// onConfirm(summary, confirmedVerdict): 사람이 확정한 결과를 판정 자동 보정에 넘긴다 (app.js, 기본 꺼짐)
export function createGameScreen({ $, showScreen, showError, cameraView, onConfirm = () => {} }) {
  let setup = null;        // { mode, nicknames } — 다시 하기용
  let match = null;
  let judge = null;        // 던지는 중이면 판정기
  let pending = null;      // AI 판정이 나와서 사람 확정을 기다리는 중: { verdict, bestScore, reason, hold, summary }
  let suddenAcked = 0;     // 안내를 확인한 서든데스 라운드
  let result = null;
  let accepts = {};        // nickname → true(인정) | false(거부)
  let quitArmed = null;
  let soloThrows = [];     // 혼자 도전 던지기 기록 (대학 도전 점수 제출용): { ai, confirmed, score }

  const statusEl = $('turn-status');
  const throwBtn = $('btn-throw');

  function setStatus(text, kind = 'none') {
    statusEl.textContent = text;
    statusEl.className = `status status-${kind}`;
  }

  // ── 경기 시작
  async function begin({ mode, nicknames }) {
    setup = { mode, nicknames };
    match = new BottleMatch({ mode, nicknames });
    judge = null;
    pending = null;
    suddenAcked = 0;
    soloThrows = [];
    showError('turn-error', '');
    showScreen('screen-turn');
    renderTurn();
    await ensureCamera();
  }

  async function ensureCamera() {
    cameraView.onFrame = onFrame;
    cameraView.onStop = onCameraStop;
    if (cameraView.running) return true;
    showError('turn-error', '');
    try {
      await cameraView.start();
      return true;
    } catch (err) {
      showError('turn-error', err instanceof CameraError ? err.message : `오류: ${err.message}`);
      return false;
    }
  }

  function onCameraStop() {
    if (judge) {
      // 던지는 중에 카메라가 꺼지면 이번 시도는 무효
      judge = null;
      setStatus('카메라가 꺼져서 이번 던지기를 취소했어요. 다시 던져 주세요.', 'fallen');
      updateButtons();
    }
  }

  // ── 턴 표시
  function renderTurn() {
    const turn = match.nextTurn();
    if (!turn) return finish();

    $('turn-player').textContent = `${turn.nickname} 차례`;
    if (turn.phase === 'sudden') {
      $('turn-phase').textContent = `서든데스 ${turn.round}라운드`;
    } else if (match.mode === 'solo') {
      $('turn-phase').textContent = `혼자 도전 · ${turn.number} / ${turn.total}번째`;
    } else {
      const first = turn.isFirst ? ' · 선공 (무작위)' : '';
      $('turn-phase').textContent = `${turn.number} / ${turn.total}번째 던지기${first}`;
    }
    renderScoreboard(turn);

    const needNotice = turn.phase === 'sudden' && turn.newRound && suddenAcked < turn.round;
    $('sudden-notice').hidden = !needNotice;
    if (needNotice) {
      $('sudden-title').textContent = turn.round === 1 ? '동점! 서든데스 1라운드' : `서든데스 ${turn.round}라운드`;
    }
    if (!pending && !judge) setStatus('병을 세워 들고 "던지기 시작"을 누르세요');
    updateButtons();
  }

  function updateButtons() {
    const noticeOpen = !$('sudden-notice').hidden;
    throwBtn.hidden = noticeOpen || Boolean(pending);
    throwBtn.disabled = Boolean(judge);
    throwBtn.textContent = judge ? '감지 중…' : '던지기 시작';
    $('verdict-panel').hidden = !pending;
  }

  function renderScoreboard(turn) {
    const board = $('scoreboard');
    board.replaceChildren();
    const sudden = match.suddenThrows();
    for (const name of match.players) {
      const row = document.createElement('div');
      row.className = 'score-row' + (turn?.nickname === name ? ' current' : '');
      const nameEl = document.createElement('span');
      nameEl.className = 'score-name';
      nameEl.textContent = name;
      const dots = document.createElement('span');
      dots.className = 'score-dots';
      const mine = match.regularThrows().filter((t) => t.nickname === name);
      let marks = '';
      for (let i = 0; i < match.regularPerPlayer; i++) {
        marks += i < mine.length ? (mine[i].success ? '●' : '✕') : '○';
      }
      const sd = sudden.filter((t) => t.nickname === name);
      if (sd.length) marks += ' | ' + sd.map((t) => (t.success ? '●' : '✕')).join('');
      dots.textContent = marks;
      const score = document.createElement('span');
      score.className = 'score-num';
      score.textContent = match.scoreOf(name);
      row.append(nameEl, dots, score);
      board.append(row);
    }
  }

  // ── 던지기
  $('btn-sudden-ready').addEventListener('click', () => {
    suddenAcked = match.nextTurn()?.round ?? suddenAcked;
    $('sudden-notice').hidden = true;
    renderTurn();
  });

  throwBtn.addEventListener('click', async () => {
    if (judge || pending) return;
    if (!cameraView.running) {
      // 카메라가 꺼져 있었으면 켜기만 하고, 준비되면 다시 누르게 한다.
      if (await ensureCamera()) setStatus('카메라를 켰어요. 준비되면 "던지기 시작"을 누르세요');
      return;
    }
    if (!isDetectorReady()) {
      setStatus('AI 모델 준비 중이에요. 잠시 후 다시 눌러 주세요.', 'fallen');
      return;
    }
    judge = createJudge();
    setStatus('던지세요!', 'none');
    updateButtons();
  });

  function onFrame(frame, capturedAt) {
    if (!judge) return;
    const s = judge.update(frame, capturedAt);
    if (s.done) {
      pending = { verdict: s.verdict, bestScore: s.bestScore, reason: s.reason, hold: s.hold, summary: s.summary };
      judge = null;
      if (s.hold) {
        // 판정 보류: 병이 잘 안 잡히는 각도라 AI는 실패로 기록했지만 사람이 정한다
        $('ai-verdict').textContent = `⏸ 판정 보류 (AI: ${verdictLabel(s.verdict)})`;
        $('ai-verdict').className = '';
        $('ai-reason').textContent = `${REASON_TEXT[s.reason] ?? ''} 직접 확인해 주세요: ${verdictLabel(s.verdict)}이면 "맞음", 아니면 "아님".`;
        setStatus('판정 보류 — 직접 확인해 주세요', 'none');
      } else {
        $('ai-verdict').textContent = s.verdict === SUCCESS ? '✅ 성공' : '❌ 실패';
        $('ai-verdict').className = s.verdict === SUCCESS ? 'ok' : 'bad';
        $('ai-reason').textContent = REASON_TEXT[s.reason] ?? '';
        setStatus(`AI 판정: ${verdictLabel(s.verdict)}`, s.verdict === SUCCESS ? 'standing' : 'fallen');
      }
      updateButtons();
      return;
    }
    const left = (s.remainingMs / 1000).toFixed(1);
    if (s.phase === 'waiting-leave') {
      setStatus(`던지세요! · ${left}초`, 'none');
    } else if (s.standingMs > 0) {
      setStatus(`서 있음 ${(s.standingMs / 1000).toFixed(1)}초… · ${left}초`, 'standing');
    } else {
      setStatus(`지켜보는 중 · ${left}초`, 'fallen');
    }
  }

  // ── 사람 확정
  async function confirm(agree) {
    if (!pending) return;
    const turn = match.nextTurn();
    const ai = pending.verdict;
    const confirmed = agree ? ai : ai === SUCCESS ? FAIL : SUCCESS;
    try {
      await saveAttempt({
        timestamp: new Date().toISOString(),
        mode: match.mode,
        nickname: turn.nickname,
        aiVerdict: ai,
        confirmedVerdict: confirmed,
        bestScore: Number(pending.bestScore.toFixed(3)),
        reason: pending.reason,
      });
    } catch (err) {
      console.error('시도 로그 저장 실패', err);
    }
    if (match.mode === 'solo') soloThrows.push({ ai, confirmed, score: Number(pending.bestScore.toFixed(3)) });
    // 판정 자동 보정 (CONFIG.ADAPT_ENABLED가 꺼져 있으면 아무것도 바꾸지 않음, 보류 판정은 반영 안 함)
    Promise.resolve(onConfirm(pending.summary, confirmed))
      .catch((err) => console.warn('판정 자동 보정 실패', err));
    pending = null;
    match.record(confirmed === SUCCESS);
    renderTurn();
  }

  $('btn-agree').addEventListener('click', () => confirm(true));
  $('btn-disagree').addEventListener('click', () => confirm(false));

  // 실수로 누르는 걸 막으려고 두 번 눌러야 그만둔다.
  $('btn-quit').addEventListener('click', () => {
    const btn = $('btn-quit');
    if (!quitArmed) {
      btn.textContent = '한 번 더 누르면 그만둡니다 (저장 안 됨)';
      quitArmed = setTimeout(() => {
        quitArmed = null;
        btn.textContent = '경기 그만두기';
      }, 3000);
      return;
    }
    clearTimeout(quitArmed);
    quitArmed = null;
    btn.textContent = '경기 그만두기';
    judge = null;
    pending = null;
    match = null;
    showScreen('screen-home');
  });

  // ── 결과 · 인정
  async function finish() {
    result = match.result();
    accepts = {};
    showScreen('screen-result'); // 카메라도 꺼진다

    const summary = $('result-summary');
    summary.replaceChildren();
    const headline = document.createElement('p');
    headline.className = 'result-headline';
    headline.textContent = result.mode === 'solo'
      ? `${result.players[0]} · ${result.scores[result.players[0]]}번 성공`
      : result.draw ? '무승부' : `🏆 ${result.winner} 승리`;
    const detail = document.createElement('p');
    detail.className = 'hint';
    detail.textContent = result.label;
    summary.append(headline, detail);

    const { match: preview } = await buildMatchRecord(result);
    $('result-elo').textContent = eloText(preview);

    $('result-message').hidden = true;
    $('result-univ').hidden = true;
    $('result-done').hidden = true;
    $('result-accept-hint').hidden = false;
    renderAccepts();
  }

  function eloText(m) {
    if (m.mode !== 'duel') return '혼자 도전은 랭킹 점수에 반영되지 않습니다.';
    if (!m.rated) return '오늘 이미 이 두 사람의 경기가 랭킹에 반영되어 Elo는 바뀌지 않습니다. (승패 기록은 남습니다)';
    return 'Elo: ' + m.nicknames.map((n) => `${n} ${m.eloBefore[n]} → ${m.eloAfter[n]}`).join(', ');
  }

  function renderAccepts() {
    const list = $('result-accept');
    list.replaceChildren();
    const decided = Object.values(accepts);
    const rejected = decided.includes(false);
    for (const name of result.players) {
      const row = document.createElement('div');
      row.className = 'accept-row';
      const label = document.createElement('span');
      label.className = 'accept-name';
      label.textContent = name;
      row.append(label);
      if (name in accepts) {
        const state = document.createElement('span');
        state.className = accepts[name] ? 'accept-state ok' : 'accept-state bad';
        state.textContent = accepts[name] ? '인정 ✅' : '거부 ❌';
        row.append(state);
      } else if (!rejected) {
        const yes = document.createElement('button');
        yes.className = 'btn btn-ok btn-inline';
        yes.textContent = '결과 인정';
        yes.addEventListener('click', () => decide(name, true));
        const no = document.createElement('button');
        no.className = 'btn btn-danger btn-inline';
        no.textContent = '거부';
        no.addEventListener('click', () => decide(name, false));
        row.append(yes, no);
      }
      list.append(row);
    }
  }

  async function decide(name, ok) {
    accepts[name] = ok;
    renderAccepts();
    const msg = $('result-message');
    if (!ok) {
      msg.textContent = '거부되어 전적에 저장하지 않았습니다.';
      msg.className = 'status status-fallen';
    } else if (result.players.every((n) => accepts[n] === true)) {
      try {
        const saved = await commitMatch(result);
        msg.textContent = '전적에 저장했습니다.';
        msg.className = 'status status-standing';
        $('result-elo').textContent = eloText(saved);
        if (result.mode === 'solo') submitToUniversity([...soloThrows]);
      } catch (err) {
        msg.textContent = `저장하지 못했습니다: ${err.message}`;
        msg.className = 'status status-fallen';
      }
    } else {
      return;
    }
    msg.hidden = false;
    $('result-accept-hint').hidden = true;
    $('result-done').hidden = false;
  }

  // ── 혼자 도전 → 🎯 이번 주 대학 도전 점수
  // 온라인 프로필과 대학교가 있으면 서버로 보낸다. 서버가 던지기를 다시 센다. 실패해도 로컬 기록은 그대로.
  async function submitToUniversity(throws) {
    const box = $('result-univ');
    const line = (text, className) => Object.assign(document.createElement('p'), { textContent: text, className: className ?? '' });
    const goButton = (text, opts) => {
      const b = Object.assign(document.createElement('button'), { textContent: text, className: 'btn btn-secondary btn-small' });
      b.addEventListener('click', () => document.dispatchEvent(new CustomEvent('open-university', { detail: opts })));
      return b;
    };
    box.replaceChildren();
    box.hidden = true;
    if (throws.length !== CHALLENGE_THROWS) return;
    const profile = await online.getProfile().catch(() => null);
    if (!profile?.university) {
      box.append(line('🎓 대학교를 정하면 이 점수가 우리 대학에 들어가요.'),
        goButton('대학교 정하러 가기', { openSettings: true }));
      box.hidden = false;
      return;
    }
    box.append(line(`🎓 ${profile.university}에 점수 보내는 중…`, 'hint'));
    box.hidden = false;
    try {
      const r = await online.submitChallenge(throws);
      box.replaceChildren();
      if (r.points > 0) {
        box.append(line(`🎓 ${r.university}에 +${r.points}점 보탰어요 (이번 주 내 기여 ${r.weekPoints}점)`, 'result-univ-main'));
      } else if (r.rawPoints === 0) {
        box.append(line('🎓 이번 판은 AI와 내 확정이 둘 다 성공인 던지기가 없어서 0점이에요.'));
      }
      if (r.capped) box.append(line(`오늘 대학 점수 상한에 걸려 ${r.rawPoints}점 중 ${r.points}점만 들어갔어요.`, 'hint'));
      box.append(goButton('🎯 이번 주 대학 순위 보기', { view: 'challenge' }));
    } catch (err) {
      box.replaceChildren(line(`대학 점수는 보내지 못했어요. ${err.code === 'UNKNOWN' ? '(연결 확인)' : err.message}`, 'hint'));
    }
  }

  $('btn-rematch').addEventListener('click', () => begin(setup));

  return { begin };
}
