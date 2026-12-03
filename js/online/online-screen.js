// 온라인 대결 화면: 로비 → (빠른 매칭 | 우리 동네 | 방 만들기/참가) → 상대 찾음 → 턴 → 결과
// 온라인 규칙: 각자 자기 폰으로 던진다. 상대가 볼 수 없으므로 AI 판정 기준이고,
// 본인은 AI '성공'을 '실패'로 낮출 수만 있다 (실패 → 성공으로 바꾸기 불가. 서버도 검사).
// 결과와 Elo는 서버가 계산한다 (supabase/schema.sql).
import * as online from './service.js';
import { CameraError } from '../camera.js';
import { isDetectorReady } from '../detector.js';
import { BottleMatch, createJudge, SUCCESS } from '../games/bottle.js';
import { tierOf, tierBadge } from '../tiers.js';
import { VideoLink } from './video-link.js';
import { CONFIG } from '../config.js';
import { h, icon, num, fmt, avatar, initial, button, renderOutcome, tierGoal } from '../ui.js';
import { createTurnUi } from '../turn-ui.js';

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
      $('profile-avatar').textContent = initial(profile.nickname);
      $('profile-name').textContent = profile.nickname;
      $('profile-meta').replaceChildren(tierBadge(profile.elo, { score: true }),
        profile.region ? h('span', '', `· ${profile.region}`) : '');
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

  // ── 빠른 매칭 대기 화면: 찾는 범위(±점수), 범위 확대 진행(칸마다 QUICK_MATCH_WIDEN_MS), 기다리는 동안 할 일
  const matchingSpinner = $('matching-wait').querySelector('.spinner');
  const rangeBox = $('matching-range');
  const rangeProgress = $('matching-progress');
  const searchOptions = $('matching-options');
  const optionsHeading = $('matching-options-title');
  const roomOption = $('btn-match-room');
  const soloOption = $('btn-match-solo');
  const retryOption = $('btn-match-retry');
  const stepCount = Math.round(CONFIG.QUICK_MATCH_UNLIMITED_MS / CONFIG.QUICK_MATCH_WIDEN_MS);
  const stepFills = Array.from({ length: stepCount }, () => h('i'));
  $('matching-steps').replaceChildren(...stepFills.map((fill) => h('li', '', fill)));
  $('matching-widen').textContent = `${CONFIG.QUICK_MATCH_WIDEN_MS / 1000}초마다 ${CONFIG.QUICK_MATCH_GAP_STEP}점씩 넓어져요`;
  $('matching-unlimited').textContent = `${CONFIG.QUICK_MATCH_UNLIMITED_MS / 60000}분 뒤엔 누구와든`;
  roomOption.addEventListener('click', () => $('btn-room').click());
  soloOption.addEventListener('click', () => document.querySelector('[data-mode="solo"]').click());
  retryOption.addEventListener('click', () => quickMatch());

  function quickMatch() {
    const elo = profile.elo;
    startSearch('빠른 매칭', '', searchQuick, (elapsed) => {
      const unlimited = elapsed >= CONFIG.QUICK_MATCH_UNLIMITED_MS;
      const gap = CONFIG.QUICK_MATCH_INITIAL_GAP +
        CONFIG.QUICK_MATCH_GAP_STEP * Math.floor(elapsed / CONFIG.QUICK_MATCH_WIDEN_MS);
      const gapText = unlimited ? '' : `±${gap}`;
      if ($('matching-gap').textContent !== gapText) $('matching-gap').textContent = gapText;
      $('matching-gap-text').textContent = unlimited ? '누구와든 찾는 중' : '점 안에서 찾는 중';
      const text = unlimited ? `내 점수 ${fmt(elo)}` : `내 점수 ${fmt(elo)} · ${fmt(Math.max(0, elo - gap))} ~ ${fmt(elo + gap)}점`;
      const message = $('matching-text');
      if (message.textContent !== text) message.textContent = text;
      rangeBox.hidden = false;
      rangeProgress.hidden = false;
      const progress = Math.min(1, elapsed / CONFIG.QUICK_MATCH_UNLIMITED_MS);
      rangeProgress.setAttribute('aria-valuenow', String(Math.floor(progress * 100)));
      stepFills.forEach((fill, i) => {
        fill.style.setProperty('--v', Math.max(0, Math.min(1, progress * stepCount - i)).toFixed(2));
      });
      searchOptions.hidden = elapsed < CONFIG.QUICK_MATCH_ALTERNATIVES_MS;
    });
  }

  function showQuickTimeout() {
    stopSearch();
    $('matching-title').textContent = '빠른 매칭 종료';
    $('matching-text').textContent = '지금은 접속한 사람이 적어요';
    matchingSpinner.hidden = true;
    $('matching-elapsed').hidden = true;
    rangeBox.hidden = true;
    rangeProgress.hidden = true;
    searchOptions.hidden = false;
    optionsHeading.textContent = '다른 방법';
    soloOption.hidden = true;
    retryOption.hidden = false;
    $('btn-match-room-text').textContent = '방 만들기';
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
    startSearch('방 만들기', '친구에게 이 코드를 알려주세요', (handlers) =>
      online.createRoom(profile, {
        ...handlers,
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
    $('nearby-region').replaceChildren(...(profile?.region ? [icon('icon-nearby', 'icon-s'), profile.region] : []));
    list.replaceChildren(h('li', 'msg', '우리 동네 접속자를 찾는 중…'));
    let players;
    try {
      players = await online.findNearby();
    } catch (err) {
      list.replaceChildren(h('li', 'error', err.message));
      return;
    }
    list.replaceChildren();
    if (!players.length) {
      list.append(h('li', 'msg', '지금 우리 동네에 접속한 사람이 없어요. 방 코드로 친구를 불러 보세요.'));
    }
    for (const p of players) {
      const waiting = p.status === 'waiting';
      const btn = button(waiting ? '도전' : '경기 중', `btn btn-xs ${waiting ? 'btn-tint' : 'btn-quiet'}`,
        waiting ? () => sendChallenge(p, 'screen-nearby') : null);
      btn.disabled = !waiting;
      list.append(h('li', 'row person',
        avatar(p.nickname),
        h('span', 'name', h('b', '', h('span', 'ellipsis', p.nickname)),
          h('span', 'cap', tierBadge(p.elo, { score: true }), h('span', '', D[p.distance] ?? p.region))),
        h('span', 'acts', btn)));
    }
  }

  function sendChallenge(p, backTo, friendly = false) {
    startSearch(friendly ? '친선전 신청' : '대결 신청', `${p.nickname}님의 수락을 기다리는 중…`, (handlers) =>
      online.challenge(profile, p, {
        ...handlers,
        friendly,
        onDeclined: () => {
          stopSearch();
          showScreen(backTo);
          const msg = `${p.nickname}님이 지금은 대결할 수 없대요.`;
          if (backTo === 'screen-nearby') $('nearby-list').prepend(h('li', 'error', msg));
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
    const what = invite.friendly ? '친선전을' : '대결을';
    $('invite-text').textContent = `${invite.from.nickname}님(${t.name} ${fmt(invite.from.elo)})이 ${what} 신청했어요.`;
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
    rangeBox.hidden = true;
    rangeProgress.hidden = true;
    searchOptions.hidden = true;
    optionsHeading.textContent = '기다리는 동안';
    soloOption.hidden = false;
    retryOption.hidden = true;
    $('btn-match-room-text').textContent = '친구에게 방 코드 보내기';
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
      const seconds = Math.floor(elapsed / CONFIG.MATCHING_CLOCK_MS);
      $('matching-elapsed').textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
      $('matching-elapsed').setAttribute('aria-label', `지난 시간 ${seconds}초`);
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
    $('matching-elapsed').hidden = true;
    $('vs-me-avatar').textContent = initial(me.nickname);
    $('vs-me').textContent = me.nickname;
    $('vs-me-elo').replaceChildren(tierBadge(me.elo, { score: true }));
    $('vs-opp-avatar').textContent = initial(opponent.nickname);
    $('vs-opp').textContent = opponent.nickname;
    $('vs-opp-elo').replaceChildren(tierBadge(opponent.elo, { score: true }));
    $('vs-meta').textContent = [quick && `점수 차 ${Math.abs(me.elo - opponent.elo)}점`,
      info.friendly && '친선전 · 랭킹 미반영', info.roomCode && `방 ${info.roomCode}`, opponent.region, opponent.distance && D[opponent.distance]]
      .filter(Boolean).join(' · ');
    const firstName = info.firstId === me.id ? me.nickname : opponent.nickname;
    $('vs-first').textContent = `선공은 ${firstName} 님이에요 (무작위)`;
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
        turnUi.warn('다시 던져 주세요', '카메라가 꺼져서 이번 던지기를 취소했어요.');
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

  const turnUi = createTurnUi($, {
    screen: 'screen-online-turn', ring: 'oturn-ring', sec: 'oturn-sec', title: 'oturn-title', status: 'oturn-status',
    mascot: 'oturn-mascot', steps: 'oturn-steps', seal: 'oturn-seal', chip: 'oturn-player', board: 'oscoreboard', phase: 'oturn-phase',
  });
  const READY = ['병을 세워 들어 주세요', '준비되면 "던지기 시작"을 눌러요'];

  // 경기 종류 한 줄 (턴 화면 맨 위)
  function matchKind() {
    const { me, opponent } = matchInfo;
    if (matchInfo.friendly) return '친선전 · 랭킹 미반영';
    if (matchInfo.roomCode) return `방 ${matchInfo.roomCode}`;
    return `온라인 대결 · 점수 차 ${Math.abs(me.elo - opponent.elo)}점`;
  }

  function renderTurn() {
    if (!match) return;
    const turn = match.nextTurn();
    if (!turn) return finish();
    const mine = turn.nickname === myName();

    turnUi.setChip(mine ? '내 차례' : `${turn.nickname} 차례`);
    turnUi.setPhase(turn.isFirst ? `${matchKind()} · 선공` : matchKind());
    renderScoreboard(turn);

    const needNotice = mine && turn.phase === 'sudden' && suddenAcked < turn.round;
    $('osudden-notice').hidden = !needNotice;
    $('opp-overlay').hidden = mine;
    $('opp-video').classList.toggle('big', !mine); // 상대 차례엔 상대 영상을 크게

    if (mine) {
      if (!pending && !judge) turnUi.idle(...READY);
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
    turnUi.board(match, turn, { labelOf: (name) => (name === myName() ? `${name} (나)` : name) });
  }

  async function waitOpponent(turn) {
    if (oppAbort) return;
    oppAbort = new AbortController();
    const sudden = turn.phase === 'sudden' && turn.newRound ? ' (물을 조금 버리는 중)' : '';
    $('opp-text').textContent = `${turn.nickname}님 차례예요…${sudden}`;
    turnUi.waiting('상대 차례예요', '잠시 기다려 주세요.');
    try {
      // 경기가 시작 직후 취소(aborted)되면 서비스가 MATCH_ABORTED로 알려 준다 (아래 catch)
      const { success } = await online.waitOpponentThrow(matchInfo, {
        signal: oppAbort.signal,
        onProgress: (text) => { $('opp-text').textContent = text; },
      });
      oppAbort = null;
      if (!match) return;
      match.record(success);
      turnUi.result(`${turn.nickname} 님 ${success ? '성공' : '실패'}`, success);
      renderScoreboard(turn);
      $('opp-text').textContent = `${turn.nickname} 님 ${success ? '성공' : '실패'}`;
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
      if (await ensureCamera()) turnUi.idle('카메라를 켰어요', '준비되면 "던지기 시작"을 눌러요');
      return;
    }
    if (!isDetectorReady()) return turnUi.warn('AI 모델 준비 중이에요', '잠시 후 다시 눌러 주세요.');
    judge = createJudge();
    online.notifyState(matchInfo, 'throwing').catch(() => {});
    turnUi.judging(judge.snapshot());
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
    turnUi.judging(s);
  }

  function showVerdict() {
    const ok = pending.verdict === SUCCESS;
    turnUi.verdict({ verdict: pending.verdict, reason: pending.reason });
    $('overdict-hint').textContent = ok
      ? '실제로는 실패였다면 솔직하게 바꿔 주세요.'
      : '온라인 대결은 AI가 실패로 본 시도를 성공으로 바꿀 수 없어요.';
    const buttons = $('overdict-buttons');
    buttons.replaceChildren();
    if (ok) buttons.append(button('실패였어요', 'btn btn-quiet', () => submitThrow(false)));
    buttons.append(button('확인', 'btn btn-lime', () => submitThrow(ok)));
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
      btn.textContent = '한 번 더 누르면 기권패';
      quitArmed = setTimeout(() => { quitArmed = null; btn.textContent = '기권'; }, 3000);
      return;
    }
    clearTimeout(quitArmed);
    quitArmed = null;
    btn.textContent = '기권';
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

    const box = $('oresult-outcome');
    const plain = (chip, text, tone = 'flat') => {
      box.replaceChildren(h('span', `verdict-chip ${tone}`, chip));
      $('oresult-elo').textContent = text;
    };
    $('oresult-summary').hidden = true;
    plain('결과 확인 중…', '');
    if (aborted) {
      plain('무효', '상대가 경기 시작 전에 나가서 이번 경기는 무효예요. (기록·점수 변화 없음)');
      return;
    }
    let res = result;
    try {
      if (!res) {
        const outcome = local ? (local.draw ? 'draw' : local.winner === me.nickname ? 'win' : 'loss') : undefined;
        res = await online.reportResult(matchInfo, { outcome });
      }
    } catch (err) {
      if (err.code === 'NOT_PLAYING') plain('취소', '경기가 취소됐어요.');
      else plain('오류', `결과를 불러오지 못했어요: ${err.message}`, 'no');
      return;
    }
    profile = res.profile ?? profile;
    matchInfo.me = profile;

    let label;
    if (res.forfeitBy === me.id) label = `기권패 (${myScore}:${oppScore})`;
    else if (res.forfeitBy) label = `상대 기권 (${myScore}:${oppScore})`;
    else label = local?.label ?? `${myScore}:${oppScore}`;

    // 주인공: 내 점수 변화
    const diff = res.eloAfter - res.eloBefore;
    const changed = !res.friendly && res.rated;
    const sudden = local?.suddenRounds ? '서든데스 ' : '';
    const t = tierOf(res.eloAfter);
    renderOutcome(box, {
      chip: {
        win: { text: `${sudden}승리`, tone: 'ok', icon: 'icon-check' },
        loss: { text: `${sudden}패배`, tone: 'no', icon: 'icon-close' },
        draw: { text: '무승부', tone: 'flat' },
      }[res.outcome],
      cap: '내 점수',
      value: res.eloAfter,
      from: res.eloBefore,
      diff: changed ? diff : null,
      mascotName: { win: 'celebrate', loss: 'fallen', draw: 'default' }[res.outcome],
      goal: tierGoal(t, tierBadge(res.eloAfter)),
    });
    $('oresult-elo').textContent = res.friendly
      ? '친선전이라 랭킹 점수와 승패에는 반영되지 않아요. (친구 상대 전적에는 남아요)'
      : res.rated ? '' : '오늘 이미 이 상대와 랭킹 경기를 해서 점수는 그대로예요. (승패는 기록)';

    // 경기 정산
    const line = (dt, ...dd) => h('div', '', h('dt', '', dt), h('dd', '', ...dd));
    const outcomeName = { win: '승리', loss: '패배', draw: '무승부' }[res.outcome];
    const rows = [line('경기 전 점수', num(res.eloBefore))];
    if (changed) rows.push(line(outcomeName, num(`${diff >= 0 ? '+' : '−'}${Math.abs(diff)}`, diff >= 0 ? 'up' : 'down')));
    rows.push(line('상대', h('span', 'ellipsis', opponent.nickname)), line('결과', label));
    $('oresult-summary').replaceChildren(
      h('header', '', h('h2', '', '경기 정산'), h('span', 'cap ellipsis', `${me.nickname} · ${res.friendly ? '친선전' : '랭킹 경기'}`)),
      h('dl', '', ...rows),
    );
    $('oresult-summary').hidden = false;
  }

  $('btn-orematch').addEventListener('click', () => sendChallenge(matchInfo.opponent, 'screen-online', matchInfo.friendly));

  // 친구 화면에서 친선전 신청
  async function challengeFriend(friend) {
    if (!profile) profile = await online.getProfile();
    if (!profile) return showScreen('screen-online');
    sendChallenge(friend, 'screen-friends', true);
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
