import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { CONFIG } from '../../js/config.js';

const source = readFileSync(new URL('../../js/online/online-screen.js', import.meta.url), 'utf8');
const searchSource = source.slice(source.indexOf('  function searchQuick('), source.indexOf("  $('btn-quick').addEventListener"));

function setup() {
  const requests = [];
  const timers = new Map();
  const cancelled = [];
  const errors = [];
  const matches = [];
  let sequence = 0;
  const api = {
    profile: { id: 'me' },
    CONFIG,
    online: {
      IS_MOCK: false,
      quickMatch(_profile, handlers) {
        const request = { handlers };
        requests.push(request);
        return () => cancelled.push(request.row?.id);
      },
    },
    setTimeout(callback, delay) {
      const id = ++sequence;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimeout: (id) => timers.delete(id),
    showQuickTimeout: () => assert.fail('Unexpected search timeout'),
  };
  const startSearch = runInNewContext(`let quickGeneration = 0; ${searchSource}; searchQuick`, api);
  return {
    cancelled, errors, matches,
    start() {
      let stop;
      stop = startSearch({
        onError(err) { errors.push(err.message); stop(); },
        onMatched(info) { matches.push(info.id); stop(); },
      });
      return stop;
    },
    nextRetry() {
      const retries = [...timers].filter(([, timer]) => timer.delay === CONFIG.QUICK_MATCH_RETRY_MS);
      assert.equal(retries.length, 1);
      const [[id, { callback }]] = retries;
      timers.delete(id);
      callback();
    },
    hasRetry: () => [...timers.values()].some((timer) => timer.delay === CONFIG.QUICK_MATCH_RETRY_MS),
    respond(index, row) {
      const request = requests[index];
      request.row = row;
      try { request.handlers.onRow(row); }
      catch (err) { request.handlers.onError(err); return; }
      if (row.status === 'playing') request.handlers.onMatched(row);
    },
    // 선수 정보를 읽는 중(onRow 뒤, onMatched 전)에 멈추게 하려고 onRow만 부른다
    rowOnly(index, row) {
      const request = requests[index];
      request.row = row;
      request.handlers.onRow(row);
    },
    fail(index) { requests[index].handlers.onError(new Error('network')); },
  };
}

let test = setup();
test.start();
test.fail(0);
assert.deepEqual(test.errors, ['network']);
assert.equal(test.hasRetry(), false);
console.log('PASS first RPC failure stops search immediately');

test = setup();
test.start();
test.respond(0, { id: 'wait', status: 'waiting' });
test.nextRetry();
test.fail(1);
assert.deepEqual(test.errors, []);
test.nextRetry();
test.respond(2, { id: 'wait', status: 'waiting' });
for (let i = 0; i < CONFIG.QUICK_MATCH_MAX_RETRY_ERRORS; i++) {
  test.nextRetry();
  test.fail(i + 3);
  assert.equal(test.errors.length, Number(i === CONFIG.QUICK_MATCH_MAX_RETRY_ERRORS - 1));
}
assert.deepEqual(test.errors, ['network']);
assert.deepEqual(test.cancelled, ['wait']);
assert.equal(test.hasRetry(), false);
console.log('PASS transient retry error recovers; success resets count; three consecutive retry failures stop');

test = setup();
test.start()();
test.respond(0, { id: 'assigned', status: 'playing' });
assert.deepEqual(test.cancelled, ['assigned']);
assert.deepEqual(test.matches, []);
console.log('PASS cancellation before playing RPC response invokes the retained row cancel handle');

test = setup();
test.start()();
test.start();
test.respond(0, { id: 'shared', status: 'waiting' });
test.respond(1, { id: 'shared', status: 'waiting' });
assert.deepEqual(test.cancelled, []);
test.nextRetry();
test.respond(2, { id: 'matched', status: 'playing' });
assert.deepEqual(test.matches, ['matched']);
assert.deepEqual(test.cancelled, []);
console.log('PASS superseded generation cannot cancel a shared row; success preserves the match');

test = setup();
const stopSearch = test.start();
test.respond(0, { id: 'wait', status: 'waiting' });
test.nextRetry();
test.rowOnly(1, { id: 'started', status: 'playing' });
stopSearch();
assert.deepEqual(test.cancelled, ['wait', 'started']);
assert.deepEqual(test.matches, []);
console.log('PASS cancellation while the started match loads cancels it by match ID');
