// 온라인 기능 — Supabase 구현 (mock-service.js와 같은 함수 모양)
// 로그인: 지금은 익명 로그인(기기마다 자동 계정). 나중에 이메일/카카오 로그인으로 연결할 수 있다.
// 점수(Elo, 승패)는 서버 함수가 계산한다. 앱은 던지기 결과만 보낸다. (supabase/schema.sql)
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { CONFIG } from '../config.js';

export const IS_MOCK = false;

const sb = createClient(CONFIG.SUPABASE_URL, CONFIG.SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true },
});

export const REGIONS = [
  '서울 강남구', '서울 강동구', '서울 강북구', '서울 강서구', '서울 관악구', '서울 광진구', '서울 구로구', '서울 금천구',
  '서울 노원구', '서울 도봉구', '서울 동대문구', '서울 동작구', '서울 마포구', '서울 서대문구', '서울 서초구', '서울 성동구',
  '서울 성북구', '서울 송파구', '서울 양천구', '서울 영등포구', '서울 용산구', '서울 은평구', '서울 종로구', '서울 중구', '서울 중랑구',
  '경기 고양시', '경기 성남시', '경기 수원시', '경기 용인시', '경기 부천시', '경기 안양시', '경기 화성시', '경기 남양주시', '경기 기타',
  '인천', '부산', '대구', '대전', '광주', '울산', '세종', '강원', '충북', '충남', '전북', '전남', '경북', '경남', '제주',
];

// 근처 = 같은 동네(프로필 지역). 위치 좌표는 쓰지 않는다.
export const DISTANCE_LABEL = {};

const ERRORS = {
  NO_PROFILE: '먼저 온라인 닉네임을 정해 주세요.',
  ROOM_NOT_FOUND: '그 코드의 방이 없어요. 코드를 다시 확인해 주세요.',
  INVITE_GONE: '이미 취소된 신청이에요.',
  NOT_YOUR_TURN: '지금은 내 차례가 아니에요.',
  NOT_PLAYING: '이미 끝난 경기예요.',
  MATCH_OVER: '이미 끝난 경기예요.',
  BAD_TARGET: '대결을 신청할 수 없는 상대예요.',
};

function fail(error) {
  const msg = error?.message ?? String(error);
  const code = Object.keys(ERRORS).find((k) => msg.includes(k));
  const err = new Error(code ? ERRORS[code] : msg.includes('anonymous') || msg.includes('Anonymous')
    ? '온라인 로그인이 꺼져 있어요. (Supabase에서 익명 로그인을 켜야 합니다)'
    : `온라인 오류: ${msg}`);
  err.code = code ?? 'UNKNOWN';
  throw err;
}

async function rpc(name, args) {
  await userId();
  const { data, error } = await sb.rpc(name, args);
  if (error) fail(error);
  return data;
}

// ── 로그인 (익명)
let uidPromise = null;
async function userId() {
  if (!uidPromise) {
    uidPromise = (async () => {
      const { data: { session } } = await sb.auth.getSession();
      if (session?.user) return session.user.id;
      const { data, error } = await sb.auth.signInAnonymously();
      if (error) fail(error);
      return data.user.id;
    })().catch((err) => { uidPromise = null; throw err; });
  }
  return uidPromise;
}

// ── 프로필
const toProfile = (r) => r && ({
  id: r.id, nickname: r.nickname, region: r.region, elo: r.elo, wins: r.wins, losses: r.losses, draws: r.draws,
});

export async function getProfile() {
  const uid = await userId();
  const { data, error } = await sb.from('profiles').select('*').eq('id', uid).maybeSingle();
  if (error) fail(error);
  return toProfile(data);
}

export async function saveProfile({ nickname, region }) {
  const uid = await userId();
  const name = nickname.trim();
  const existing = await getProfile();
  const { error } = existing
    ? await sb.from('profiles').update({ nickname: name, region, updated_at: new Date().toISOString() }).eq('id', uid)
    : await sb.from('profiles').insert({ id: uid, nickname: name, region });
  if (error) {
    if (error.code === '23505') {
      const e = new Error('이미 다른 사람이 쓰는 닉네임이에요.');
      e.code = 'NICKNAME_TAKEN';
      throw e;
    }
    fail(error);
  }
  const profile = await getProfile();
  lobbyMe = profile;
  return profile;
}

async function profileById(id) {
  const { data, error } = await sb.from('profiles').select('*').eq('id', id).maybeSingle();
  if (error) fail(error);
  return toProfile(data);
}

// ── 랭킹
export async function getLeaderboard({ scope = 'all', region } = {}) {
  const me = await getProfile().catch(() => null);
  let q = sb.from('profiles').select('*').order('elo', { ascending: false }).order('created_at').limit(50);
  if (scope === 'region') q = q.eq('region', region);
  const { data, error } = await q;
  if (error) fail(error);
  const list = data.map((r, i) => ({ ...toProfile(r), rank: i + 1, me: r.id === me?.id }));
  if (me && !list.some((p) => p.me) && (scope !== 'region' || me.region === region)) {
    let c = sb.from('profiles').select('id', { count: 'exact', head: true }).gt('elo', me.elo);
    if (scope === 'region') c = c.eq('region', region);
    const { count } = await c;
    list.push({ ...me, rank: (count ?? 0) + 1, me: true, outside: true });
  }
  return list;
}

export async function getRegionChampions() {
  const me = await getProfile().catch(() => null);
  if (!me?.region) return [];
  const [top] = await getLeaderboard({ scope: 'region', region: me.region });
  return top ? [top] : [];
}

// ── 경기 정보
async function toMatchInfo(row, me) {
  const oppId = row.player_a === me.id ? row.player_b : row.player_a;
  const opponent = await profileById(oppId);
  return { id: row.id, me, opponent, firstId: row.first_player, roomCode: row.room_code };
}

// 대기 중인 경기가 시작(playing)되거나 취소(aborted)될 때까지 기다린다.
function watchMatch(matchId, { onPlaying, onAborted }) {
  let done = false;
  const ch = sb.channel(`wait:${matchId}`)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${matchId}` }, ({ new: row }) => {
      if (done) return;
      if (row.status === 'playing') { done = true; onPlaying(row); stop(); }
      if (row.status === 'aborted') { done = true; onAborted?.(row); stop(); }
    })
    .subscribe(async (status) => {
      // 구독 전에 이미 바뀌었을 수 있으니 한 번 확인
      if (status !== 'SUBSCRIBED' || done) return;
      const { data } = await sb.from('matches').select('*').eq('id', matchId).maybeSingle();
      if (!data || done) return;
      if (data.status === 'playing') { done = true; onPlaying(data); stop(); }
      if (data.status === 'aborted') { done = true; onAborted?.(data); stop(); }
    });
  function stop() { sb.removeChannel(ch); }
  return () => { done = true; stop(); };
}

// 각 매칭 함수는 취소 함수를 돌려준다.
function waitFor(startRpc, me, { onMatched, onAborted, onRow, onError }) {
  let cancelled = false;
  let matchId = null;
  let unwatch = null;
  (async () => {
    try {
      const row = await startRpc();
      if (cancelled) { if (row.status === 'waiting') rpc('cancel_match', { p_match: row.id }); return; }
      matchId = row.id;
      onRow?.(row);
      if (row.status === 'playing') return onMatched(await toMatchInfo(row, me));
      unwatch = watchMatch(row.id, {
        onPlaying: async (r) => { if (!cancelled) onMatched(await toMatchInfo(r, me)); },
        onAborted: () => { if (!cancelled) onAborted?.(); },
      });
    } catch (err) {
      if (!cancelled) onError?.(err);
    }
  })();
  return () => {
    cancelled = true;
    unwatch?.();
    if (matchId) rpc('cancel_match', { p_match: matchId }).catch(() => {});
  };
}

export function quickMatch(me, handlers) {
  return waitFor(() => rpc('quick_match'), me, handlers);
}

export function createRoom(me, { onCode, ...handlers }) {
  return waitFor(() => rpc('create_room'), me, { ...handlers, onRow: (row) => onCode(row.room_code) });
}

export async function joinRoom(me, code) {
  if (!/^\d{4}$/.test(code)) throw new Error('방 코드는 숫자 4자리예요.');
  const row = await rpc('join_room', { p_code: code });
  return toMatchInfo(row, me);
}

export function challenge(me, player, { onMatched, onDeclined, onError }) {
  return waitFor(() => rpc('challenge', { p_target: player.id }), me, { onMatched, onAborted: onDeclined, onError });
}

// ── 받은 대결 신청
let inviteChannel = null;
export async function listenInvites(onInvite) {
  const uid = await userId();
  if (inviteChannel) sb.removeChannel(inviteChannel);
  inviteChannel = sb.channel(`invites:${uid}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'matches', filter: `player_b=eq.${uid}` }, async ({ new: row }) => {
      if (row.kind !== 'invite' || row.status !== 'waiting') return;
      const from = await profileById(row.player_a);
      if (from) onInvite({ matchId: row.id, from });
    })
    .subscribe();
}

export async function respondInvite(me, matchId, accept) {
  const row = await rpc('respond_invite', { p_match: matchId, p_accept: accept });
  return accept ? toMatchInfo(row, me) : null;
}

// ── 동네 대기자 (Realtime presence)
let lobby = null;
let lobbyMe = null;
let lobbyState = { visible: true, status: 'waiting' };

async function ensureLobby() {
  if (lobby) return lobby;
  const uid = await userId();
  lobby = sb.channel('lobby', { config: { presence: { key: uid } } });
  await new Promise((resolve) => lobby.subscribe((s) => { if (s === 'SUBSCRIBED') resolve(); }));
  await trackLobby();
  return lobby;
}

async function trackLobby() {
  if (!lobby) return;
  if (!lobbyMe || !lobbyState.visible) return lobby.untrack();
  const { id, nickname, elo, region } = lobbyMe;
  return lobby.track({ id, nickname, elo, region, status: lobbyState.status });
}

export async function joinLobby(profile, visible = true) {
  lobbyMe = profile;
  lobbyState.visible = visible;
  await ensureLobby();
  await trackLobby();
}

export async function setLobbyStatus(status) {
  lobbyState.status = status;
  await trackLobby();
}

export async function findNearby() {
  const me = await getProfile();
  await joinLobby(me, lobbyState.visible);
  await new Promise((r) => setTimeout(r, 500)); // presence 동기화 대기
  const seen = new Map();
  for (const metas of Object.values(lobby.presenceState())) {
    const p = metas[metas.length - 1];
    if (p && p.id !== me.id) seen.set(p.id, p);
  }
  return [...seen.values()]
    .filter((p) => p.region === me.region)
    .map((p) => ({ ...p, distance: null }))
    .sort((a, b) => (a.status === 'waiting' ? 0 : 1) - (b.status === 'waiting' ? 0 : 1) || Math.abs(a.elo - me.elo) - Math.abs(b.elo - me.elo));
}

// ── 경기 중: 상대 던지기 받기
const live = new Map(); // matchId → { channel, queue, waiters, seen, finishedRow, onState }

function openLive(info) {
  if (live.has(info.id)) return live.get(info.id);
  const st = { queue: [], waiter: null, seen: new Set(), finishedRow: null, onState: null };
  const push = (t) => {
    if (t.player_id === info.me.id || st.seen.has(t.seq)) return;
    st.seen.add(t.seq);
    st.queue.push(t);
    st.queue.sort((a, b) => a.seq - b.seq);
    flush();
  };
  const flush = () => {
    if (!st.waiter) return;
    if (st.queue.length) { const w = st.waiter; st.waiter = null; w.resolve(st.queue.shift()); }
    else if (st.finishedRow) { const w = st.waiter; st.waiter = null; w.reject(Object.assign(new Error('MATCH_FINISHED'), { code: 'MATCH_FINISHED', row: st.finishedRow })); }
  };
  st.flush = flush;
  st.channel = sb.channel(`match:${info.id}`)
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'throws', filter: `match_id=eq.${info.id}` }, ({ new: t }) => push(t))
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${info.id}` }, ({ new: row }) => {
      if (row.status === 'finished') { st.finishedRow = row; flush(); }
    })
    .on('broadcast', { event: 'state' }, ({ payload }) => {
      if (payload?.from !== info.me.id) st.onState?.(payload.state);
    })
    .subscribe(async (s) => {
      if (s !== 'SUBSCRIBED') return;
      // 구독 전에 들어온 던지기 따라잡기
      const { data } = await sb.from('throws').select('*').eq('match_id', info.id).order('seq');
      for (const t of data ?? []) push(t);
    });
  live.set(info.id, st);
  return st;
}

function closeLive(matchId) {
  const st = live.get(matchId);
  if (!st) return;
  sb.removeChannel(st.channel);
  live.delete(matchId);
}

// 내 상태를 상대에게 알린다: 'ready' | 'throwing' | 'judging'
export async function notifyState(info, state) {
  const st = openLive(info);
  st.channel.send({ type: 'broadcast', event: 'state', payload: { from: info.me.id, state } });
}

const STATE_TEXT = { ready: '준비 중', throwing: '던지는 중', judging: '판정 확인 중' };

// 상대 던지기를 기다린다. 상대가 기권하면 code=MATCH_FINISHED 로 reject.
export function waitOpponentThrow(info, { onProgress, signal }) {
  const st = openLive(info);
  st.onState = (s) => onProgress?.(`${info.opponent.nickname}님이 ${STATE_TEXT[s] ?? '준비 중'}…`);
  return new Promise((resolve, reject) => {
    st.waiter = {
      resolve: (t) => resolve({ success: t.success }),
      reject,
    };
    signal?.addEventListener('abort', () => {
      if (st.waiter) { st.waiter = null; reject(new DOMException('aborted', 'AbortError')); }
    });
    st.flush();
  });
}

export async function sendThrow(info, { success, aiVerdict, bestScore }) {
  openLive(info);
  await rpc('record_throw', {
    p_match: info.id, p_success: success, p_ai: aiVerdict, p_score: Number(bestScore.toFixed(3)),
  });
}

// 경기 끝: 서버가 결과·Elo를 계산한다.
// 반환: { outcome: 'win'|'loss'|'draw', eloBefore, eloAfter, rated, forfeitBy, profile }
export async function reportResult(info) {
  const row = await rpc('finish_match', { p_match: info.id });
  closeLive(info.id);
  return resultFromRow(info, row);
}

export async function forfeit(info) {
  const row = await rpc('forfeit_match', { p_match: info.id });
  closeLive(info.id);
  return resultFromRow(info, row);
}

async function resultFromRow(info, row) {
  const isA = row.player_a === info.me.id;
  const outcome = row.draw ? 'draw' : row.winner === info.me.id ? 'win' : 'loss';
  const profile = await getProfile();
  lobbyMe = profile;
  return {
    outcome,
    eloBefore: isA ? row.elo_a_before : row.elo_b_before,
    eloAfter: isA ? row.elo_a_after : row.elo_b_after,
    rated: row.rated,
    forfeitBy: row.forfeit_by,
    profile,
  };
}
