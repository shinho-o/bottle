// 경기 규칙 테스트 21개 (대결 · 서든데스 · 무승부 · 혼자 도전).  node tools/detect/test-rules.mjs
import assert from 'node:assert/strict';
import { BottleMatch, RULES, GAME_ID, verdictLabel, SUCCESS, FAIL } from '../../js/games/bottle.js';

const duel = (r = 0.1) => new BottleMatch({ mode: 'duel', nicknames: ['가', '나'], random: () => r });
const solo = () => new BottleMatch({ mode: 'solo', nicknames: ['혼자'] });
// 대결 정규 3라운드: a, b = 각자 성공 여부 배열 (번갈아 기록)
function playRegular(m, a, b) {
  for (let i = 0; i < RULES.DUEL_THROWS; i++) { m.record(a[i]); m.record(b[i]); }
}

const tests = {
  '선공 무작위 (random < 0.5 → 입력 순서)': () => assert.deepEqual(duel(0.1).players, ['가', '나']),
  '선공 무작위 (random ≥ 0.5 → 뒤바뀜)': () => assert.deepEqual(duel(0.9).players, ['나', '가']),
  '대결은 두 사람 필요': () => assert.throws(() => new BottleMatch({ mode: 'duel', nicknames: ['가'] })),
  '첫 턴 정보': () => assert.deepEqual(duel().nextTurn(), { nickname: '가', phase: 'regular', number: 1, total: 3, isFirst: true }),
  '번갈아 던짐': () => {
    const m = duel();
    m.record(true);
    assert.equal(m.nextTurn().nickname, '나');
    m.record(false);
    assert.equal(m.nextTurn().nickname, '가');
    assert.equal(m.nextTurn().number, 2);
  },
  '성공이 많은 쪽 승리': () => {
    const m = duel();
    playRegular(m, [true, true, false], [true, false, false]);
    assert.deepEqual(m.outcome(), { winner: '가', draw: false, suddenRounds: 0 });
  },
  '정규 끝나기 전엔 결과 없음': () => {
    const m = duel();
    m.record(true);
    assert.equal(m.outcome(), null);
    assert.equal(m.isOver(), false);
  },
  '점수는 정규 던지기만 셈': () => {
    const m = duel();
    playRegular(m, [true, false, false], [true, false, false]);
    m.record(true); m.record(false);
    assert.equal(m.scoreOf('가'), 1);
  },
  '동점이면 서든데스 시작': () => {
    const m = duel();
    playRegular(m, [true, false, false], [false, true, false]);
    assert.deepEqual(m.nextTurn(), { nickname: '가', phase: 'sudden', round: 1, newRound: true });
  },
  '서든데스: 한쪽만 성공하면 끝': () => {
    const m = duel();
    playRegular(m, [false, false, false], [false, false, false]);
    m.record(false); m.record(true);
    assert.deepEqual(m.outcome(), { winner: '나', draw: false, suddenRounds: 1 });
  },
  '서든데스: 둘 다 성공하면 다음 라운드': () => {
    const m = duel();
    playRegular(m, [true, true, true], [true, true, true]);
    m.record(true); m.record(true);
    assert.equal(m.outcome(), null);
    assert.deepEqual(m.nextTurn(), { nickname: '가', phase: 'sudden', round: 2, newRound: true });
  },
  '서든데스: 둘 다 실패해도 다음 라운드': () => {
    const m = duel();
    playRegular(m, [false, false, false], [false, false, false]);
    m.record(false); m.record(false);
    assert.equal(m.nextTurn().round, 2);
  },
  '서든데스 라운드 중간엔 newRound 아님': () => {
    const m = duel();
    playRegular(m, [false, false, false], [false, false, false]);
    m.record(true);
    assert.deepEqual(m.nextTurn(), { nickname: '나', phase: 'sudden', round: 1, newRound: false });
  },
  '서든데스 3라운드까지 안 끝나면 무승부': () => {
    const m = duel();
    playRegular(m, [false, false, false], [false, false, false]);
    for (let i = 0; i < RULES.SUDDEN_MAX_ROUNDS; i++) { m.record(true); m.record(true); }
    assert.deepEqual(m.outcome(), { winner: null, draw: true, suddenRounds: 3 });
    assert.equal(m.nextTurn(), null);
  },
  '서든데스 3라운드에서 결판': () => {
    const m = duel();
    playRegular(m, [false, false, false], [false, false, false]);
    m.record(true); m.record(true);
    m.record(false); m.record(false);
    m.record(true); m.record(false);
    assert.deepEqual(m.outcome(), { winner: '가', draw: false, suddenRounds: 3 });
  },
  '끝난 경기에 기록하면 오류': () => {
    const m = duel();
    playRegular(m, [true, true, true], [false, false, false]);
    assert.throws(() => m.record(true));
  },
  '대결 결과 요약': () => {
    const m = duel();
    playRegular(m, [true, true, false], [true, false, false]);
    const r = m.result();
    assert.equal(r.game, GAME_ID);
    assert.equal(r.label, '가 승 (2:1)');
    assert.equal(r.throws.length, 6);
  },
  '서든데스 결과 요약·무승부 문구': () => {
    const m = duel();
    playRegular(m, [false, false, false], [false, false, false]);
    for (let i = 0; i < 3; i++) { m.record(false); m.record(false); }
    assert.equal(m.result().label, '무승부 (0:0, 서든데스 3R)');
  },
  '혼자 도전: 10번 던지면 끝': () => {
    const m = solo();
    for (let i = 0; i < RULES.SOLO_THROWS; i++) {
      assert.equal(m.nextTurn().number, i + 1);
      m.record(i % 2 === 0);
    }
    assert.deepEqual(m.outcome(), { winner: null, draw: false, suddenRounds: 0 });
    assert.equal(m.result().label, '혼자 도전 5/10');
  },
  '혼자 도전: 서든데스 없음': () => {
    const m = solo();
    for (let i = 0; i < RULES.SOLO_THROWS; i++) m.record(false);
    assert.equal(m.nextTurn(), null);
    assert.equal(m.isOver(), true);
  },
  '끝나기 전 result()는 오류, 판정 문구': () => {
    assert.throws(() => duel().result());
    assert.equal(verdictLabel(SUCCESS), '성공');
    assert.equal(verdictLabel(FAIL), '실패');
  },
};

let pass = 0;
let fail = 0;
for (const [name, fn] of Object.entries(tests)) {
  try { fn(); pass++; } catch (err) { fail++; console.log(`✗ ${name}: ${err.message.split('\n')[0]}`); }
}
console.log(`규칙 테스트: ${pass} 통과, ${fail} 실패 (${Object.keys(tests).length}개)`);
process.exitCode = fail ? 1 : 0;
