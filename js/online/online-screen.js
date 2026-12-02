// 온라인 대결 화면: 로비 → (빠른 매칭 | 근처 | 방 만들기/참가) → 상대 찾음 → 턴 → 결과
// 온라인 규칙: 각자 자기 폰으로 던진다. 상대가 볼 수 없으므로 AI 판정 기준이고,
// 본인은 AI '성공'을 '실패'로 낮출 수만 있다 (실패 → 성공으로 바꾸기 불가).
import * as online from './mock-service.js';
import { CameraError } from '../camera.js';
import { isDetectorReady } from '../detector.js';
import { eloUpdate } from '../ranking.js';
import { BottleMatch, createJudge, SUCCESS } from '../games/bottle.js';
import { tierOf } from '../tiers.js';

export function createOnlineScreen({ $, showScreen, showError, cameraView, openIntro }) {
  let profile = null;
  let cancelSearch = null;
  let searchTimer = null;
  let matchInfo = null;
  let match = null;       // BottleMatch (players = 닉네임, 선공 먼저)
  let judge = null;
  let pending = null;
  let oppAbort = null;
  let suddenAcked = 0;
  let quitArmed = null;
  let noticeSeen = false; // 이번 접속에서 카메라 안내를 봤는지
  let afterProfile = null; // 프로필을 만든 뒤 이어서 할 일

  const D = online.DISTANCE_LABEL;

  // ── 로비
  async function showLobby() {
    profile = await online.getProfile();
    renderProfile(!profile);
    showError('online-error', '');
    $('join-form').hidden = true;
    for (const el of document.querySelectorAll('[data-mock]')) el.hidden = !online.IS_MOCK;
  }

  function renderProfile(editing) {
    $('profile-view').hidden = editing;
    $('profile-edit').hidden = !editing;
    $('online-menu').hidden = editing;
    const form = $('online-profile-form');
    if (!form.elements.region.options.length) {
      for (const r of online.REGIONS) form.elements.region.add(new Option(r, r));
    }
    if (profile) {
      const t = tierOf(profile.elo);
      $('profile-name').textContent = profile.nickname;
      $('profile-meta').textContent = `${t.icon} ${t.name} · Elo ${profile.elo} · ${profile.region ?? ''}`;
      form.elements.nickname.value = profile.nickname;
      if (profile.region) form.elements.region.value = profile.region;
    }
  }

  $('online-profile-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const name = e.target.elements.nickname.value.trim();
    if (!name) return;
    profile = await online.saveProfile({ nickname: name, region: e.target.elements.region.value });
    renderProfile(false);
    afterProfile?.();
    afterProfile = null;
  });
  $('btn-edit-name').addEventListener('click', () => renderProfile(true));

  function quickMatch() {
    startSearch('빠른 매칭', '비슷한 실력의 상대를 찾고 있어요…', (h) => online.quickMatch(profile, h));
  }
  $('btn-quick').addEventListener('click', quickMatch);

  // 홈의 "대결 시작": 프로필이 없으면 먼저 만들고 바로 매칭
  async function startQuickFromHome() {
    showScreen('screen-online');
    await showLobby();
    if (profile) quickMatch();
    else afterProfile = quickMatch;
  }

  $('btn-room').addEventListener('click', () => {
    startSearch('방 만들기', '친구에게 이 코드를 알려주세요', (h) =>
      online.createRoom(profile, {
        ...h,
        onCode: (code) => {
          $('room-code').textContent = code;
          $('room-code').hidden = false;
        },
      }));
  });

  $('btn-join-open').addEventListener('click', () => {
    $('join-form').hidden = !$('join-form').hidden;
    if (!$('join-form').hidden) $('join-form').elements.code.focus();
  });

  $('join-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    showError('online-error', '');
    const btn = e.target.querySelector('button');
    btn.disabled = true;
    try {
      const info = await online.joinRoom(profile, e.target.elements.code.value.trim());
      showFound(info);
    } catch (err) {
      showError('online-error', err.message);
    } finally {
      btn.disabled = false;
    }
  });

  // ── 근처
  $('btn-nearby').addEventListener('click', () => {
    showScreen('screen-nearby');
    const consented = sessionStorage.getItem('bottle-flip.nearby-consent') === '1';
    $('nearby-consent').hidden = consented;
    $('nearby-body').hidden = !consented;
    if (consented) loadNearby();
  });

  $('btn-nearby-allow').addEventListener('click', () => {
    // TODO(Supabase 연결 시): navigator.geolocation으로 위치를 받아 기기에서 대략 구간으로 뭉갠 뒤 올린다.
    sessionStorage.setItem('bottle-flip.nearby-consent', '1');
    $('nearby-consent').hidden = true;
    $('nearby-body').hidden = false;
    loadNearby();
  });

  $('btn-nearby-refresh').addEventListener('click', loadNearby);

  async function loadNearby() {
    const list = $('nearby-list');
    list.replaceChildren(textEl('p', '근처 대기자를 찾는 중…', 'hint'));
    const players = await online.findNearby();
    list.replaceChildren();
    if (!players.length) list.append(textEl('p', '지금은 근처에 대기 중인 사람이 없어요.', 'hint'));
    for (const p of players) {
      const card = document.createElement('div');
      card.className = 'player-card';
      const info = document.createElement('div');
      info.append(textEl('strong', p.nickname), textEl('span', `Elo ${p.elo} · ${D[p.distance]}`, 'hint'));
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary btn-inline';
      if (p.status === 'waiting') {
        btn.textContent = '도전';
        btn.addEventListener('click', () =>
          startSearch('도전 신청', `${p.nickname}님의 수락을 기다리는 중…`, (h) =>
            online.challenge(profile, p, {
              ...h,
              onDeclined: () => {
                stopSearch();
                showScreen('screen-nearby');
                list.prepend(textEl('p', `${p.nickname}님이 지금은 대결할 수 없대요.`, 'error'));
              },
            })));
      } else {
        btn.textContent = '경기 중';
        btn.disabled = true;
      }
      card.append(info, btn);
      list.append(card);
    }
  }

  // ── 상대 찾는 중
  function startSearch(title, text, start) {
    stopSearch();
    $('matching-title').textContent = title;
    $('matching-text').textContent = text;
    $('room-code').hidden = true;
    $('matching-wait').hidden = false;
    $('matching-found').hidden = true;
    showScreen('screen-matching');
    const t0 = Date.now();
    const tick = () => { $('matching-elapsed').textContent = `${Math.floor((Date.now() - t0) / 1000)}초`; };
    tick();
    searchTimer = setInterval(tick, 1000);
    cancelSearch = start({ onMatched: showFound });
  }

  function stopSearch() {
    cancelSearch?.();
    cancelSearch = null;
    clearInterval(searchTimer);
  }

  $('btn-matching-cancel').addEventListener('click', () => {
    stopSearch();
    showScreen('screen-online');
  });

  function showFound(info) {
    stopSearch();
    matchInfo = info;
    const { me, opponent } = info;
    $('matching-title').textContent = '대결 상대';
    $('matching-wait').hidden = true;
    $('matching-found').hidden = false;
    $('vs-me').textContent = me.nickname;
    $('vs-me-elo').textContent = `Elo ${me.elo}`;
    $('vs-opp').textContent = opponent.nickname;
    $('vs-opp-elo').textContent = `Elo ${opponent.elo}`;
    $('vs-meta').textContent = [info.roomCode && `방 ${info.roomCode}`, opponent.distance && D[opponent.distance]]
      .filter(Boolean).join(' · ');
    const firstName = info.firstId === me.id ? me.nickname : opponent.nickname;
    $('vs-first').textContent = `선공: ${firstName} (무작위)`;
    showScreen('screen-matching');
  }

  $('btn-online-decline').addEventListener('click', () => {
    matchInfo = null;
    showScreen('screen-online');
  });

  $('btn-online-start').addEventListener('click', () => {
    if (noticeSeen) return beginMatch();
    openIntro({ kind: 'run', title: '카메라 준비', run: () => { noticeSeen = true; beginMatch(); } }, 'screen-matching');
  });

  // ── 경기
  async function beginMatch() {
    const { me, opponent, firstId } = matchInfo;
    const order = firstId === me.id ? [me.nickname, opponent.nickname] : [opponent.nickname, me.nickname];
    match = new BottleMatch({ mode: 'duel', nicknames: order, random: () => 0 }); // 순서는 이미 정해짐
    judge = null;
    pending = null;
    suddenAcked = 0;
    showError('oturn-error', '');
    showScreen('screen-online-turn');
    renderTurn();
    await ensureCamera();
  }

  async function ensureCamera() {
    cameraView.onFrame = onFrame;
    cameraView.onStop = () => {
      if (judge) {
        judge = null;
        setStatus('카메라가 꺼져서 이번 던지기를 취소했어요. 다시 던져 주세요.', 'fallen');
        updateButtons();
      }
    };
    if (cameraView.running) return true;
    try {
      await cameraView.start();
      return true;
    } catch (err) {
      showError('oturn-error', err instanceof CameraError ? err.message : `오류: ${err.message}`);
      return false;
    }
  }

  const myName = () => matchInfo.me.nickname;

  function setStatus(text, kind = 'none') {
    $('oturn-status').textContent = text;
    $('oturn-status').className = `status status-${kind}`;
  }

  function renderTurn() {
    if (!match) return;
    const turn = match.nextTurn();
    if (!turn) return finish();
    const mine = turn.nickname === myName();

    $('oturn-player').textContent = mine ? '내 차례' : `${turn.nickname} 차례`;
    $('oturn-phase').textContent = turn.phase === 'sudden'
      ? `서든데스 ${turn.round}라운드`
      : `${turn.number} / ${turn.total}번째 던지기${turn.isFirst ? ' · 선공' : ''}`;
    renderScoreboard(turn);

    const needNotice = mine && turn.phase === 'sudden' && suddenAcked < turn.round;
    $('osudden-notice').hidden = !needNotice;
    $('opp-overlay').hidden = mine;

    if (mine) {
      if (!pending && !judge) setStatus('병을 세워 들고 "던지기 시작"을 누르세요');
    } else {
      waitOpponent(turn);
    }
    updateButtons();
  }

  function updateButtons() {
    const turn = match?.nextTurn();
    const mine = turn && turn.nickname === myName();
    $('btn-othrow').hidden = !mine || Boolean(pending) || !$('osudden-notice').hidden;
    $('btn-othrow').disabled = Boolean(judge);
    $('btn-othrow').textContent = judge ? '감지 중…' : '던지기 시작';
    $('overdict').hidden = !pending;
  }

  function renderScoreboard(turn) {
    const board = $('oscoreboard');
    board.replaceChildren();
    for (const name of match.players) {
      const row = document.createElement('div');
      row.className = 'score-row' + (turn?.nickname === name ? ' current' : '');
      const mine = match.regularThrows().filter((t) => t.nickname === name);
      let marks = '';
      for (let i = 0; i < match.regularPerPlayer; i++) marks += i < mine.length ? (mine[i].success ? '●' : '✕') : '○';
      const sd = match.suddenThrows().filter((t) => t.nickname === name);
      if (sd.length) marks += ' | ' + sd.map((t) => (t.success ? '●' : '✕')).join('');
      row.append(
        textEl('span', name === myName() ? `${name} (나)` : name, 'score-name'),
        textEl('span', marks, 'score-dots'),
        textEl('span', String(match.scoreOf(name)), 'score-num'),
      );
      board.append(row);
    }
  }

  async function waitOpponent(turn) {
    if (oppAbort) return;
    oppAbort = new AbortController();
    const sudden = turn.phase === 'sudden' && turn.newRound ? ' (물을 조금 버리는 중)' : '';
    $('opp-text').textContent = `${turn.nickname}님이 던지는 중…${sudden}`;
    setStatus('상대 차례예요. 잠시 기다려 주세요.');
    try {
      const { success } = await online.waitOpponentThrow(matchInfo, {
        signal: oppAbort.signal,
        onProgress: (ms) => { $('opp-text').textContent = `${turn.nickname}님이 던지는 중… ${(ms / 1000).toFixed(0)}초`; },
      });
      oppAbort = null;
      match.record(success);
      setStatus(`${turn.nickname}: ${success ? '✅ 성공' : '❌ 실패'}`, success ? 'standing' : 'fallen');
      $('opp-text').textContent = `${turn.nickname}: ${success ? '성공!' : '실패'}`;
      setTimeout(renderTurn, 1500);
    } catch (err) {
      oppAbort = null;
      if (err.name !== 'AbortError') showError('oturn-error', '상대와 연결이 끊겼어요.');
    }
  }

  $('btn-osudden-ready').addEventListener('click', () => {
    suddenAcked = match.nextTurn()?.round ?? suddenAcked;
    $('osudden-notice').hidden = true;
    updateButtons();
  });

  $('btn-othrow').addEventListener('click', async () => {
    if (judge || pending) return;
    if (!cameraView.running) {
      if (await ensureCamera()) setStatus('카메라를 켰어요. 준비되면 "던지기 시작"을 누르세요');
      return;
    }
    if (!isDetectorReady()) return setStatus('AI 모델 준비 중이에요. 잠시 후 다시 눌러 주세요.', 'fallen');
    judge = createJudge();
    setStatus('던지세요!');
    updateButtons();
  });

  function onFrame(frame, capturedAt) {
    if (!judge) return;
    const s = judge.update(frame, capturedAt);
    if (s.done) {
      judge = null;
      pending = { verdict: s.verdict, bestScore: s.bestScore };
      showVerdict();
      return;
    }
    const left = (s.remainingMs / 1000).toFixed(1);
    if (s.phase === 'waiting-leave') setStatus(`던지세요! · ${left}초`);
    else if (s.standingMs > 0) setStatus(`서 있음 ${(s.standingMs / 1000).toFixed(1)}초… · ${left}초`, 'standing');
    else setStatus(`지켜보는 중 · ${left}초`, 'fallen');
  }

  function showVerdict() {
    const ok = pending.verdict === SUCCESS;
    $('oai-verdict').textContent = ok ? '✅ 성공' : '❌ 실패';
    $('oai-verdict').className = ok ? 'ok' : 'bad';
    $('overdict-hint').textContent = ok
      ? '실제로는 실패였다면 솔직하게 바꿔 주세요.'
      : '온라인 대결은 AI가 실패로 본 시도를 성공으로 바꿀 수 없어요.';
    const buttons = $('overdict-buttons');
    buttons.replaceChildren();
    buttons.className = ok ? 'btn-row' : 'screen-buttons';
    buttons.append(button('확인', 'btn btn-ok', () => submitThrow(ok)));
    if (ok) buttons.append(button('사실 실패였어요', 'btn btn-danger', () => submitThrow(false)));
    setStatus(`AI 판정: ${ok ? '성공' : '실패'}`, ok ? 'standing' : 'fallen');
    updateButtons();
  }

  async function submitThrow(success) {
    const p = pending;
    pending = null;
    updateButtons();
    await online.sendThrow(matchInfo, { success, aiVerdict: p.verdict, bestScore: p.bestScore });
    match.record(success);
    renderTurn();
  }

  // 기권: 두 번 눌러야 한다
  $('btn-oquit').addEventListener('click', async () => {
    const btn = $('btn-oquit');
    if (!quitArmed) {
      btn.textContent = '한 번 더 누르면 기권 (패배로 기록)';
      quitArmed = setTimeout(() => { quitArmed = null; btn.textContent = '기권하기'; }, 3000);
      return;
    }
    clearTimeout(quitArmed);
    quitArmed = null;
    btn.textContent = '기권하기';
    oppAbort?.abort();
    oppAbort = null;
    judge = null;
    pending = null;
    await online.forfeit(matchInfo);
    finish({ forfeited: true });
  });

  // ── 결과
  async function finish({ forfeited = false } = {}) {
    oppAbort?.abort();
    oppAbort = null;
    const { me, opponent } = matchInfo;
    let outcome;
    let label;
    const myScore = match.scoreOf(me.nickname);
    const oppScore = match.scoreOf(opponent.nickname);
    if (forfeited) {
      outcome = 'loss';
      label = `기권패 (${myScore}:${oppScore})`;
    } else {
      const r = match.result();
      outcome = r.draw ? 'draw' : r.winner === me.nickname ? 'win' : 'loss';
      label = r.label;
    }
    match = null;
    showScreen('screen-online-result');

    const score = { win: 1, draw: 0.5, loss: 0 }[outcome];
    const [eloAfter] = eloUpdate(me.elo, opponent.elo, score);
    profile = await online.reportResult(matchInfo, { myScore, eloAfter, outcome });
    matchInfo.me = profile;

    const summary = $('oresult-summary');
    summary.replaceChildren(
      textEl('p', { win: '🏆 승리!', loss: '패배', draw: '무승부' }[outcome], 'result-headline'),
      textEl('p', `${me.nickname} vs ${opponent.nickname} · ${label}`, 'hint'),
    );
    const diff = eloAfter - me.elo;
    $('oresult-elo').textContent = `Elo ${me.elo} → ${eloAfter} (${diff >= 0 ? '+' : ''}${diff})`;
    $('oresult-elo').className = `status status-${diff >= 0 ? 'standing' : 'fallen'}`;
  }

  $('btn-orematch').addEventListener('click', () => {
    const opp = matchInfo.opponent;
    startSearch('다시 대결 신청', `${opp.nickname}님의 수락을 기다리는 중…`, (h) =>
      online.challenge(profile, opp, {
        ...h,
        onDeclined: () => {
          stopSearch();
          showScreen('screen-online');
          showError('online-error', `${opp.nickname}님이 다시 대결을 거절했어요.`);
        },
      }));
  });

  // ── 공용
  function textEl(tag, text, className) {
    const el = document.createElement(tag);
    el.textContent = text;
    if (className) el.className = className;
    return el;
  }

  function button(text, className, onClick) {
    const b = document.createElement('button');
    b.textContent = text;
    b.className = className;
    b.addEventListener('click', onClick);
    return b;
  }

  // 다른 화면으로 나가면 매칭 대기와 상대 대기를 멈춘다.
  function onLeave(nextId) {
    if (nextId !== 'screen-matching') stopSearch();
    if (nextId !== 'screen-online-turn' && nextId !== 'screen-online-result' && match) {
      oppAbort?.abort();
      oppAbort = null;
      match = null;
      judge = null;
      pending = null;
    }
  }

  return { showLobby, onLeave, startQuickFromHome };
}
