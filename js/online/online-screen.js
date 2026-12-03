// 온라인 대결 화면: 로비 → (빠른 매칭 | 우리 동네 | 방 만들기/참가) → 상대 찾음 → 턴 → 결과
// 온라인 규칙: 각자 자기 폰으로 던진다. 상대가 볼 수 없으므로 AI 판정 기준이고,
// 본인은 AI '성공'을 '실패'로 낮출 수만 있다 (실패 → 성공으로 바꾸기 불가. 서버도 검사).
// 결과와 Elo는 서버가 계산한다 (supabase/schema.sql).
import * as online from './service.js';
import { CameraError } from '../camera.js';
import { isDetectorReady } from '../detector.js';
import { BottleMatch, createJudge, SUCCESS, REASON_TEXT } from '../games/bottle.js';
import { tierOf } from '../tiers.js';
import { VideoLink } from './video-link.js';
import { CONFIG } from '../config.js';

const SHARE_KEY = 'bottle-flip.share-video';

export function createOnlineScreen({ $, showScreen, showError, cameraView, openIntro }) {
  let profile = null;
  let cancelSearch = null;
  let searchTimer = null;
  let quickGeneration = 0;
  let matchInfo = null;
  let match = null;       // BottleMatch (players = 닉네임, 선공 먼저)
  let judge = null;
  let pending = null;
  let oppAbort = null;
  let suddenAcked = 0;
  let quitArmed = null;
  let finishing = false;
  let noticeSeen = false;  // 이번 접속에서 카메라 안내를 봤는지
  let afterProfile = null; // 프로필을 만든 뒤 이어서 할 일
  let invitesOn = false;
  let pendingInvite = null;
  let link = null;           // 상대와 영상 연결
  let videoNoticeSeen = false;

  const sharePref = () => localStorage.getItem(SHARE_KEY) !== '0';
  $('share-video').checked = sharePref();
  $('share-video').addEventListener('change', (e) => localStorage.setItem(SHARE_KEY, e.target.checked ? '1' : '0'));

  // 아이들도 쓰므로 아는 사이(친선전=친구, 방 코드)에서만 영상을 주고받는다
  const videoAllowed = () => online.VIDEO_SUPPORTED && Boolean(matchInfo?.friendly || matchInfo?.roomCode);

  const D = online.DISTANCE_LABEL;

  // ── 로비
  async function showLobby() {
    showError('online-error', '');
    showError('profile-error', '');
    $('join-form').hidden = true;
    for (const el of document.querySelectorAll('[data-mock]')) el.hidden = !online.IS_MOCK;
    try {
      profile = await online.getProfile();
    } catch (err) {
      renderProfile(true);
      showError('profile-error', err.message);
      return;
    }
    renderProfile(!profile);
    if (profile) startBackground();
  }

  // 프로필이 있으면: 동네 대기 목록에 보이기 + 받은 신청 듣기
  function startBackground() {
    online.joinLobby(profile, $('nearby-visible').checked).catch((e) => console.warn(e));
    if (!invitesOn) {
      invitesOn = true;
      online.listenInvites(onInvite).catch((e) => { invitesOn = false; console.warn(e); });
    }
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
    showError('profile-error', '');
    const name = e.target.elements.nickname.value.trim();
    if (!name) return;
    const btn = e.target.querySelector('button[type=submit], button:not([type])');
    btn.disabled = true;
    try {
      profile = await online.saveProfile({ nickname: name, region: e.target.elements.region.value });
    } catch (err) {
      showError('profile-error', err.message);
      return;
    } finally {
      btn.disabled = false;
    }
    renderProfile(false);
    startBackground();
    afterProfile?.();
    afterProfile = null;
  });
  $('btn-edit-name').addEventListener('click', () => renderProfile(true));

  const matchingSpinner = $('matching-wait').querySelector('.spinner');
  // 병합 시 style.css로 옮긴다.
  const searchStyles = document.createElement('style');
  searchStyles.textContent = `
    .quick-range { width: min(100%, 13.75rem); height: .5rem; overflow: hidden;
      border-radius: 1rem; background: var(--panel); }
    .quick-range > div { height: 100%; background: var(--primary); }
    .quick-options { width: min(100%, 20rem); }
    .quick-options .btn { min-height: 3rem; font-size: 1rem; }
  `;
  document.head.append(searchStyles);
  const rangeProgress = document.createElement('div');
  rangeProgress.className = 'quick-range';
  rangeProgress.setAttribute('role', 'progressbar');
  rangeProgress.setAttribute('aria-label', '실력 범위 확대 진행');
  const rangeFill = document.createElement('div');
  rangeProgress.append(rangeFill);
  $('matching-elapsed').before(rangeProgress);

  const searchOptions = document.createElement('div');
  searchOptions.className = 'quick-options';
  const optionsHeading = textEl('p', '기다리는 동안', 'hint');
  const roomOption = button('친구에게 방 코드 보내기', 'btn btn-secondary', () => $('btn-room').click());
  const soloOption = button('혼자 도전하러 가기', 'btn btn-secondary', () => {
    document.querySelector('[data-mode="solo"]').click();
  });
  const retryOption = button('다시 찾기', 'btn btn-secondary', quickMatch);
  searchOptions.append(optionsHeading, retryOption, roomOption, soloOption);
  $('btn-matching-cancel').before(searchOptions);

  function quickMatch() {
    const elo = profile.elo;
    startSearch('빠른 매칭', '', searchQuick, (elapsed) => {
      const unlimited = elapsed >= CONFIG.QUICK_MATCH_UNLIMITED_MS;
      const gap = CONFIG.QUICK_MATCH_INITIAL_GAP +
        CONFIG.QUICK_MATCH_GAP_STEP * Math.floor(elapsed / CONFIG.QUICK_MATCH_WIDEN_MS);
      const range = unlimited ? '누구와든 찾는 중' : `±${gap}점 안에서 찾는 중`;
      const text = `내 점수 ${elo} · ${range}`;
      const message = $('matching-text');
      if (message.textContent !== text) message.textContent = text;
      rangeProgress.hidden = false;
      const percent = Math.min(100, Math.floor(elapsed / CONFIG.QUICK_MATCH_UNLIMITED_MS * 100));
      rangeProgress.setAttribute('aria-valuenow', String(percent));
      rangeFill.style.width = `${percent}%`;
      searchOptions.hidden = elapsed < CONFIG.QUICK_MATCH_ALTERNATIVES_MS;
    });
  }

  function showQuickTimeout() {
    stopSearch();
    $('matching-title').textContent = '빠른 매칭 종료';
    $('matching-text').textContent = '지금은 접속한 사람이 적어요';
    matchingSpinner.hidden = true;
    $('matching-elapsed').hidden = true;
    rangeProgress.hidden = true;
    searchOptions.hidden = false;
    optionsHeading.hidden = true;
    soloOption.hidden = true;
    retryOption.hidden = false;
    roomOption.textContent = '방 만들기';
    $('btn-matching-cancel').textContent = '로비로';
  }

  function searchQuick({ onMatched, onError }) {
    const me = profile;
    const generation = ++quickGeneration;
    let stopped = false;
    let waiting = null;
    let starting = null; // 시작된(playing) 경기를 선수 정보 읽는 중일 때의 취소 함수 (경기 ID로 취소)
    let wasWaiting = false;
    let retryErrors = 0;
    let retryTimer;
    // waitFor는 onRow가 예외를 던지면 onError만 호출하고 추가 구독을 열지 않는다.
    const skipRow = new Error();
    const stop = (cancelWaiting = true) => {
      if (stopped) return;
      stopped = true;
      clearTimeout(retryTimer);
      clearTimeout(timeout);
      if (cancelWaiting) {
        waiting?.cancel();
        starting?.();
      }
    };
    const timeout = setTimeout(showQuickTimeout, CONFIG.QUICK_MATCH_TIMEOUT_MS);
    const retry = () => { retryTimer = setTimeout(attempt, CONFIG.QUICK_MATCH_RETRY_MS); };

    function attempt() {
      const cancel = online.quickMatch(me, {
        onRow(row) {
          if (generation !== quickGeneration) throw skipRow;
          if (stopped) {
            // onRow에서는 waitFor가 playing 응답의 취소 대상 ID도 아직 갖고 있다.
            cancel();
            throw skipRow;
          }
          if (row.status === 'playing') {
            // 바로 상대가 정해짐: 선수 정보를 읽는 동안 취소하면 이 취소 함수가 경기 ID로 취소한다
            starting = cancel;
            return;
          }
          if (row.status !== 'waiting') return;
          wasWaiting = true;
          retryErrors = 0;
          retry();
          if (waiting?.id === row.id) throw skipRow;
          waiting = { id: row.id, cancel };
        },
        onMatched(info) {
          // 취소한 뒤에는 서비스가 onMatched를 부르지 않는다 (경기 ID로 취소됨). 아래 확인은 세대 바뀜 대비.
          if (stopped || generation !== quickGeneration) return;
          stop(false);
          onMatched(info, true);
        },
        onError(err) {
          if (stopped || generation !== quickGeneration || err === skipRow) return;
          if (wasWaiting && ++retryErrors < CONFIG.QUICK_MATCH_MAX_RETRY_ERRORS) retry();
          else onError(err);
        },
      });
      // 모의 서비스는 대기 행 없이 자체 타이머로 상대를 정한다.
      if (online.IS_MOCK) waiting = { cancel };
    }
    attempt();
    return stop;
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

  // ── 우리 동네 (프로필에서 고른 동네의 접속자. 위치 정보는 쓰지 않는다)
  $('btn-nearby').addEventListener('click', () => {
    showScreen('screen-nearby');
    loadNearby();
  });
  $('btn-nearby-refresh').addEventListener('click', loadNearby);
  $('nearby-visible').addEventListener('change', (e) => {
    if (profile) online.joinLobby(profile, e.target.checked).catch((err) => console.warn(err));
  });

  async function loadNearby() {
    const list = $('nearby-list');
    $('nearby-region').textContent = profile?.region ? `📍 ${profile.region}` : '';
    list.replaceChildren(textEl('p', '우리 동네 접속자를 찾는 중…', 'hint'));
    let players;
    try {
      players = await online.findNearby();
    } catch (err) {
      list.replaceChildren(textEl('p', err.message, 'error'));
      return;
    }
    list.replaceChildren();
    if (!players.length) {
      list.append(textEl('p', '지금 우리 동네에 접속한 사람이 없어요. 방 코드로 친구를 불러 보세요!', 'hint'));
    }
    for (const p of players) {
      const card = document.createElement('div');
      card.className = 'player-card';
      const info = document.createElement('div');
      const t = tierOf(p.elo);
      info.append(textEl('strong', p.nickname), textEl('span', `${t.icon} ${t.name} ${p.elo} · ${D[p.distance] ?? p.region}`, 'hint'));
      const btn = document.createElement('button');
      btn.className = 'btn btn-primary btn-inline';
      if (p.status === 'waiting') {
        btn.textContent = '도전';
        btn.addEventListener('click', () => sendChallenge(p, 'screen-nearby'));
      } else {
        btn.textContent = '경기 중';
        btn.disabled = true;
      }
      card.append(info, btn);
      list.append(card);
    }
  }

  function sendChallenge(p, backTo, friendly = false) {
    startSearch(friendly ? '🤝 친선전 신청' : '대결 신청', `${p.nickname}님의 수락을 기다리는 중…`, (h) =>
      online.challenge(profile, p, {
        ...h,
        friendly,
        onDeclined: () => {
          stopSearch();
          showScreen(backTo);
          const msg = `${p.nickname}님이 지금은 대결할 수 없대요.`;
          if (backTo === 'screen-nearby') $('nearby-list').prepend(textEl('p', msg, 'error'));
          else if (backTo === 'screen-friends') $('friend-msg').textContent = msg;
          else showError('online-error', msg);
        },
      }));
  }

  // ── 받은 대결 신청
  function onInvite(invite) {
    // 경기 중이면 받지 않는다
    if (match || pendingInvite) {
      online.respondInvite(profile, invite.matchId, false).catch(() => {});
      return;
    }
    pendingInvite = invite;
    const t = tierOf(invite.from.elo);
    const what = invite.friendly ? '🤝 친선전을' : '대결을';
    $('invite-text').textContent = `${invite.from.nickname}님 (${t.icon} ${t.name} ${invite.from.elo})이 ${what} 신청했어요!`;
    $('invite-toast').hidden = false;
  }

  async function answerInvite(accept) {
    const invite = pendingInvite;
    pendingInvite = null;
    $('invite-toast').hidden = true;
    if (!invite) return;
    try {
      const info = await online.respondInvite(profile, invite.matchId, accept);
      if (info) showFound(info);
    } catch (err) {
      if (accept) {
        showScreen('screen-online');
        showError('online-error', err.message);
      }
    }
  }
  $('btn-invite-accept').addEventListener('click', () => answerInvite(true));
  $('btn-invite-decline').addEventListener('click', () => answerInvite(false));

  // ── 상대 찾는 중
  function startSearch(title, text, start, onTick) {
    stopSearch();
    matchingSpinner.hidden = false;
    rangeProgress.hidden = true;
    searchOptions.hidden = true;
    optionsHeading.hidden = false;
    soloOption.hidden = false;
    retryOption.hidden = true;
    roomOption.textContent = '친구에게 방 코드 보내기';
    $('matching-elapsed').hidden = false;
    $('btn-matching-cancel').textContent = '취소';
    showError('online-error', '');
    $('matching-title').textContent = title;
    $('matching-text').textContent = text;
    $('room-code').hidden = true;
    $('matching-wait').hidden = false;
    $('matching-found').hidden = true;
    showScreen('screen-matching');
    const t0 = Date.now();
    const tick = () => {
      const elapsed = Date.now() - t0;
      $('matching-elapsed').textContent = `${Math.floor(elapsed / CONFIG.MATCHING_CLOCK_MS)}초`;
      onTick?.(elapsed);
    };
    tick();
    searchTimer = setInterval(tick, CONFIG.MATCHING_CLOCK_MS);
    cancelSearch = start({
      onMatched: showFound,
      onError: (err) => {
        stopSearch();
        showScreen('screen-online');
        showError('online-error', err.message);
      },
    });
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

  function showFound(info, quick = false) {
    stopSearch(); // 매칭 완료 행은 서버 취소 대상에서 제외된다.
    matchInfo = info;
    const { me, opponent } = info;
    $('matching-title').textContent = '대결 상대';
    $('matching-wait').hidden = true;
    $('matching-found').hidden = false;
    $('vs-me').textContent = me.nickname;
    $('vs-me-elo').textContent = `${tierOf(me.elo).icon} ${me.elo}`;
    $('vs-opp').textContent = opponent.nickname;
    $('vs-opp-elo').textContent = `${tierOf(opponent.elo).icon} ${opponent.elo}`;
    $('vs-meta').textContent = [quick && `점수 차 ${Math.abs(me.elo - opponent.elo)}점`,
      info.friendly && '🤝 친선전 · 랭킹 미반영', info.roomCode && `방 ${info.roomCode}`, opponent.region, opponent.distance && D[opponent.distance]]
      .filter(Boolean).join(' · ');
    const firstName = info.firstId === me.id ? me.nickname : opponent.nickname;
    $('vs-first').textContent = `선공: ${firstName} (무작위)`;
    showScreen('screen-matching');
  }

  // 상대를 찾은 뒤 나가면 기권으로 처리된다 (서버에서는 이미 경기가 시작됐으므로)
  $('btn-online-decline').addEventListener('click', async () => {
    const info = matchInfo;
    matchInfo = null;
    showScreen('screen-online');
    if (info) online.forfeit(info).catch(() => {});
  });

  $('btn-online-start').addEventListener('click', () => {
    const video = videoAllowed() && sharePref();
    if (video ? videoNoticeSeen : noticeSeen) return beginMatch();
    openIntro({
      kind: 'run', title: '카메라 준비', video,
      run: () => { if (video) videoNoticeSeen = true; else noticeSeen = true; beginMatch(); },
    }, 'screen-matching');
  });

  // ── 상대 영상
  function startVideo() {
    stopVideo();
    if (!videoAllowed()) return;
    const info = matchInfo;
    link = new VideoLink({
      myId: info.me.id,
      peerId: info.opponent.id,
      send: (msg) => online.rtcSend(info, msg),
      onRemote: showRemote,
      onState: (s) => { if (s === 'failed') showRemote(null); },
    });
    online.onRtc(info, (msg) => link?.handle(msg));
    link.start($('video').srcObject, sharePref());
  }

  function stopVideo() {
    link?.close();
    link = null;
    showRemote(null);
  }

  function showRemote(stream) {
    const v = $('opp-video');
    v.srcObject = stream;
    v.hidden = !stream;
    $('opp-overlay').classList.toggle('with-video', Boolean(stream));
    if (stream) v.play().catch(() => {});
  }

  // ── 경기
  async function beginMatch() {
    const { me, opponent, firstId } = matchInfo;
    const order = firstId === me.id ? [me.nickname, opponent.nickname] : [opponent.nickname, me.nickname];
    match = new BottleMatch({ mode: 'duel', nicknames: order, random: () => 0 }); // 순서는 서버가 정함
    judge = null;
    pending = null;
    suddenAcked = 0;
    finishing = false;
    online.setLobbyStatus('playing').catch(() => {});
    showError('oturn-error', '');
    showScreen('screen-online-turn');
    renderTurn();
    await ensureCamera();
    startVideo();
  }

  async function ensureCamera() {
    cameraView.onFrame = onFrame;
    cameraView.onStop = () => {
      if (judge) {
        judge = null;
        setStatus('카메라가 꺼져서 이번 던지기를 취소했어요. 다시 던져 주세요.', 'fallen');
        online.notifyState(matchInfo, 'ready').catch(() => {});
        updateButtons();
      }
    };
    if (cameraView.running) return true;
    try {
      await cameraView.start();
      link?.replaceStream($('video').srcObject); // 카메라가 다시 켜졌으면 보내는 영상도 교체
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
    $('opp-video').classList.toggle('big', !mine); // 상대 차례엔 상대 영상을 크게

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
    $('opp-text').textContent = `${turn.nickname}님 차례예요…${sudden}`;
    setStatus('상대 차례예요. 잠시 기다려 주세요.');
    try {
      // 경기가 시작 직후 취소(aborted)되면 서비스가 MATCH_ABORTED로 알려 준다 (아래 catch)
      const { success } = await online.waitOpponentThrow(matchInfo, {
        signal: oppAbort.signal,
        onProgress: (text) => { $('opp-text').textContent = text; },
      });
      oppAbort = null;
      if (!match) return;
      match.record(success);
      setStatus(`${turn.nickname}: ${success ? '✅ 성공' : '❌ 실패'}`, success ? 'standing' : 'fallen');
      $('opp-text').textContent = `${turn.nickname}: ${success ? '성공!' : '실패'}`;
      setTimeout(renderTurn, 1500);
    } catch (err) {
      oppAbort = null;
      if (err.name === 'AbortError') return;
      if (err.code === 'MATCH_FINISHED') return finish(); // 상대 기권 등으로 서버에서 끝남
      if (err.code === 'MATCH_ABORTED') return finish({ aborted: true }); // 던지기 전에 상대가 취소: 무효
      showError('oturn-error', '상대와 연결이 끊겼어요.');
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
    online.notifyState(matchInfo, 'throwing').catch(() => {});
    setStatus('던지세요!');
    updateButtons();
  });

  function onFrame(frame, capturedAt) {
    if (!judge) return;
    const s = judge.update(frame, capturedAt);
    if (s.done) {
      judge = null;
      pending = { verdict: s.verdict, bestScore: s.bestScore, reason: s.reason };
      online.notifyState(matchInfo, 'judging').catch(() => {});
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
    $('oai-reason').textContent = REASON_TEXT[pending.reason] ?? '';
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
    for (const b of $('overdict-buttons').querySelectorAll('button')) b.disabled = true;
    try {
      await online.sendThrow(matchInfo, { success, aiVerdict: p.verdict, bestScore: p.bestScore });
    } catch (err) {
      if (err.code === 'NOT_PLAYING' || err.code === 'MATCH_OVER') return finish();
      showError('oturn-error', `기록을 보내지 못했어요: ${err.message} 다시 눌러 주세요.`);
      for (const b of $('overdict-buttons').querySelectorAll('button')) b.disabled = false;
      return;
    }
    showError('oturn-error', '');
    pending = null;
    online.notifyState(matchInfo, 'ready').catch(() => {});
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
    try {
      const res = await online.forfeit(matchInfo);
      finish({ result: res });
    } catch (err) {
      showError('oturn-error', err.message);
    }
  });

  // ── 결과 (서버가 계산한 결과를 보여준다)
  async function finish({ result = null, aborted = false } = {}) {
    if (finishing) return;
    finishing = true;
    oppAbort?.abort();
    oppAbort = null;
    const { me, opponent } = matchInfo;
    const myScore = match ? match.scoreOf(me.nickname) : 0;
    const oppScore = match ? match.scoreOf(opponent.nickname) : 0;
    const local = match?.isOver() ? match.result() : null;
    stopVideo();
    match = null;
    judge = null;
    pending = null;
    showScreen('screen-online-result');
    online.setLobbyStatus('waiting').catch(() => {});

    $('oresult-summary').replaceChildren(textEl('p', '결과 확인 중…', 'hint'));
    $('oresult-elo').textContent = '';
    if (aborted) {
      $('oresult-summary').replaceChildren(textEl('p', '상대가 경기 시작 전에 나가서 이번 경기는 무효예요. (기록·점수 변화 없음)', 'hint'));
      return;
    }
    let res = result;
    try {
      if (!res) {
        const outcome = local ? (local.draw ? 'draw' : local.winner === me.nickname ? 'win' : 'loss') : undefined;
        res = await online.reportResult(matchInfo, { outcome });
      }
    } catch (err) {
      if (err.code === 'NOT_PLAYING') {
        $('oresult-summary').replaceChildren(textEl('p', '경기가 취소됐어요.', 'hint'));
      } else {
        $('oresult-summary').replaceChildren(textEl('p', `결과를 불러오지 못했어요: ${err.message}`, 'error'));
      }
      return;
    }
    profile = res.profile ?? profile;
    matchInfo.me = profile;

    let label;
    if (res.forfeitBy === me.id) label = `기권패 (${myScore}:${oppScore})`;
    else if (res.forfeitBy) label = `상대 기권 (${myScore}:${oppScore})`;
    else label = local?.label ?? `${myScore}:${oppScore}`;

    $('oresult-summary').replaceChildren(
      textEl('p', { win: '🏆 승리!', loss: '패배', draw: '무승부' }[res.outcome], 'result-headline'),
      textEl('p', `${me.nickname} vs ${opponent.nickname} · ${label}`, 'hint'),
    );
    const diff = res.eloAfter - res.eloBefore;
    const t = tierOf(res.eloAfter);
    $('oresult-elo').textContent = res.friendly
      ? '🤝 친선전이라 랭킹 점수와 승패에는 반영되지 않아요. (친구 상대 전적에는 남아요)'
      : res.rated
        ? `${t.icon} ${t.name} · Elo ${res.eloBefore} → ${res.eloAfter} (${diff >= 0 ? '+' : ''}${diff})`
        : '오늘 이미 이 상대와 랭킹 경기를 해서 Elo는 그대로예요. (승패는 기록)';
    $('oresult-elo').className = `status status-${diff >= 0 ? 'standing' : 'fallen'}`;
  }

  $('btn-orematch').addEventListener('click', () => sendChallenge(matchInfo.opponent, 'screen-online', matchInfo.friendly));

  // 친구 화면에서 친선전 신청
  async function challengeFriend(friend) {
    if (!profile) profile = await online.getProfile();
    if (!profile) return showScreen('screen-online');
    sendChallenge(friend, 'screen-friends', true);
  }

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
      // 경기 도중 홈 등으로 나가면 기권 처리
      const info = matchInfo;
      oppAbort?.abort();
      oppAbort = null;
      match = null;
      judge = null;
      pending = null;
      stopVideo();
      online.forfeit(info).catch(() => {});
      online.setLobbyStatus('waiting').catch(() => {});
    }
  }

  let searchLeftOnPageHide = false;
  window.addEventListener('pagehide', () => {
    searchLeftOnPageHide = Boolean(cancelSearch);
    stopSearch();
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && searchLeftOnPageHide) showScreen('screen-online');
    searchLeftOnPageHide = false;
  });

  // 앱을 열 때 프로필이 있으면 신청 받기를 켠다
  online.getProfile().then((p) => { if (p) { profile = p; startBackground(); } }).catch(() => {});

  return { showLobby, onLeave, startQuickFromHome, challengeFriend };
}
