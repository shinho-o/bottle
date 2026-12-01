// 종목: 병 세우기 (바틀 플립)
// 판정(createJudge)과 경기 규칙(BottleMatch)은 화면·저장과 분리된 순수 로직이다.
// 다른 종목을 추가할 때는 같은 모양의 파일을 js/games/에 만든다.
import { CONFIG } from '../config.js';

export const GAME_ID = 'bottle';
export const GAME_NAME = '병 세우기';

export const RULES = {
  DUEL_THROWS: 3,        // 대결: 한 사람당 던지는 횟수
  SUDDEN_MAX_ROUNDS: 3,  // 서든데스 최대 라운드 (넘기면 무승부)
  SOLO_THROWS: 10,       // 혼자 도전 횟수
};

export const SUCCESS = 'success';
export const FAIL = 'fail';
export const verdictLabel = (v) => (v === SUCCESS ? '성공' : '실패');

// ─────────────────────────────────────────────
// 한 번의 던지기 판정
//
// 1) 던지기 전에도 병은 서 있으므로, 시작 후 병이 사라지거나 '서 있음'이 아닌 프레임을
//    한 번 거쳐야(left) 한다.
// 2) 그 뒤 '서 있음'이 STANDING_HOLD_MS 동안 연속 유지되면 성공 후보.
// 3) THROW_WINDOW_MS 안에 못 채우면 실패 후보.
//
// update(frame, now): frame = { bottle, maxBottleScore }, now = 프레임 캡처 시각(ms)
// ─────────────────────────────────────────────
export function createJudge(cfg = CONFIG) {
  let startedAt = null;
  let left = false;
  let streakStart = null;
  let bestScore = 0;
  let verdict = null;
  let elapsed = 0;
  let lastNow = 0;

  function snapshot() {
    return {
      phase: verdict ? 'done' : left ? 'tracking' : 'waiting-leave',
      elapsedMs: elapsed,
      remainingMs: Math.max(0, cfg.THROW_WINDOW_MS - elapsed),
      standingMs: streakStart === null || verdict === FAIL ? 0 : Math.min(cfg.STANDING_HOLD_MS, lastNow - streakStart),
      verdict,
      done: verdict !== null,
      bestScore,
    };
  }

  return {
    update(frame, now) {
      if (verdict) return snapshot();
      if (startedAt === null) startedAt = now;
      lastNow = now;
      elapsed = now - startedAt;
      bestScore = Math.max(bestScore, frame.maxBottleScore || 0);
      const standing = Boolean(frame.bottle?.standing);

      if (!left) {
        if (!standing) left = true;
      } else if (standing) {
        if (streakStart === null) streakStart = now;
        if (now - streakStart >= cfg.STANDING_HOLD_MS) verdict = SUCCESS;
      } else {
        streakStart = null;
      }

      if (!verdict && elapsed >= cfg.THROW_WINDOW_MS) verdict = FAIL;
      return snapshot();
    },
    snapshot,
  };
}

// ─────────────────────────────────────────────
// 경기 규칙
//
// 대결: 선공 무작위, 번갈아 3번씩. 성공이 많은 쪽 승리.
//       동점이면 서든데스: 라운드마다 "물을 조금 버리세요" 안내 후 한 번씩.
//       한쪽만 성공하면 종료. 3라운드까지 안 끝나면 무승부.
// 혼자: 10번 던져 성공 횟수.
// ─────────────────────────────────────────────
export class BottleMatch {
  constructor({ mode, nicknames, random = Math.random }) {
    this.mode = mode;
    if (mode === 'duel') {
      if (nicknames.length !== 2) throw new Error('대결은 두 사람이 필요합니다.');
      this.players = random() < 0.5 ? [nicknames[0], nicknames[1]] : [nicknames[1], nicknames[0]];
    } else {
      this.players = [nicknames[0]];
    }
    this.throws = []; // { nickname, phase: 'regular' | 'sudden', round, success }
  }

  get regularPerPlayer() {
    return this.mode === 'duel' ? RULES.DUEL_THROWS : RULES.SOLO_THROWS;
  }

  regularThrows() {
    return this.throws.filter((t) => t.phase === 'regular');
  }

  suddenThrows() {
    return this.throws.filter((t) => t.phase === 'sudden');
  }

  scoreOf(nickname) {
    return this.regularThrows().filter((t) => t.nickname === nickname && t.success).length;
  }

  // 다음 턴 정보. 경기가 끝났으면 null.
  nextTurn() {
    if (this.isOver()) return null;
    const P = this.players.length;
    const regular = this.regularThrows();
    if (regular.length < this.regularPerPlayer * P) {
      return {
        nickname: this.players[regular.length % P],
        phase: 'regular',
        number: Math.floor(regular.length / P) + 1, // 그 사람의 몇 번째 던지기
        total: this.regularPerPlayer,
        isFirst: regular.length === 0,
      };
    }
    const sudden = this.suddenThrows();
    return {
      nickname: this.players[sudden.length % 2],
      phase: 'sudden',
      round: Math.floor(sudden.length / 2) + 1,
      newRound: sudden.length % 2 === 0,
    };
  }

  record(success) {
    const turn = this.nextTurn();
    if (!turn) throw new Error('이미 끝난 경기입니다.');
    this.throws.push({ nickname: turn.nickname, phase: turn.phase, round: turn.round ?? null, success: Boolean(success) });
  }

  isOver() {
    return this.outcome() !== null;
  }

  // 끝났으면 { winner, draw, suddenRounds }, 아니면 null
  outcome() {
    const P = this.players.length;
    if (this.regularThrows().length < this.regularPerPlayer * P) return null;
    if (this.mode === 'solo') return { winner: null, draw: false, suddenRounds: 0 };

    const [a, b] = this.players;
    const sa = this.scoreOf(a);
    const sb = this.scoreOf(b);
    if (sa !== sb) return { winner: sa > sb ? a : b, draw: false, suddenRounds: 0 };

    const sudden = this.suddenThrows();
    const rounds = Math.floor(sudden.length / 2);
    for (let r = 0; r < rounds; r++) {
      const [ta, tb] = [sudden[r * 2], sudden[r * 2 + 1]];
      if (ta.success !== tb.success) {
        return { winner: ta.success ? ta.nickname : tb.nickname, draw: false, suddenRounds: r + 1 };
      }
    }
    if (rounds >= RULES.SUDDEN_MAX_ROUNDS) return { winner: null, draw: true, suddenRounds: rounds };
    return null;
  }

  // 결과 요약 (저장·화면 표시용)
  result() {
    const out = this.outcome();
    if (!out) throw new Error('아직 끝나지 않은 경기입니다.');
    const scores = Object.fromEntries(this.players.map((n) => [n, this.scoreOf(n)]));
    let label;
    if (this.mode === 'solo') {
      label = `혼자 도전 ${scores[this.players[0]]}/${RULES.SOLO_THROWS}`;
    } else {
      const [a, b] = this.players;
      const score = `${scores[a]}:${scores[b]}`;
      const sd = out.suddenRounds ? `, 서든데스 ${out.suddenRounds}R` : '';
      label = out.draw ? `무승부 (${score}${sd})` : `${out.winner} 승 (${score}${sd})`;
    }
    return {
      game: GAME_ID,
      mode: this.mode,
      players: [...this.players],
      scores,
      throws: this.throws.map((t) => ({ ...t })),
      winner: out.winner,
      draw: out.draw,
      suddenRounds: out.suddenRounds,
      label,
    };
  }
}
