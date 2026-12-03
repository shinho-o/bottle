import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { CONFIG } from '../../js/config.js';

// PostgreSQL이 없는 환경에서 Elo 규칙과 대기 행 수명만 확인한다.
const sql = readFileSync(new URL('../../supabase/004_skill_match.sql', import.meta.url), 'utf8');
const initialGap = Number(sql.match(/initial_gap constant integer := (\d+)/)[1]);
const gapStep = Number(sql.match(/gap_step constant integer := (\d+)/)[1]);
const stepSeconds = Number(sql.match(/step_time constant interval := interval '(\d+) seconds'/)[1]);
const unlimitedSeconds = Number(sql.match(/unlimited_after constant interval := interval '(\d+) seconds'/)[1]);
const lifetimeMinutes = Number(sql.match(/queue_lifetime constant interval := interval '(\d+) minutes'/)[1]);
const recoverySeconds = Number(sql.match(/recent_match_window constant interval := interval '(\d+) seconds'/)[1]);
const heartbeatSeconds = Number(sql.match(/heartbeat_window constant interval := interval '(\d+) seconds'/)[1]);

function checkConfig(config) {
  const pairs = {
    QUICK_MATCH_INITIAL_GAP: initialGap,
    QUICK_MATCH_GAP_STEP: gapStep,
    QUICK_MATCH_WIDEN_MS: stepSeconds * 1000,
    QUICK_MATCH_UNLIMITED_MS: unlimitedSeconds * 1000,
    QUICK_MATCH_TIMEOUT_MS: lifetimeMinutes * 60000,
    QUICK_MATCH_HEARTBEAT_MS: heartbeatSeconds * 1000,
  };
  for (const [key, value] of Object.entries(pairs)) {
    assert.equal(config[key], value, `${key} differs between SQL and config.js`);
  }
}
checkConfig(CONFIG);
assert.equal(CONFIG.QUICK_MATCH_HEARTBEAT_MS, 3 * CONFIG.QUICK_MATCH_RETRY_MS);
assert.throws(() => checkConfig({ ...CONFIG, QUICK_MATCH_WIDEN_MS: 0 }), /QUICK_MATCH_WIDEN_MS differs/);
console.log('PASS SQL/JS constants agree and a mismatch fails');

function createQueue() {
  const waiting = new Map();
  const playing = new Map();
  return {
    find(id, elo, now) {
      const previous = playing.get(id);
      if (previous && !previous.hasThrows && now - previous.at < recoverySeconds) {
        return { opponent: id === previous.host ? previous.joiner : previous.host };
      }
      const own = waiting.get(id);
      const started = own && now - own.started < lifetimeMinutes * 60 ? own.started : now;
      const candidates = [...waiting.values()]
        .filter((row) => row.id !== id && now - row.started < lifetimeMinutes * 60 && now - row.seen < heartbeatSeconds)
        .filter((row) => {
          const waited = now - Math.min(started, row.started);
          const limit = initialGap + gapStep * Math.floor(waited / stepSeconds);
          return waited >= unlimitedSeconds || Math.abs(row.elo - elo) <= limit;
        })
        .sort((a, b) => Math.abs(a.elo - elo) - Math.abs(b.elo - elo) || a.started - b.started);
      const [opponent] = candidates;
      if (opponent) {
        const game = { host: opponent.id, joiner: id, at: now, hasThrows: false };
        playing.set(opponent.id, game);
        playing.set(id, game);
        waiting.delete(id);
        waiting.delete(opponent.id);
        return { opponent: opponent.id };
      }
      const row = { id, elo, started, seen: now };
      waiting.set(id, row);
      return row;
    },
    cancel(id) { waiting.delete(id); },
    has(id) { return waiting.has(id); },
    recordThrow(host) { playing.get(host).hasThrows = true; },
  };
}

let queue = createQueue();
queue.find('a', 1000, 0);
assert.deepEqual(queue.find('b', 1050, 0), { opponent: 'a' });
console.log('PASS 1000 vs 1050 matches immediately');

queue = createQueue();
queue.find('a', 1000, 0);
assert.equal(queue.find('b', 1400, 1).started, 1);
assert.equal(queue.find('a', 1000, 29).started, 0);
assert.deepEqual(queue.find('b', 1400, 30), { opponent: 'a' });
assert.equal(queue.has('b'), false);
console.log('PASS 1000 vs 1400 waits until 30 seconds and clears both waiting entries');
console.log('PASS retry preserves search start time');

queue = createQueue();
queue.find('oldest', 810, 20);
queue.find('closest', 1050, 21);
queue.find('other', 1170, 22);
assert.deepEqual(queue.find('new', 1000, 32), { opponent: 'closest' });
console.log('PASS closest of three waiting players is selected');

queue = createQueue();
queue.find('a', 1000, 0);
queue.cancel('a');
assert.equal(queue.has('a'), false);
assert.equal(queue.find('b', 1050, 1).started, 1);
console.log('PASS cancelled search has no waiting entry and cannot be selected');

queue = createQueue();
queue.find('a', 1000, 0);
queue.find('a', 1000, 59);
assert.deepEqual(queue.find('b', 3000, 60), { opponent: 'a' });
console.log('PASS range is unlimited after 60 seconds');

queue = createQueue();
queue.find('host', 1000, 0);
assert.deepEqual(queue.find('joiner', 1050, 1), { opponent: 'host' });
assert.deepEqual(queue.find('host', 1000, 2), { opponent: 'joiner' });
assert.deepEqual(queue.find('joiner', 1050, 3), { opponent: 'host' });
queue.recordThrow('host');
assert.equal(queue.find('host', 1000, 5).started, 5);
assert.deepEqual(queue.find('next-opponent', 950, 6), { opponent: 'host' });
console.log('PASS both players can recover before a throw; after a throw a new search is possible');
