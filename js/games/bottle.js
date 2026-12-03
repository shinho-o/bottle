// 종목: 병 세우기 (바틀 플립)
// 판정(createJudge)과 경기 규칙(BottleMatch)은 화면·저장과 분리된 순수 로직이다.
// 다른 종목을 추가할 때는 같은 모양의 파일을 js/games/에 만든다.
import { CONFIG } from '../config.js';
import { createBottlePipeline } from '../detect/pipeline.js';
import { iou } from '../detect/geometry.js';
import { adaptValue, getAdaptState, judgeLog } from '../detect/adapt.js';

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
// 1) 던지기 전에도 병은 서 있으므로, 시작 후 병이 사라지거나 '서 있음'이 아닌 상태가
//    LEAVE_MIN_MS 이상 이어져야 "던졌다(left)"로 본다. (한 프레임 깜빡임으로 오인하지 않게)
// 2) 그 뒤 '서 있음'이 STANDING_HOLD_MS 동안 이어지면 성공 후보.
//    - 병이 DROPOUT_GRACE_MS 이하로 잠깐 안 잡히는 건 끊지 않는다. (AI가 한두 프레임 놓치는 경우)
//    - 그동안 병 아래쪽 위치·크기가 거의 그대로여야 한다. (손에 들고 있거나 아직 움직이는 병 제외)
// 3) THROW_WINDOW_MS 안에 못 채우면 실패 후보.
//
// update(frame, now): frame = { bottle, bottles, others, maxBottleScore }, now = 프레임 캡처 시각(ms)
//   어떤 병을 판정할지, 서 있는지는 js/detect/pipeline.js가 정한다.
//   (던지기 시작 때 잡은 병 추적 · 그 병 비율로 서 있음 기준 보정 · 최근 프레임 중앙값으로 안정화)
// 결과에는 reason(판정 근거)이 붙는다: REASON_TEXT 참고
// ─────────────────────────────────────────────
export const REASON_TEXT = {
  stood: '병이 1초 동안 가만히 서 있었어요',
  'never-left': '병이 처음부터 계속 서 있어서 던진 걸 못 봤어요',
  'no-standing': '던진 뒤 서 있는 병을 찾지 못했어요',
  short: '서긴 했지만 1초를 못 채웠어요',
  unstable: '병이 계속 움직여서(손에 든 것 같아서) 인정하지 않았어요',
  hand: '병이 세워 든 자리 그대로 있어서(손에 든 것 같아서) 인정하지 않았어요',
  angle: '촬영 각도 때문에 서 있는지 구분하기 어려웠어요 (폰을 더 세워 병 옆쪽에서 찍어 주세요)',
};

// opts.adaptFn(보정 자세) → 기준 배율 k. 생략하면 기기에 쌓인 자동 보정(adapt.js) 사용
// 끝나면 summary(자동 보정용 숫자 요약)를 snapshot에 붙이고 judgeLog.last에 남긴다.
export function createJudge(cfg = CONFIG, opts = {}) {
  let startedAt = null;
  let left = false;
  let awaySince = null;   // 사라짐/누움이 시작된 시각 (던졌는지 판단용)
  let streak = null;      // 서 있음 구간 { start, lastSeen, minB, maxB, minH, maxH }
  let longestMs = 0;
  let unstableHits = 0;
  let handHits = 0;       // 던진 뒤 세워 든 자리·크기 그대로 서 있던 프레임 수
  let hold = false;       // 판정 보류 (병이 잘 안 잡히는 각도): 사람이 확정
  let bestScore = 0;
  let verdict = null;
  let reason = null;
  let elapsed = 0;
  let lastNow = 0;
  let judged = null;      // 이번 프레임에 판정한 병 (화면·트레이스용)
  const adaptFn = opts.adaptFn ?? ((pose) => adaptValue(getAdaptState(), pose, cfg));
  const pipeline = createBottlePipeline(cfg, adaptFn);
  const gaps = [];        // 최근 프레임 간격 (ms)
  const recent = [];      // 던진 뒤 판정한 병 비율 { t, r } (1초 창)
  let best1s = 0;         // 던진 뒤 1초 동안 계속 유지된 비율의 최댓값 (자동 보정 근거)
  let streakRatios = [];  // 지금 서 있음 구간의 비율들
  let summary = null;

  // 1초 창 안의 최소 비율 중 가장 큰 값 (창이 거의 차 있을 때만)
  function noteRatio(now, r) {
    recent.push({ t: now, r });
    while (recent.length && recent[0].t < now - cfg.STANDING_HOLD_MS) recent.shift();
    if (recent[0].t <= now - cfg.STANDING_HOLD_MS * 0.8) {
      best1s = Math.max(best1s, Math.min(...recent.map((x) => x.r)));
    }
  }

  function finish(v, why) {
    verdict = v;
    reason = why;
    const d = pipeline.calib.detail(pipeline.pose);
    const sorted = [...streakRatios].sort((a, b) => a - b);
    summary = {
      verdict: v,
      reason: why,
      poseCal: pipeline.calib.pose,
      calibValid: pipeline.calib.valid,
      calibRatio: pipeline.calib.ratio,
      threshold0: d.threshold0 ?? null,
      threshold: d.threshold,
      ambiguous: d.ambiguous,
      hold,
      streakRatio: v === SUCCESS && sorted.length ? sorted[sorted.length >> 1] : null,
      best1s: best1s || null,
    };
    judgeLog.last = { ...summary, at: Date.now() };
  }

  // 놓침 허용 시간: 기본 DROPOUT_GRACE_MS, 프레임 간격이 길면 (간격 중앙값 × DROPOUT_GRACE_FRAMES)
  function grace() {
    if (!gaps.length) return cfg.DROPOUT_GRACE_MS;
    const s = [...gaps].sort((a, b) => a - b);
    return Math.max(cfg.DROPOUT_GRACE_MS, s[s.length >> 1] * cfg.DROPOUT_GRACE_FRAMES);
  }

  function snapshot() {
    return {
      phase: verdict ? 'done' : left ? 'tracking' : 'waiting-leave',
      elapsedMs: elapsed,
      remainingMs: Math.max(0, cfg.THROW_WINDOW_MS - elapsed),
      standingMs: !streak || verdict === FAIL ? 0 : Math.min(cfg.STANDING_HOLD_MS, lastNow - streak.start),
      verdict,
      reason,
      done: verdict !== null,
      bestScore,
      bottle: judged,
      threshold: judged?.threshold ?? pipeline.calib.threshold(pipeline.pose),
      ambiguous: Boolean(judged?.ambiguous),
      calibRatio: pipeline.calib.ratio,
      summary,
      hold,
    };
  }

  function inHand(b) {
    const box = pipeline.calib.box;
    return Boolean(cfg.HAND_SAME_IOU && box && iou(b.bbox, box) >= cfg.HAND_SAME_IOU);
  }

  function newStreak(now, b) {
    const bottom = b.bbox.y + b.bbox.h;
    return { start: now, lastSeen: now, minB: bottom, maxB: bottom, minH: b.bbox.h, maxH: b.bbox.h };
  }

  return {
    update(frame, now) {
      if (verdict) return snapshot();
      if (startedAt === null) startedAt = now;
      else {
        gaps.push(now - lastNow);
        if (gaps.length > 8) gaps.shift();
      }
      lastNow = now;
      elapsed = now - startedAt;
      bestScore = Math.max(bestScore, frame.maxBottleScore || 0);
      const b = pipeline.step(frame, now, left);
      judged = b;
      const standing = Boolean(b?.standing);
      if (left && b) noteRatio(now, b.smoothRatio);

      if (!left && b?.moved) {
        // 잠깐 사라졌다가 다른 자리에서 다시 잡힘: 빨리 던진 것 (추적기를 켰을 때만)
        left = true;
      }
      if (!left) {
        if (standing) awaySince = null;
        else {
          if (awaySince === null) awaySince = now;
          if (now - awaySince >= cfg.LEAVE_MIN_MS) left = true;
        }
      } else if (standing && inHand(b)) {
        // 기울였다가(또는 던지는 척) 다시 손에 든 채 세운 병: 1초에 넣지 않는다
        handHits++;
        streak = null;
      } else if (standing) {
        if (!streak) {
          streak = newStreak(now, b);
          streakRatios = [];
        } else {
          const bottom = b.bbox.y + b.bbox.h;
          streak.lastSeen = now;
          streak.minB = Math.min(streak.minB, bottom);
          streak.maxB = Math.max(streak.maxB, bottom);
          streak.minH = Math.min(streak.minH, b.bbox.h);
          streak.maxH = Math.max(streak.maxH, b.bbox.h);
          const shift = (streak.maxB - streak.minB) / streak.maxH;
          const resize = (streak.maxH - streak.minH) / streak.maxH;
          if (shift > cfg.STILL_MAX_SHIFT || resize > cfg.STILL_MAX_RESIZE) {
            // 움직이는 중: 이 프레임부터 다시 센다
            unstableHits++;
            streak = newStreak(now, b);
            streakRatios = [];
          }
        }
        streakRatios.push(b.smoothRatio);
        longestMs = Math.max(longestMs, now - streak.start);
        if (now - streak.start >= cfg.STANDING_HOLD_MS) finish(SUCCESS, 'stood');
      } else if (!b) {
        // 잠깐 놓친 것은 봐준다. 느린 기기에서 감지 간격이 늘면 그만큼 늘려 준다.
        if (streak && now - streak.lastSeen > grace()) streak = null;
      } else {
        streak = null; // 누워 있음
      }

      if (!verdict && elapsed >= cfg.THROW_WINDOW_MS) {
        const why = !left ? 'never-left'
          : longestMs >= cfg.STANDING_HOLD_MS * 0.3 ? (unstableHits >= 3 ? 'unstable' : 'short')
          : unstableHits >= 3 ? 'unstable'
          : handHits >= 3 ? 'hand'
          : 'no-standing';
        // 이 각도에선 서 있음/누움을 상자로 구분하기 어려웠다면 그 이유를 먼저 알린다
        const pose = pipeline.pose ?? pipeline.calib.pose;
        hold = Boolean(cfg.ANGLE_ENABLED && pose && Math.abs(pose.pitch) >= cfg.ANGLE_HOLD_PITCH && why !== 'hand');
        const angleIssue = hold || (left && pipeline.calib.detail(pipeline.pose).ambiguous && why !== 'unstable');
        finish(FAIL, angleIssue ? 'angle' : why);
      }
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
