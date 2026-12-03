// 온라인 기능 — Supabase 구현 (mock-service.js와 같은 함수 모양)
// 로그인: 지금은 익명 로그인(기기마다 자동 계정). 나중에 이메일/카카오 로그인으로 연결할 수 있다.
// 점수(Elo, 승패)는 서버 함수가 계산한다. 앱은 던지기 결과만 보낸다. (supabase/schema.sql)
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm';
import { CONFIG } from '../config.js';
import {
  normalizeUniversity, universityError, universityChange, lockedError, kstWeekStart,
  UNIVERSITY_TOP_N, UNIVERSITY_MIN_MEMBERS, UNIVERSITY_MIN_OPPONENTS,
} from '../university.js';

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
  NOT_FRIEND: '친구끼리만 친선전을 할 수 있어요.',
  USER_NOT_FOUND: '그 닉네임을 쓰는 사람이 없어요.',
  SELF_FRIEND: '나 자신은 친구로 추가할 수 없어요.',
  BAD_UNIVERSITY: '대학교 이름을 확인해 주세요. (대학교만, 두 글자 이상)',
  NO_UNIVERSITY: '대학교를 정하면 이 점수가 우리 대학에 들어가요.',
  TOO_FAST: '조금 전에 이미 보냈어요. 잠시 뒤에 다시 해 주세요.',
  DAILY_LIMIT: '오늘은 대학 점수를 더 보낼 수 없어요. (하루 10판) 내일 다시 도전해요!',
  BAD_THROWS: '도전 기록이 올바르지 않아 보내지 못했어요.',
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
  university: r.university ?? '', universityLast: r.university_last ?? '', universityChangedAt: r.university_changed_at ?? null,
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

// ── 대학교 랭킹 (supabase/005_university.sql, 006_university_challenge.sql)
const RANK_ARGS = {
  p_top: UNIVERSITY_TOP_N, p_min: UNIVERSITY_MIN_MEMBERS, p_limit: 500, p_all: true, p_min_opp: UNIVERSITY_MIN_OPPONENTS,
};

// 내 대학교 정하기. 빈 문자열이면 지운다. 반환: 갱신된 프로필
// 7일 잠금이면 code=UNIVERSITY_LOCKED, daysLeft
export async function setUniversity(name) {
  const v = normalizeUniversity(name);
  const msg = universityError(v);
  if (msg) throw Object.assign(new Error(msg), { code: 'BAD_UNIVERSITY' });
  const change = universityChange(await getProfile(), v);
  if (!change.ok) throw lockedError(change.daysLeft);
  await userId();
  const { error } = await sb.rpc('set_university', { p_name: v });
  if (error) {
    const locked = /UNIVERSITY_LOCKED:(\d+)/.exec(error.message ?? '');
    if (locked) throw lockedError(Number(locked[1]));
    fail(error);
  }
  const profile = await getProfile();
  lobbyMe = profile;
  return profile;
}

const toUniv = (r, mine) => ({
  rank: r.rank, university: r.university, members: r.members, active: r.active, score: r.score,
  topNickname: r.top_nickname, topElo: r.top_elo, mine: r.university === mine,
});

// 한 대학의 학생들 (Elo 순, 서로 다른 상대 수 포함)
async function universityMembers(name) {
  const rows = await rpc('university_members', { p_university: name, p_min_opp: UNIVERSITY_MIN_OPPONENTS });
  return (rows ?? []).map((r) => ({ ...toProfile(r), opponents: r.opponents, active: r.active }));
}

// 대학 대항 랭킹.
// 반환: { list: [{ rank, university, members, active, score, topNickname, topElo, mine }] (순위에 오른 대학만),
//         mine: { university, members, active, rank|null, score|null } | null, topN, minMembers }
export async function getUniversityLeaderboard() {
  const me = await getProfile().catch(() => null);
  const rows = await rpc('university_ranking', RANK_ARGS);
  const all = (rows ?? []).map((r) => toUniv(r, me?.university));
  const list = all.filter((u) => u.rank != null);
  let mine = null;
  if (me?.university) {
    const found = all.find((u) => u.mine);
    if (found) mine = { university: found.university, members: found.members, active: found.active, rank: found.rank, score: found.score };
    else {
      const ms = await universityMembers(me.university);
      mine = { university: me.university, members: ms.length, active: ms.filter((p) => p.active).length, rank: null, score: null };
    }
  }
  return { list, mine, topN: UNIVERSITY_TOP_N, minMembers: UNIVERSITY_MIN_MEMBERS };
}

// 한 대학 안의 순위 (집계에 들어가는 학생만 순위).
// 반환: { university, members, active, list: [{ rank, ...profile, opponents, me }],
//         mine: { ...profile, rank|null, active, opponents, outside } | null }
export async function getUniversityRanking({ university } = {}) {
  const me = await getProfile().catch(() => null);
  const name = university ?? me?.university;
  if (!name) return { university: '', members: 0, active: 0, list: [], mine: null };
  const people = await universityMembers(name);
  const list = people.filter((p) => p.active).map((p, i) => ({ ...p, rank: i + 1, me: p.id === me?.id }));
  let mine = list.find((p) => p.me) ?? null;
  if (mine) mine = { ...mine, outside: false };
  else if (me && me.university === name) {
    const row = people.find((p) => p.id === me.id);
    mine = { ...me, opponents: row?.opponents ?? 0, rank: null, me: true, active: false, outside: true };
  }
  return { university: name, members: people.length, active: list.length, list, mine };
}

// 이미 등록된 대학교 이름 (입력 자동완성. 같은 대학이 여러 이름으로 갈라지지 않게)
export async function listUniversities() {
  const rows = await rpc('university_ranking', RANK_ARGS);
  return (rows ?? []).map((r) => r.university).sort((a, b) => a.localeCompare(b, 'ko'));
}

// ── 🎯 이번 주 도전 (혼자 도전 → 대학 점수)
// throws: [{ ai, confirmed, score }] 10개. 반환: { points, rawPoints, weekPoints, university, capped }
export async function submitChallenge(throws) {
  const rows = await rpc('submit_challenge', { p_throws: throws });
  const r = rows?.[0];
  return r && { points: r.points, rawPoints: r.raw_points, weekPoints: r.week_points, university: r.university, capped: r.capped };
}

// 이번 주 대학별 도전 점수. 반환: { list: [{ rank, university, points, contributors, mine }], mine: {...}|null, weekStart }
export async function getChallengeLeaderboard() {
  const me = await getProfile().catch(() => null);
  const rows = await rpc('challenge_ranking', { p_limit: 100 });
  const list = (rows ?? []).map((r) => ({ ...r, mine: r.university === me?.university }));
  const found = list.find((u) => u.mine);
  const mine = me?.university ? (found ?? { university: me.university, points: 0, contributors: 0, rank: null }) : null;
  return { list, mine, weekStart: kstWeekStart() };
}

// 이번 주 한 대학 안의 기여 순위. 반환: { university, list: [{ rank, nickname, points, me }] }
export async function getChallengeContributors({ university } = {}) {
  const me = await getProfile().catch(() => null);
  const name = university ?? me?.university;
  if (!name) return { university: '', list: [] };
  const rows = await rpc('challenge_contributors', { p_university: name });
  return { university: name, list: (rows ?? []).map((r) => ({ rank: r.rank, nickname: r.nickname, points: r.points, me: r.is_me })) };
}

// ── 경기 정보
async function toMatchInfo(row, me) {
  const oppId = row.player_a === me.id ? row.player_b : row.player_a;
  const opponent = await profileById(oppId);
  return { id: row.id, me, opponent, firstId: row.first_player, roomCode: row.room_code, friendly: Boolean(row.friendly) };
}

// 대기 중인 경기가 시작(playing)되거나 취소(aborted)될 때까지 기다린다.
// 실시간 알림은 놓칠 수 있으므로(모바일 네트워크 등) DB를 주기적으로 확인하는 것을 기본으로 하고,
// 상대가 보낸 브로드캐스트 신호를 받으면 바로 다시 확인한다.
const POLL_MS = 2500;

// 경기 채널 신호: 상태가 바뀌었으니 DB를 다시 보라는 뜻 (내용은 DB가 기준)
function poke(topic, event, payload = {}) {
  // 이미 열어 둔 같은 채널이 있으면 그걸로 보낸다 (같은 이름 채널을 새로 만들었다 지우면 기존 구독이 끊길 수 있음)
  const existing = sb.getChannels().find((c) => c.topic === `realtime:${topic}`);
  if (existing) return existing.send({ type: 'broadcast', event, payload });
  // 구독하지 않은 채널은 HTTP로 보낸다
  const ch = sb.channel(topic);
  return ch.httpSend(event, payload).finally(() => sb.removeChannel(ch));
}

function watchMatch(matchId, { onPlaying, onAborted }) {
  let done = false;
  async function check() {
    if (done) return;
    const { data } = await sb.from('matches').select('*').eq('id', matchId).maybeSingle();
    if (!data || done) return;
    if (data.status === 'playing') { done = true; stop(); onPlaying(data); }
    else if (data.status === 'aborted') { done = true; stop(); onAborted?.(data); }
  }
  const ch = sb.channel(`match:${matchId}`)
    .on('broadcast', { event: 'changed' }, check)
    .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'matches', filter: `id=eq.${matchId}` }, check)
    .subscribe((s) => { if (s === 'SUBSCRIBED') check(); });
  const timer = setInterval(check, POLL_MS);
  function stop() { clearInterval(timer); sb.removeChannel(ch); }
  return () => { done = true; stop(); };
}

// 각 매칭 함수는 취소 함수를 돌려준다.
function waitFor(startRpc, me, { onMatched, onAborted, onRow, onError, afterStart }) {
  let cancelled = false;
  let matchId = null;
  let unwatch = null;
  // 시작된 경기를 넘긴다. 선수 정보를 읽는 동안에도 matchId를 들고 있어서,
  // 그 사이 취소하면 경기 ID로 취소된다(서버는 던지기 전 빠른 매칭만 취소 허용).
  async function deliver(row) {
    matchId = row.id;
    const info = await toMatchInfo(row, me);
    if (cancelled) return;
    matchId = null; // 화면에 넘긴 뒤로는 취소하지 않는다 (기권으로 처리)
    onMatched(info);
  }
  (async () => {
    try {
      const row = await startRpc();
      if (cancelled) { if (row.status === 'waiting') rpc('cancel_match', { p_match: row.id }); return; }
      matchId = row.id;
      onRow?.(row);
      if (row.status === 'playing') {
        poke(`match:${row.id}`, 'changed').catch(() => {}); // 기다리던 상대에게 알림
        return await deliver(row);
      }
      afterStart?.(row);
      unwatch = watchMatch(row.id, {
        onPlaying: (r) => deliver(r).catch((err) => { if (!cancelled) onError?.(err); }),
        onAborted: () => { if (!cancelled) onAborted?.(); },
      });
    } catch (err) {
      if (!cancelled) onError?.(err);
    }
  })();
  return () => {
    cancelled = true;
    unwatch?.();
    if (matchId) cancelMatch(matchId).catch(() => {});
  };
}

// 경기 ID로 취소: 대기 중인 내 경기, 또는 아무도 던지기 전의 빠른 매칭 경기. 그 밖에는 서버가 무시한다.
export async function cancelMatch(matchId) {
  await rpc('cancel_match', { p_match: matchId });
  await poke(`match:${matchId}`, 'changed').catch(() => {});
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
  poke(`match:${row.id}`, 'changed').catch(() => {});
  return toMatchInfo(row, me);
}

export function challenge(me, player, { onMatched, onDeclined, onError, friendly = false }) {
  return waitFor(() => rpc('challenge', { p_target: player.id, p_friendly: friendly }), me, {
    onMatched, onAborted: onDeclined, onError,
    afterStart: () => poke(`user:${player.id}`, 'invite').catch(() => {}), // 상대 폰에 바로 알림
  });
}

// ── 받은 대결 신청
let inviteChannel = null;
let inviteTimer = null;
const seenInvites = new Set();
export async function listenInvites(onInvite) {
  const uid = await userId();
  async function check() {
    if (document.hidden) return;
    const since = new Date(Date.now() - 2 * 60 * 1000).toISOString();
    const { data } = await sb.from('matches').select('*')
      .eq('player_b', uid).eq('kind', 'invite').eq('status', 'waiting').gt('created_at', since);
    for (const row of data ?? []) {
      if (seenInvites.has(row.id)) continue;
      seenInvites.add(row.id);
      const from = await profileById(row.player_a);
      if (from) onInvite({ matchId: row.id, from, friendly: Boolean(row.friendly) });
    }
  }
  if (inviteChannel) sb.removeChannel(inviteChannel);
  clearInterval(inviteTimer);
  inviteChannel = sb.channel(`user:${uid}`)
    .on('broadcast', { event: 'invite' }, check)
    .on('broadcast', { event: 'friend' }, () => friendListener?.())
    .subscribe((s) => { if (s === 'SUBSCRIBED') check(); });
  inviteTimer = setInterval(check, 5000);
}

export async function respondInvite(me, matchId, accept) {
  const row = await rpc('respond_invite', { p_match: matchId, p_accept: accept });
  poke(`match:${matchId}`, 'changed').catch(() => {});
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
  const st = { queue: [], waiter: null, seen: new Set(), finishedRow: null, abortedRow: null, onState: null };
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
    else if (st.abortedRow) { const w = st.waiter; st.waiter = null; w.reject(Object.assign(new Error('MATCH_ABORTED'), { code: 'MATCH_ABORTED', row: st.abortedRow })); }
  };
  st.flush = flush;

  // DB에서 새 던지기와 경기 상태를 읽는다 (기준은 항상 DB)
  let syncing = false;
  async function sync() {
    if (syncing) return;
    syncing = true;
    try {
      const maxSeq = Math.max(0, ...st.seen);
      const { data: throws } = await sb.from('throws').select('*').eq('match_id', info.id).gt('seq', maxSeq).order('seq');
      for (const t of throws ?? []) {
        if (t.player_id === info.me.id) st.seen.add(t.seq);
        else push(t);
      }
      const { data: row } = await sb.from('matches').select('*').eq('id', info.id).maybeSingle();
      if (row?.status === 'finished') { st.finishedRow = row; flush(); }
      else if (row?.status === 'aborted') {
        // 시작 직후 상대가 취소함 (무효). 다시 기다리면 새로 열어 다시 확인하므로 여기서 닫는다.
        st.abortedRow = row;
        flush();
        closeLive(info.id);
      }
    } finally {
      syncing = false;
    }
  }
  st.sync = sync;

  st.channel = sb.channel(`match:${info.id}`)
    .on('broadcast', { event: 'changed' }, () => sync())
    .on('broadcast', { event: 'state' }, ({ payload }) => {
      if (payload?.from !== info.me.id) st.onState?.(payload.state);
    })
    .on('broadcast', { event: 'rtc' }, ({ payload }) => {
      if (payload?.from !== info.me.id) st.onRtc?.(payload.msg);
    })
    .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'throws', filter: `match_id=eq.${info.id}` }, () => sync())
    .subscribe((s) => { if (s === 'SUBSCRIBED') sync(); });
  // 상대를 기다리는 동안에는 주기적으로 확인 (신호를 놓쳐도 진행되게)
  st.timer = setInterval(() => { if (st.waiter) sync(); }, POLL_MS);
  live.set(info.id, st);
  return st;
}

function closeLive(matchId) {
  const st = live.get(matchId);
  if (!st) return;
  clearInterval(st.timer);
  sb.removeChannel(st.channel);
  live.delete(matchId);
}

// 내 상태를 상대에게 알린다: 'ready' | 'throwing' | 'judging'
export async function notifyState(info, state) {
  const st = openLive(info);
  st.channel.send({ type: 'broadcast', event: 'state', payload: { from: info.me.id, state } });
}

const STATE_TEXT = { ready: '준비 중', throwing: '던지는 중', judging: '판정 확인 중' };

// 상대 던지기를 기다린다. 상대가 기권하면 code=MATCH_FINISHED, 경기가 취소(무효)되면 code=MATCH_ABORTED 로 reject.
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
  const st = openLive(info);
  const seq = await rpc('record_throw', {
    p_match: info.id, p_success: success, p_ai: aiVerdict, p_score: Number(bestScore.toFixed(3)),
  });
  st.seen.add(seq);
  st.channel.send({ type: 'broadcast', event: 'changed', payload: {} }); // 상대에게 바로 알림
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
  await poke(`match:${info.id}`, 'changed').catch(() => {});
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
    friendly: Boolean(row.friendly),
    forfeitBy: row.forfeit_by,
    profile,
  };
}

// ── 친구
// 반환: { friends: [{ id, nickname, elo, region, online, status, record: { w, l, d } }], incoming: [...], outgoing: [...] }
export async function listFriends() {
  const uid = await userId();
  const { data: rows, error } = await sb.from('friendships').select('*');
  if (error) fail(error);
  const otherId = (r) => (r.requester === uid ? r.addressee : r.requester);
  const ids = [...new Set(rows.map(otherId))];
  const people = new Map();
  if (ids.length) {
    const { data: ps } = await sb.from('profiles').select('*').in('id', ids);
    for (const p of ps ?? []) people.set(p.id, toProfile(p));
  }

  // 접속 상태 (동네 대기 목록과 같은 presence)
  const online = new Map();
  try {
    const me = await getProfile();
    if (me) await joinLobby(me, lobbyState.visible);
    for (const metas of Object.values(lobby?.presenceState() ?? {})) {
      const p = metas[metas.length - 1];
      if (p) online.set(p.id, p.status);
    }
  } catch { /* 접속 상태 없이 진행 */ }

  // 상대 전적 (끝난 경기)
  const record = new Map(ids.map((id) => [id, { w: 0, l: 0, d: 0 }]));
  if (ids.length) {
    const { data: ms } = await sb.from('matches').select('player_a,player_b,winner,draw')
      .eq('status', 'finished').order('finished_at', { ascending: false }).limit(500);
    for (const m of ms ?? []) {
      const opp = m.player_a === uid ? m.player_b : m.player_a;
      const r = record.get(opp);
      if (!r) continue;
      if (m.draw) r.d++; else if (m.winner === uid) r.w++; else r.l++;
    }
  }

  const view = (r) => {
    const p = people.get(otherId(r));
    return p && { ...p, online: online.has(p.id), status: online.get(p.id) ?? 'offline', record: record.get(p.id) };
  };
  const friends = rows.filter((r) => r.status === 'accepted').map(view).filter(Boolean)
    .sort((a, b) => Number(b.online) - Number(a.online) || b.elo - a.elo);
  const incoming = rows.filter((r) => r.status === 'pending' && r.addressee === uid).map(view).filter(Boolean);
  const outgoing = rows.filter((r) => r.status === 'pending' && r.requester === uid).map(view).filter(Boolean);
  return { friends, incoming, outgoing };
}

export async function requestFriend(nickname) {
  const status = await rpc('request_friend', { p_nickname: nickname });
  const { data: target } = await sb.from('profiles').select('id').ilike('nickname', nickname.trim()).maybeSingle();
  if (target) poke(`user:${target.id}`, 'friend').catch(() => {});
  return status;
}

export async function respondFriend(requesterId, accept) {
  await rpc('respond_friend', { p_requester: requesterId, p_accept: accept });
  poke(`user:${requesterId}`, 'friend').catch(() => {});
}

export async function removeFriend(otherId) {
  await rpc('remove_friend', { p_other: otherId });
}

// 받은 친구 신청 수 (홈 배지)
export async function countFriendRequests() {
  const uid = await userId();
  const { count } = await sb.from('friendships').select('*', { count: 'exact', head: true })
    .eq('addressee', uid).eq('status', 'pending');
  return count ?? 0;
}

// ── 내 정보
// 내 순위: { all, region } (프로필이 없으면 null)
export async function getMyRanks() {
  const me = await getProfile();
  if (!me) return null;
  const higher = async (region) => {
    let q = sb.from('profiles').select('id', { count: 'exact', head: true }).gt('elo', me.elo);
    if (region) q = q.eq('region', region);
    const { count } = await q;
    return (count ?? 0) + 1;
  };
  const [all, region] = await Promise.all([higher(null), me.region ? higher(me.region) : null]);
  return { all, region };
}

// 최근 온라인 경기
export async function getMyMatches(limit = 20) {
  const uid = await userId();
  const { data, error } = await sb.from('matches').select('*').eq('status', 'finished')
    .order('finished_at', { ascending: false }).limit(limit);
  if (error) fail(error);
  const oppIds = [...new Set(data.map((m) => (m.player_a === uid ? m.player_b : m.player_a)))];
  const names = new Map();
  if (oppIds.length) {
    const { data: ps } = await sb.from('profiles').select('id,nickname').in('id', oppIds);
    for (const p of ps ?? []) names.set(p.id, p.nickname);
  }
  return data.map((m) => {
    const isA = m.player_a === uid;
    const opp = isA ? m.player_b : m.player_a;
    return {
      at: m.finished_at,
      opponent: names.get(opp) ?? '(탈퇴)',
      outcome: m.draw ? 'draw' : m.winner === uid ? 'win' : 'loss',
      friendly: m.friendly,
      forfeit: Boolean(m.forfeit_by),
      eloDiff: (isA ? m.elo_a_after - m.elo_a_before : m.elo_b_after - m.elo_b_before) || 0,
    };
  });
}

// 친구 관련 신호(신청·수락)가 오면 콜백
let friendListener = null;
export function onFriendSignal(cb) { friendListener = cb; }

// ── 영상 연결 신호 (WebRTC offer/answer/ice). 영상 자체는 폰끼리 직접 주고받는다.
export const VIDEO_SUPPORTED = typeof RTCPeerConnection !== 'undefined';
export function rtcSend(info, msg) {
  const st = openLive(info);
  st.channel.send({ type: 'broadcast', event: 'rtc', payload: { from: info.me.id, msg } });
}
export function onRtc(info, cb) {
  openLive(info).onRtc = cb;
}
