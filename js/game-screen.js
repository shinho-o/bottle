// 턴 화면(던지기·판정·확정)과 결과 화면(인정·저장)
import { CameraError } from './camera.js';
import { isDetectorReady } from './detector.js';
import { saveAttempt } from './storage.js';
import { buildMatchRecord, commitMatch } from './ranking.js';
import { BottleMatch, createJudge, verdictLabel, SUCCESS, FAIL, RULES } from './games/bottle.js';
import * as online from './online/service.js';
import { CHALLENGE_THROWS } from './university.js';
import { h, icon, num, fmt, delta, marks, button, renderOutcome } from './ui.js';
import { createTurnUi, holdHint } from './turn-ui.js';

const READY = ['병을 세워 들어 주세요', '준비되면 "던지기 시작"을 눌러요'];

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

  const throwBtn = $('btn-throw');
  const turnUi = createTurnUi($, {
    screen: 'screen-turn', ring: 'turn-ring', sec: 'turn-sec', title: 'turn-title', status: 'turn-status',
    mascot: 'turn-mascot', steps: 'turn-steps', seal: 'turn-seal', chip: 'turn-player', board: 'scoreboard', phase: 'turn-phase',
  });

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
      turnUi.warn('다시 던져 주세요', '카메라가 꺼져서 이번 던지기를 취소했어요.');
      updateButtons();
    }
  }

  // ── 턴 표시
  function renderTurn() {
    const turn = match.nextTurn();
    if (!turn) return finish();

    turnUi.setChip(`${turn.nickname} 차례`);
    if (turn.phase === 'sudden') {
      turnUi.setPhase(`폰 한 대 대결 · 서든데스 ${turn.round}라운드`);
    } else if (match.mode === 'solo') {
      turnUi.setPhase(`혼자 도전 · ${turn.total}번 던지기`);
    } else {
      turnUi.setPhase(`폰 한 대 대결${turn.isFirst ? ' · 선공 (무작위)' : ''}`);
    }
    turnUi.board(match, turn);

    const needNotice = turn.phase === 'sudden' && turn.newRound && suddenAcked < turn.round;
    $('sudden-notice').hidden = !needNotice;
    if (needNotice) {
      $('sudden-title').textContent = turn.round === 1 ? '동점이에요. 서든데스 1라운드' : `서든데스 ${turn.round}라운드`;
    }
    if (!pending && !judge) turnUi.idle(...READY);
    updateButtons();
  }

  function updateButtons() {
    const noticeOpen = !$('sudden-notice').hidden;
    throwBtn.hidden = noticeOpen || Boolean(pending);
    throwBtn.disabled = Boolean(judge);
    $('verdict-panel').hidden = !pending;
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
      if (await ensureCamera()) turnUi.idle('카메라를 켰어요', '준비되면 "던지기 시작"을 눌러요');
      return;
    }
    if (!isDetectorReady()) {
      turnUi.warn('AI 모델 준비 중이에요', '잠시 후 다시 눌러 주세요.');
      return;
    }
    judge = createJudge();
    turnUi.judging(judge.snapshot());
    updateButtons();
  });

  function onFrame(frame, capturedAt) {
    if (!judge) return;
    const s = judge.update(frame, capturedAt);
    if (s.done) {
      pending = { verdict: s.verdict, bestScore: s.bestScore, reason: s.reason, hold: s.hold, summary: s.summary };
      judge = null;
      // 판정 보류: 병이 잘 안 잡히는 각도라 AI는 실패로 기록했지만 사람이 정한다
      turnUi.verdict(s, s.hold ? holdHint(s.reason, verdictLabel(s.verdict)) : undefined);
      updateButtons();
      return;
    }
    turnUi.judging(s);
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
      btn.textContent = '한 번 더 누르면 끝 (저장 안 됨)';
      quitArmed = setTimeout(() => {
        quitArmed = null;
        btn.textContent = '그만두기';
      }, 3000);
      return;
    }
    clearTimeout(quitArmed);
    quitArmed = null;
    btn.textContent = '그만두기';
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

    $('result-message').hidden = true;
    $('result-univ').hidden = true;
    $('result-done').hidden = true;
    $('result-accept-hint').hidden = false;
    $('result-elo').textContent = '';
    renderResult(null);
    renderAccepts();

    const { match: preview } = await buildMatchRecord(result);
    renderResult(preview);
  }

  // 주인공: 점수 변화. 대결이면 이긴 사람의 점수가 올라가고, 혼자 도전이면 성공 횟수.
  // m = 저장될(또는 저장된) 경기 기록. 아직 모르면 null.
  function renderResult(m) {
    const box = $('result-outcome');
    const [a, b] = result.players;
    const rated = Boolean(m?.rated);
    const sudden = result.suddenRounds ? '서든데스 ' : '';
    if (result.mode === 'solo') {
      const ok = result.scores[a];
      renderOutcome(box, {
        chip: { text: '혼자 도전', tone: 'flat', icon: 'icon-solo-target' },
        cap: `${a} 님의 성공`,
        value: ok,
        from: 0,
        unit: `/ ${RULES.SOLO_THROWS}번`,
        mascotName: ok * 2 >= RULES.SOLO_THROWS ? 'cheer' : 'default',
      });
    } else if (result.draw) {
      renderOutcome(box, {
        chip: { text: `${sudden}무승부`, tone: 'flat' },
        cap: `${a} : ${b}`,
        text: `${result.scores[a]} : ${result.scores[b]}`,
        mascotName: 'default',
      });
    } else {
      const w = result.winner;
      renderOutcome(box, {
        chip: { text: `${sudden}승리`, tone: 'ok', icon: 'icon-check' },
        cap: rated ? `${w} 님의 점수` : `${w} 님 승리`,
        ...(rated
          ? { value: m.eloAfter[w], from: m.eloBefore[w], diff: m.eloAfter[w] - m.eloBefore[w] }
          : { text: `${result.scores[a]} : ${result.scores[b]}` }),
        mascotName: 'celebrate',
      });
    }
    $('result-elo').textContent = m ? eloText(m) : '';

    // 경기 정산: 선수마다 점수 변화
    const line = (dt, ...dd) => h('div', '', h('dt', 'ellipsis', dt), h('dd', '', ...dd));
    const rows = result.players.map((name) => {
      if (result.mode === 'solo') return line('성공', num(result.scores[name]), `/ ${RULES.SOLO_THROWS}번`);
      if (!rated) return line(name, num(result.scores[name]), '번 성공');
      const diff = m.eloAfter[name] - m.eloBefore[name];
      return line(name, h('span', 'was num', fmt(m.eloBefore[name])), diff ? delta(diff) : null, num(m.eloAfter[name]));
    });
    $('result-summary').replaceChildren(
      h('header', '', h('h2', '', '경기 정산'), h('span', 'cap ellipsis', result.label)),
      h('dl', '', ...rows),
    );

    // 던지기 기록
    $('result-board').replaceChildren(...result.players.flatMap((name) => [
      h('b', 'ellipsis', name),
      marks(result.throws, name, result.mode === 'solo' ? RULES.SOLO_THROWS : RULES.DUEL_THROWS),
    ]));
  }

  function eloText(m) {
    if (m.mode !== 'duel') return '혼자 도전은 랭킹 점수에 반영되지 않아요.';
    if (!m.rated) return '오늘 이미 이 두 사람의 경기가 랭킹에 반영되어 점수는 바뀌지 않아요. (승패 기록은 남아요)';
    return '';
  }

  function renderAccepts() {
    const list = $('result-accept');
    list.replaceChildren();
    const decided = Object.values(accepts);
    const rejected = decided.includes(false);
    let primary = true; // 라임은 화면당 한 곳: 아직 안 누른 첫 사람의 "결과 인정"
    for (const name of result.players) {
      const row = h('div', 'accept-row', h('b', 'ellipsis', name));
      if (name in accepts) {
        row.append(accepts[name]
          ? h('span', 'accept-state up', icon('icon-check', 'icon-s'), '인정')
          : h('span', 'accept-state down', icon('icon-close', 'icon-s'), '거부'));
      } else if (!rejected) {
        row.append(
          button('거부', 'btn btn-quiet btn-xs', () => decide(name, false)),
          button('결과 인정', `btn btn-xs ${primary ? 'btn-lime' : 'btn-tint'}`, () => decide(name, true)),
        );
        primary = false;
      }
      list.append(row);
    }
  }

  async function decide(name, ok) {
    accepts[name] = ok;
    renderAccepts();
    const msg = $('result-message');
    if (!ok) {
      msg.textContent = '거부되어 전적에 저장하지 않았어요.';
      msg.className = 'msg result-message bad';
    } else if (result.players.every((n) => accepts[n] === true)) {
      try {
        const saved = await commitMatch(result);
        msg.textContent = '전적에 저장했어요.';
        msg.className = 'msg result-message ok';
        $('result-elo').textContent = eloText(saved);
        if (result.mode === 'solo') submitToUniversity([...soloThrows]);
      } catch (err) {
        msg.textContent = `저장하지 못했어요: ${err.message}`;
        msg.className = 'msg result-message bad';
      }
    } else {
      return;
    }
    msg.hidden = false;
    $('result-accept-hint').hidden = true;
    $('result-done').hidden = false;
  }

  // ── 혼자 도전 → 이번 주 대학 도전 점수
  // 온라인 프로필과 대학교가 있으면 서버로 보낸다. 서버가 던지기를 다시 센다. 실패해도 로컬 기록은 그대로.
  async function submitToUniversity(throws) {
    const box = $('result-univ');
    const line = (text, className) => h('p', className ?? '', text);
    const goButton = (text, opts) => button(text, 'btn btn-quiet btn-m',
      () => document.dispatchEvent(new CustomEvent('open-university', { detail: opts })), 'icon-school');
    box.replaceChildren();
    box.hidden = true;
    if (throws.length !== CHALLENGE_THROWS) return;
    const profile = await online.getProfile().catch(() => null);
    if (!profile?.university) {
      box.append(line('대학교를 정하면 이 점수가 우리 대학에 들어가요.'),
        goButton('대학교 정하러 가기', { openSettings: true }));
      box.hidden = false;
      return;
    }
    box.append(line(`${profile.university}에 점수 보내는 중…`, 'cap'));
    box.hidden = false;
    try {
      const r = await online.submitChallenge(throws);
      box.replaceChildren();
      if (r.points > 0) {
        box.append(h('p', 'main', `${r.university}에 `, h('span', 'up', `+${r.points}점`), ` 보탰어요 (이번 주 내 기여 ${r.weekPoints}점)`));
      } else if (r.rawPoints === 0) {
        box.append(line('이번 판은 AI와 내 확정이 둘 다 성공인 던지기가 없어서 0점이에요.'));
      }
      if (r.capped) box.append(line(`오늘 대학 점수 상한에 걸려 ${r.rawPoints}점 중 ${r.points}점만 들어갔어요.`, 'cap'));
      box.append(goButton('이번 주 대학 순위 보기', { view: 'challenge' }));
    } catch (err) {
      box.replaceChildren(line(`대학 점수는 보내지 못했어요. ${err.code === 'UNKNOWN' ? '(연결 확인)' : err.message}`, 'cap'));
    }
  }

  $('btn-rematch').addEventListener('click', () => begin(setup));

  return { begin };
}
