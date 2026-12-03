import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const packageDir = process.argv[2];
if (!packageDir) throw new Error('Usage: node tools/skill-match/test-postgres.mjs <path-to-pglite-package>');
const load = (file) => import(pathToFileURL(resolve(packageDir, 'dist', file)).href);
const { PGlite } = await load('index.js');
const { pgcrypto } = await load('contrib/pgcrypto.js');
const db = new PGlite({ extensions: { pgcrypto } });
const read = (file) => readFileSync(new URL(`../../supabase/${file}`, import.meta.url), 'utf8');

try {
  await db.exec(`
    create role anon; create role authenticated;
    create schema auth;
    create table auth.users (id uuid primary key);
    create function auth.uid() returns uuid language sql stable as
      $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
    create publication supabase_realtime;
  `);
  for (const migration of ['schema.sql', '002_friends.sql', '004_skill_match.sql', '004_skill_match.sql']) {
    await db.exec(read(migration));
  }
  console.log('PASS schema → 002 → 004 → 004');

  async function one(sql, params = []) {
    return (await db.query(sql, params)).rows[0];
  }
  let sequence = 0;
  async function player(elo) {
    const { id } = await one('insert into auth.users values (gen_random_uuid()) returning id');
    await db.query('insert into profiles (id, nickname, elo) values ($1, $2, $3)', [id, `player ${++sequence}`, elo]);
    return id;
  }
  async function as(uid, sql, params = []) {
    await db.query("select set_config('test.uid', $1, false)", [uid]);
    await db.exec('set role authenticated');
    try { return await one(sql, params); }
    finally { await db.exec('reset role'); }
  }
  const quick = (uid) => as(uid, 'select * from quick_match()');
  const cancel = (uid, id) => as(uid, 'select cancel_match($1)', [id]);
  const row = (id) => one('select * from matches where id = $1', [id]);
  const age = (id, seconds, silentSeconds = 0) => db.query(
    `update matches set created_at = clock_timestamp() - $2 * interval '1 second',
      quick_seen_at = clock_timestamp() - $3 * interval '1 second' where id = $1`,
    [id, seconds, silentSeconds],
  );
  async function scenario(label, run) {
    await db.exec('delete from throws; delete from matches;');
    await run();
    console.log(`PASS ${label}`);
  }

  await scenario('1000 vs 1050 immediately; both parties can recover a response lost before the first throw', async () => {
    const a = await player(1000), b = await player(1050);
    const waiting = await quick(a);
    const playing = await quick(b);
    assert.equal(playing.id, waiting.id);
    assert.equal(playing.status, 'playing');
    assert.equal((await quick(a)).id, playing.id);
    assert.equal((await quick(b)).id, playing.id);
    assert.equal((await one('select count(*)::int as count from matches')).count, 1);
  });

  await scenario('1000 vs 1400 waits at first and at 29.5s; 30s matches; retry preserves row and creation time', async () => {
    const a = await player(1000), b = await player(1400);
    const waiting = await quick(a);
    const other = await quick(b);
    assert.equal(other.status, 'waiting');
    await age(waiting.id, 29.5);
    const stillWaiting = await quick(b);
    assert.equal(stillWaiting.id, other.id);
    assert.deepEqual(stillWaiting.created_at, other.created_at);
    await age(waiting.id, 30.05);
    assert.equal((await quick(b)).id, waiting.id);
    assert.equal((await row(other.id)).status, 'aborted');
  });

  await scenario('nearest Elo wins among three eligible candidates; old queue age breaks an Elo tie', async () => {
    const a = await player(810), b = await player(1050), c = await player(1170);
    const first = await quick(a), closest = await quick(b), third = await quick(c);
    await age(first.id, 19);
    await age(closest.id, 13);
    await age(third.id, 12);
    assert.equal((await quick(await player(1000))).id, closest.id);
    await db.exec('delete from matches');
    const older = await quick(await player(900)), newer = await quick(await player(1100));
    await age(older.id, 9);
    await age(newer.id, 5);
    assert.equal((await quick(await player(1000))).id, older.id);
  });

  await scenario('60s is unlimited with heartbeat; 10-minute-old rows are excluded even if recently seen', async () => {
    const a = await player(1000), b = await player(3000);
    const original = await quick(a);
    await age(original.id, 59.5);
    assert.equal((await quick(b)).status, 'waiting');
    await age(original.id, 60.05);
    assert.equal((await quick(b)).id, original.id);
    await db.exec('delete from matches');
    const expired = await quick(a);
    await age(expired.id, 601);
    assert.equal((await quick(await player(1050))).status, 'waiting');
    assert.equal((await row(expired.id)).status, 'waiting');
  });

  await scenario('15s stale heartbeat is excluded; retry refreshes the same row without resetting search age', async () => {
    const a = await player(1000), b = await player(1200), c = await player(1200);
    const original = await quick(a);
    await age(original.id, 25, 15);
    const before = await row(original.id);
    const probe = await quick(b);
    assert.equal(probe.status, 'waiting');
    await cancel(b, probe.id);
    const refreshed = await quick(a);
    assert.equal(refreshed.id, original.id);
    assert.deepEqual(refreshed.created_at, before.created_at);
    assert.ok(refreshed.quick_seen_at > before.quick_seen_at);
    const bRow = await quick(b);
    assert.equal(bRow.id, original.id);
    assert.equal((await quick(c)).status, 'waiting');
  });

  await scenario('cancel waiting; either participant can cancel a first-throw race with no result or Elo change', async () => {
    const a = await player(1000), b = await player(1050), stranger = await player(1000);
    const waiting = await quick(a);
    await cancel(stranger, waiting.id);
    assert.equal((await row(waiting.id)).status, 'waiting');
    await cancel(a, waiting.id);
    assert.equal((await row(waiting.id)).status, 'aborted');
    for (const uid of [a, b]) {
      const current = await quick(a);
      await quick(b);
      await cancel(stranger, current.id);
      assert.equal((await row(current.id)).status, 'playing');
      await cancel(uid, current.id);
      const aborted = await row(current.id);
      assert.equal(aborted.status, 'aborted');
      assert.equal(aborted.winner, null);
      assert.equal(aborted.rated, null);
      await assert.rejects(as(a, 'select finish_match($1)', [current.id]), /NOT_PLAYING/);
      await assert.rejects(as(b, 'select forfeit_match($1)', [current.id]), /NOT_PLAYING/);
    }
    assert.deepEqual(await one('select elo, wins, losses from profiles where id = $1', [a]),
      { elo: 1000, wins: 0, losses: 0 });
    assert.deepEqual(await one('select elo, wins, losses from profiles where id = $1', [b]),
      { elo: 1050, wins: 0, losses: 0 });
  });

  await scenario('first throw blocks cancellation; old empty assignment is replaced without affecting ratings', async () => {
    const a = await player(1000), b = await player(1050);
    const waiting = await quick(a);
    const playing = await quick(b);
    await db.query("insert into throws (match_id, seq, player_id, success, ai_verdict) values ($1, 1, $2, false, 'fail')",
      [playing.id, playing.first_player]);
    await cancel(a, waiting.id);
    assert.equal((await row(waiting.id)).status, 'playing');
    assert.equal((await quick(b)).status, 'waiting');
    await db.exec('delete from matches');
    const original = await quick(a);
    await quick(b);
    await db.query("update matches set started_at = clock_timestamp() - interval '31 seconds' where id = $1", [original.id]);
    assert.equal((await quick(b)).status, 'waiting');
    assert.equal((await row(original.id)).status, 'aborted');
  });

  await scenario('late quick RPC preserves a room and invite; room playing keeps original cancellation behavior', async () => {
    const a = await player(1000), b = await player(1050);
    const room = await as(a, 'select * from create_room()');
    await quick(a);
    assert.equal((await row(room.id)).status, 'waiting');
    await as(b, 'select * from join_room($1)', [room.room_code]);
    await cancel(a, room.id);
    assert.equal((await row(room.id)).status, 'playing');
    const invite = await as(a, 'select * from challenge($1, false)', [b]);
    await quick(a);
    assert.equal((await row(invite.id)).status, 'waiting');
    await cancel(a, invite.id);
    assert.equal((await row(invite.id)).status, 'aborted');
  });

  await scenario('wait row reused after an RPC response is lost; a stale callback must leave it in the queue', async () => {
    const a = await player(1000);
    const dropped = await quick(a);
    const retry = await quick(a);
    assert.equal(retry.id, dropped.id);
    assert.deepEqual(retry.created_at, dropped.created_at);
    assert.equal((await quick(await player(1050))).id, retry.id);
  });

  const grants = await one(`select
    has_function_privilege('authenticated', 'quick_match()', 'execute') as logged_in,
    has_function_privilege('anon', 'quick_match()', 'execute') as anonymous,
    has_function_privilege('anon', 'cancel_match(uuid)', 'execute') as cancel_anonymous`);
  assert.deepEqual(grants, { logged_in: true, anonymous: false, cancel_anonymous: false });
  await assert.rejects(as('', 'select * from quick_match()'), /NOT_SIGNED_IN/);
  console.log('PASS RPC privileges and unauthenticated rejection');
} finally {
  await db.close();
}
