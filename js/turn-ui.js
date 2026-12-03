// 턴 화면 아래 패널(판정 링 + 던짐→착지→1초 3단계)과 점수판.
// 폰 한 대 대결(game-screen.js)과 온라인 대결(online-screen.js)이 같이 쓴다.
import { CONFIG } from './config.js';
import { SUCCESS, REASON_TEXT } from './games/bottle.js';
import { h, marks, setMascot } from './ui.js';

const sec = (ms) => (ms / 1000).toFixed(1);

// ids: { screen, ring, sec, title, status, mascot, steps, seal, chip, board, phase }
export function createTurnUi($, ids) {
  const screen = $(ids.screen);
  const ring = $(ids.ring);
  const steps = [...$(ids.steps).querySelectorAll('[data-step]')];
  const sealUse = $(ids.seal).querySelector('use');

  function setRing(ms) {
    ring.style.setProperty('--v', Math.max(0, Math.min(1, ms / CONFIG.STANDING_HOLD_MS)).toFixed(3));
    $(ids.sec).textContent = sec(ms);
  }

  // done: 끝난 단계 수(0~3), now: 지금 하는 단계 번호(0~2) | null
  function setSteps(done, now = null) {
    steps.forEach((li, i) => {
      li.classList.toggle('done', i < done);
      li.classList.toggle('now', i === now);
    });
  }

  function say(title, sub = '', mascotName = 'default') {
    $(ids.title).textContent = title;
    $(ids.status).textContent = sub;
    setMascot($(ids.mascot), mascotName);
  }

  function clearVerdict() {
    screen.dataset.v = '';
    $(ids.seal).hidden = true;
  }

  return {
    // 던지기 전 · 안내 문구
    idle(title, sub = '') {
      clearVerdict();
      screen.dataset.state = 'idle';
      setRing(0);
      setSteps(0);
      say(title, sub, 'default');
    },

    // 상대 차례 등 기다리는 중
    waiting(title, sub = '') {
      clearVerdict();
      screen.dataset.state = 'waiting';
      setRing(0);
      setSteps(0);
      say(title, sub, 'waiting');
    },

    // 문제 안내 (카메라 꺼짐, 모델 준비 중)
    warn(title, sub = '') {
      clearVerdict();
      screen.dataset.state = 'idle';
      setRing(0);
      setSteps(0);
      say(title, sub, 'surprised');
    },

    // 판정 중: s = judge.update() 결과
    judging(s) {
      clearVerdict();
      screen.dataset.state = 'judging';
      const left = `남은 시간 ${sec(s.remainingMs)}초`;
      if (s.phase === 'waiting-leave') {
        setRing(0);
        setSteps(0, 0);
        say('던지세요', left, 'surprised');
      } else if (s.standingMs > 0) {
        setRing(s.standingMs);
        setSteps(2, 2);
        say('서 있어요', `${sec(Math.max(0, CONFIG.STANDING_HOLD_MS - s.standingMs))}초만 더 그대로`, 'surprised');
      } else {
        setRing(0);
        setSteps(1, 1);
        say('지켜보는 중', left, 'surprised');
      }
    },

    // AI 판정이 나옴. hold = 판정 보류(사람이 정한다)
    verdict({ verdict, reason, hold = false }, sub) {
      const ok = verdict === SUCCESS;
      screen.dataset.state = 'verdict';
      screen.dataset.v = hold ? 'hold' : ok ? 'ok' : 'no';
      setRing(ok ? CONFIG.STANDING_HOLD_MS : 0);
      setSteps(ok ? 3 : 0);
      const why = sub ?? REASON_TEXT[reason] ?? '';
      if (hold) {
        say('판정 보류', why, 'surprised');
        sealUse.setAttribute('href', '#i-pause');
      } else {
        say(ok ? '성공으로 봤어요' : '실패로 봤어요', why, ok ? 'cheer' : 'fallen');
        sealUse.setAttribute('href', ok ? '#icon-check' : '#icon-close');
      }
      $(ids.seal).hidden = false;
    },

    // 상대 던지기 결과 (온라인)
    result(title, ok) {
      screen.dataset.state = 'waiting';
      screen.dataset.v = ok ? 'ok' : 'no';
      setRing(ok ? CONFIG.STANDING_HOLD_MS : 0);
      setSteps(ok ? 3 : 0);
      say(title, '', ok ? 'cheer' : 'fallen');
      sealUse.setAttribute('href', ok ? '#icon-check' : '#icon-close');
      $(ids.seal).hidden = false;
    },

    setSub(text) { $(ids.status).textContent = text; },
    setChip(text) { $(ids.chip).textContent = text; },
    setPhase(text) { $(ids.phase).textContent = text; },

    // 점수판: 대결은 양쪽 이름·던지기 표시와 가운데 점수, 혼자 도전은 한 줄
    board(match, turn, { labelOf = (name) => name } = {}) {
      const board = $(ids.board);
      const side = (name, right) => {
        const now = turn?.nickname === name;
        return h('div', `side${right ? ' r' : ''}${now ? ' now' : ''}`,
          h('b', '', h('span', 'ellipsis', labelOf(name))),
          marks(match.throws, name, match.regularPerPlayer, now ? turn.phase : null));
      };
      const [a, b] = match.players;
      const cap = h('span', 'cap', turn?.phase === 'sudden' ? `서든데스 ${turn.round}라운드`
        : turn ? `${turn.number} / ${turn.total}번째` : '');
      if (turn?.phase === 'sudden') cap.classList.add('sd');
      if (!b) {
        board.className = 'board solo';
        board.replaceChildren(side(a, false),
          h('div', 'score', h('div', 'num', h('span', '', String(match.scoreOf(a)))), cap));
        return;
      }
      board.className = 'board';
      board.replaceChildren(side(a, false),
        h('div', 'score',
          h('div', 'num', h('span', '', String(match.scoreOf(a))), h('i', '', ':'), h('span', '', String(match.scoreOf(b)))),
          cap),
        side(b, true));
    },
  };
}

// 판정 보류 때 버튼 뜻을 알려 주는 문구 (패널이 길어지지 않게 짧게. 자세한 근거는 CSV의 판정 근거에 남는다)
export const holdHint = (reason, label) =>
  `이 각도에선 구분이 어려웠어요. 직접 확인해 주세요. ${label}면 "맞아요", 아니면 "아니에요".`;
