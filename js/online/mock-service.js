// 온라인 기능 — 가짜(목업) 구현
// 서버 없이 화면을 먼저 만들기 위한 것. 나중에 같은 함수 모양으로 Supabase 구현(supabase-service.js)을 만들어
// online-screen.js의 import만 바꾸면 된다.
//
// 데이터 모양
//   profile  { id, nickname, elo, wins, losses, draws }
//   player   { id, nickname, elo, distance: 'near' | '1km' | '2km', status: 'waiting' | 'playing' }
//   matchInfo{ id, me: profile, opponent: player, firstId, roomCode? }
import { CONFIG } from '../config.js';
import { eloUpdate } from '../ranking.js';
import {
  normalizeUniversity, universityError, universityChange, lockedError, isActive, challengePoints, kstWeekStart,
  UNIVERSITY_TOP_N, UNIVERSITY_MIN_MEMBERS,
  CHALLENGE_THROWS, CHALLENGE_MIN_GAP_SEC, CHALLENGE_DAILY_SUBMITS, CHALLENGE_DAILY_POINTS,
} from '../university.js';

const PROFILE_KEY = 'bottle-flip.online-profile';
const OPP_SUCCESS_RATE = 0.35;

const FAKE_PLAYERS = [
  { id: 'p1', nickname: '물병장인', elo: 1084 },
  { id: 'p2', nickname: '플립마스터', elo: 1152 },
  { id: 'p3', nickname: '한강러너', elo: 968 },
  { id: 'p4', nickname: '편의점단골', elo: 1003 },
  { id: 'p5', nickname: '뚜껑수집가', elo: 921 },
  { id: 'p6', nickname: '생수한병', elo: 1030 },
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rand = (min, max) => min + Math.random() * (max - min);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

export const IS_MOCK = true;

// ── 프로필 (나중에: Supabase Auth + profiles 테이블)
export async function getProfile() {
  const saved = localStorage.getItem(PROFILE_KEY);
  return saved ? JSON.parse(saved) : null;
}

// region: 사용자가 고른 동네(구 단위). 위치 좌표는 쓰지 않는다.
export async function saveProfile({ nickname, region }) {
  const prev = (await getProfile()) ?? { id: `me-${Date.now()}`, elo: CONFIG.ELO_INITIAL, wins: 0, losses: 0, draws: 0 };
  const profile = { ...prev, nickname: nickname.trim(), region: region || prev.region || REGIONS[0] };
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return profile;
}

async function updateProfile(patch) {
  const profile = { ...(await getProfile()), ...patch };
  localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
  return profile;
}

// ── 매칭 (나중에: Supabase Realtime presence / broadcast)
// 각 함수는 취소 함수를 돌려준다. 상대를 찾으면 onMatched(matchInfo).

function makeMatch(me, opponent, extra = {}) {
  return {
    id: `m-${Date.now()}`,
    me,
    opponent,
    firstId: Math.random() < 0.5 ? me.id : opponent.id,
    ...extra,
  };
}

export function quickMatch(me, { onMatched }) {
  let cancelled = false;
  (async () => {
    await sleep(rand(2500, 5000));
    if (!cancelled) onMatched(makeMatch(me, { ...pick(FAKE_PLAYERS), distance: null }));
  })();
  return () => { cancelled = true; };
}

// 경기 ID로 취소 (Supabase와 같은 모양. 가짜: 서버가 없으니 할 일 없음)
export async function cancelMatch(matchId) {}

export function createRoom(me, { onCode, onMatched }) {
  let cancelled = false;
  const code = String(Math.floor(1000 + Math.random() * 9000));
  onCode(code);
  (async () => {
    // 가짜: 친구가 잠시 뒤 들어온다
    await sleep(rand(5000, 8000));
    if (!cancelled) onMatched(makeMatch(me, { ...pick(FAKE_PLAYERS), distance: 'near' }, { roomCode: code }));
  })();
  return () => { cancelled = true; };
}

export async function joinRoom(me, code) {
  await sleep(1000);
  if (!/^\d{4}$/.test(code)) throw new Error('방 코드는 숫자 4자리예요.');
  return makeMatch(me, { ...pick(FAKE_PLAYERS), distance: 'near' }, { roomCode: code });
}

// 근처 대기자 목록. 위치는 대략 구간(500m / 1km / 2km)으로만 다룬다.
// (나중에: 기기에서 위치를 geohash 앞자리 정도로 뭉개서 presence에 올리고, 정확한 좌표는 보내지 않는다)
export async function findNearby() {
  await sleep(1200);
  const n = 2 + Math.floor(Math.random() * 4);
  return [...FAKE_PLAYERS]
    .sort(() => Math.random() - 0.5)
    .slice(0, n)
    .map((p) => ({ ...p, distance: pick(['near', '1km', '1km', '2km']), status: Math.random() < 0.8 ? 'waiting' : 'playing' }))
    .sort((a, b) => ['near', '1km', '2km'].indexOf(a.distance) - ['near', '1km', '2km'].indexOf(b.distance));
}

export function challenge(me, player, { onMatched, onDeclined }) {
  let cancelled = false;
  (async () => {
    await sleep(rand(2000, 4000));
    if (cancelled) return;
    if (Math.random() < 0.8) onMatched(makeMatch(me, player));
    else onDeclined();
  })();
  return () => { cancelled = true; };
}

// ── 경기 중 (나중에: matches/throws 테이블 + Realtime)
export async function sendThrow(matchInfo, { success, aiVerdict, bestScore }) {
  // 가짜: 서버로 보낸 셈 친다
  await sleep(150);
  return { ok: true };
}

// 상대 던지기를 기다린다. onProgress(상태 문구)로 진행 상황을 알린다.
// Supabase 쪽은 기권이면 code=MATCH_FINISHED, 취소(무효)면 code=MATCH_ABORTED로 reject한다 (가짜에선 안 일어남).
export async function waitOpponentThrow(matchInfo, { onProgress, signal }) {
  const total = rand(3500, 7000);
  const started = performance.now();
  while (performance.now() - started < total) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    const left = Math.ceil((total - (performance.now() - started)) / 1000);
    onProgress?.(`${matchInfo.opponent.nickname}님이 던지는 중… ${left}초`);
    await sleep(200);
  }
  return { success: Math.random() < OPP_SUCCESS_RATE };
}

export async function notifyState() {}

// 결과 저장 (가짜: 앱이 계산한 결과로 내 프로필만 갱신)
// 반환: { outcome, eloBefore, eloAfter, rated, forfeitBy, profile }
export async function reportResult(matchInfo, { outcome } = {}) {
  const p = await getProfile();
  const [eloAfter] = eloUpdate(p.elo, matchInfo.opponent.elo, { win: 1, draw: 0.5, loss: 0 }[outcome]);
  const profile = await updateProfile({
    elo: eloAfter,
    wins: p.wins + (outcome === 'win' ? 1 : 0),
    losses: p.losses + (outcome === 'loss' ? 1 : 0),
    draws: p.draws + (outcome === 'draw' ? 1 : 0),
  });
  return { outcome, eloBefore: p.elo, eloAfter, rated: true, forfeitBy: null, profile };
}

export async function forfeit(matchInfo) {
  await sleep(100);
  const r = await reportResult(matchInfo, { outcome: 'loss' });
  return { ...r, forfeitBy: matchInfo.me.id };
}

// 받은 대결 신청 · 동네 대기 목록 표시 (가짜: 아무 일도 안 함)
export async function listenInvites() {}
export async function respondInvite() { return null; }
export async function joinLobby() {}
export async function setLobbyStatus() {}

// ── 랭킹 (나중에: profiles 테이블을 elo 순으로 조회, region으로 필터)
export const REGIONS = [
  '서울 강남구', '서울 마포구', '서울 성동구', '서울 송파구', '서울 관악구', '서울 노원구',
  '경기 성남시', '경기 수원시', '경기 고양시', '인천 연수구', '부산 해운대구', '대구 수성구',
  '대전 유성구', '광주 북구',
];

// 매번 같은 가짜 선수들이 나오도록 고정 시드 난수
function seeded(seed) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

const FAKE_NAMES = ['물병장인', '플립마스터', '한강러너', '편의점단골', '뚜껑수집가', '생수한병', '삼다수킹', '페트병요정',
  '착지장인', '회전의신', '바닥수호자', '탄산금지', '반만채워', '한손플립', '무중력', '물주머니', '스핀왕', '병뚜껑파',
  '오늘도성공', '세움의미학', '탁자위전설', '플립초보', '착!', '병세우기봇', '물한모금', '편의점2호', '빙글빙글', '올킬러'];

let fakeRanking = null;
function fakePlayers() {
  if (fakeRanking) return fakeRanking;
  const r = seeded(42);
  fakeRanking = FAKE_NAMES.map((nickname, i) => {
    const elo = Math.round(900 + Math.pow(r(), 1.8) * 540); // 낮은 티어가 많고 위로 갈수록 드물게
    const games = 5 + Math.floor(r() * 60);
    const wins = Math.round(games * (0.3 + (elo - 880) / 1200));
    return { id: `f${i}`, nickname, elo, wins, losses: games - wins, draws: 0, region: REGIONS[Math.floor(r() * REGIONS.length)] };
  });
  return fakeRanking;
}

// scope: 'all' | 'region'. 반환: [{ rank, ...player, me }]
export async function getLeaderboard({ scope = 'all', region } = {}) {
  await sleep(300);
  const me = await getProfile();
  let list = [...fakePlayers()];
  if (me) list.push({ ...me, me: true });
  if (scope === 'region') list = list.filter((p) => p.region === region);
  list.sort((a, b) => b.elo - a.elo);
  return list.map((p, i) => ({ ...p, rank: i + 1 }));
}

// 지역별 1등 (홈 화면 띠)
export async function getRegionChampions() {
  const all = await getLeaderboard();
  const seen = new Map();
  for (const p of all) if (!seen.has(p.region)) seen.set(p.region, p);
  return [...seen.values()];
}

export const DISTANCE_LABEL = { near: '500m 이내', '1km': '1km 이내', '2km': '2km 이내' };

// ── 대학교 랭킹 (가짜). 가상 선수 중 일부에 대학교를 붙인다 (기존 Elo 값이 바뀌지 않게 난수를 따로 씀)
// 일부는 대학교만 정하고 아직 랭킹 경기를 안 한 사람(승패 0, Elo 1000)으로 만든다.
// 서로 다른 상대 수(opponents)는 가짜로 경기 수와 같다고 본다. 내 프로필은 opponents 가 있으면 그 값.
const FAKE_UNIVERSITIES = ['서울대', '연세대', '고려대', '한양대', '성균관대', '부산대', 'KAIST', '경북대'];
let fakeUnivs = null;
function fakeUniversityOf(id) {
  if (!fakeUnivs) {
    const r = seeded(7);
    // 앞쪽 대학일수록 인원이 많게, 일부는 미설정('')
    fakeUnivs = new Map(fakePlayers().map((p) => {
      const x = r();
      const university = x < 0.15 ? '' : FAKE_UNIVERSITIES[Math.floor(Math.pow(r(), 1.6) * FAKE_UNIVERSITIES.length)];
      return [p.id, { university, inactive: r() < 0.2 }];
    }));
  }
  return fakeUnivs.get(id) ?? { university: '', inactive: false };
}

const gamesOf = (p) => (p.wins ?? 0) + (p.losses ?? 0) + (p.draws ?? 0);

function playersWithUniversity(me) {
  const list = fakePlayers().map((p) => {
    const { university, inactive } = fakeUniversityOf(p.id);
    return inactive
      ? { ...p, university, elo: CONFIG.ELO_INITIAL, wins: 0, losses: 0, draws: 0, opponents: 0 }
      : { ...p, university, opponents: gamesOf(p) };
  });
  if (me) list.push({ ...me, university: me.university ?? '', opponents: me.opponents ?? gamesOf(me), me: true });
  return list;
}

export async function setUniversity(name) {
  await sleep(200);
  const p = await getProfile();
  if (!p) throw Object.assign(new Error('먼저 온라인 닉네임을 정해 주세요.'), { code: 'NO_PROFILE' });
  const v = normalizeUniversity(name);
  const msg = universityError(v);
  if (msg) throw Object.assign(new Error(msg), { code: 'BAD_UNIVERSITY' });
  const change = universityChange(p, v);
  if (!change.ok) throw lockedError(change.daysLeft);
  // 서버 set_university 와 같은 규칙
  if (v === (p.university ?? '')) return p;
  if (v === '' || v === p.universityLast) return updateProfile({ university: v });
  if (!change.startsLock) return updateProfile({ university: v, universityLast: v });
  return updateProfile({ university: v, universityLast: v, universityChangedAt: new Date().toISOString() });
}

function aggregateUniversities(players, minMembers) {
  const groups = new Map();
  for (const p of players) {
    if (!p.university) continue;
    if (!groups.has(p.university)) groups.set(p.university, []);
    groups.get(p.university).push(p);
  }
  const all = [...groups.entries()].map(([university, ps]) => {
    const act = ps.filter(isActive).sort((a, b) => b.elo - a.elo);
    const top = act.slice(0, UNIVERSITY_TOP_N);
    return {
      university, members: ps.length, active: act.length,
      score: top.length ? Math.round(top.reduce((s, p) => s + p.elo, 0) / top.length) : null,
      topNickname: act[0]?.nickname ?? null, topElo: act[0]?.elo ?? null,
    };
  });
  const ranked = all.filter((u) => u.active >= minMembers)
    .sort((a, b) => b.score - a.score || b.active - a.active || a.university.localeCompare(b.university))
    .map((u, i) => ({ ...u, rank: i + 1 }));
  const rest = all.filter((u) => u.active < minMembers).map((u) => ({ ...u, rank: null }));
  return [...ranked, ...rest];
}

export async function getUniversityLeaderboard() {
  await sleep(300);
  const me = await getProfile();
  const all = aggregateUniversities(playersWithUniversity(me), UNIVERSITY_MIN_MEMBERS)
    .map((u) => ({ ...u, mine: u.university === me?.university }));
  const found = all.find((u) => u.mine);
  const mine = found
    ? { university: found.university, members: found.members, active: found.active, rank: found.rank, score: found.score }
    : null;
  return { list: all.filter((u) => u.rank != null), mine, topN: UNIVERSITY_TOP_N, minMembers: UNIVERSITY_MIN_MEMBERS };
}

export async function getUniversityRanking({ university } = {}) {
  await sleep(300);
  const me = await getProfile();
  const name = university ?? me?.university;
  if (!name) return { university: '', members: 0, active: 0, list: [], mine: null };
  const members = playersWithUniversity(me).filter((p) => p.university === name);
  const list = members.filter(isActive).sort((a, b) => b.elo - a.elo)
    .map((p, i) => ({ ...p, rank: i + 1, me: Boolean(p.me) }));
  let mine = list.find((p) => p.me);
  if (mine) mine = { ...mine, active: true, outside: false };
  else if (me && me.university === name) {
    mine = { ...me, opponents: members.find((p) => p.me)?.opponents ?? 0, rank: null, me: true, active: false, outside: true };
  }
  return { university: name, members: members.length, active: list.length, list, mine: mine ?? null };
}

export async function listUniversities() {
  return aggregateUniversities(playersWithUniversity(await getProfile()), UNIVERSITY_MIN_MEMBERS)
    .map((u) => u.university).sort((a, b) => a.localeCompare(b, 'ko'));
}

// ── 🎯 이번 주 도전 (가짜). 내 제출은 이 기기에만 저장. 서버와 같은 규칙(간격·하루 상한)을 흉내낸다.
const CHALLENGE_KEY = 'bottle-flip.mock-challenges';
const mockChallenges = () => JSON.parse(localStorage.getItem(CHALLENGE_KEY) ?? '[]');
const kstDate = (t) => new Date(t + 9 * 3600_000).toISOString().slice(0, 10);

export async function submitChallenge(throws) {
  await sleep(400);
  const me = await getProfile();
  if (!me) throw Object.assign(new Error('먼저 온라인 닉네임을 정해 주세요.'), { code: 'NO_PROFILE' });
  if (!me.university) throw Object.assign(new Error('대학교를 정하면 이 점수가 우리 대학에 들어가요.'), { code: 'NO_UNIVERSITY' });
  if (throws.length !== CHALLENGE_THROWS) throw Object.assign(new Error('도전 기록이 올바르지 않아 보내지 못했어요.'), { code: 'BAD_THROWS' });
  const now = Date.now();
  const mine = mockChallenges();
  const today = mine.filter((c) => kstDate(c.at) === kstDate(now));
  if (mine.some((c) => now - c.at < CHALLENGE_MIN_GAP_SEC * 1000)) {
    throw Object.assign(new Error('조금 전에 이미 보냈어요. 잠시 뒤에 다시 해 주세요.'), { code: 'TOO_FAST' });
  }
  if (today.length >= CHALLENGE_DAILY_SUBMITS) {
    throw Object.assign(new Error('오늘은 대학 점수를 더 보낼 수 없어요. (하루 10판) 내일 다시 도전해요!'), { code: 'DAILY_LIMIT' });
  }
  const raw = challengePoints(throws);
  const points = Math.min(raw, Math.max(CHALLENGE_DAILY_POINTS - today.reduce((s, c) => s + c.points, 0), 0));
  mine.push({ at: now, university: me.university, week: kstWeekStart(now), points });
  localStorage.setItem(CHALLENGE_KEY, JSON.stringify(mine));
  const weekPoints = mine.filter((c) => c.week === kstWeekStart(now) && c.university === me.university).reduce((s, c) => s + c.points, 0);
  return { points, rawPoints: raw, weekPoints, university: me.university, capped: points < raw };
}

// 가상 선수들의 이번 주 점수 (고정 시드)
function fakeChallengeRows() {
  const r = seeded(11);
  return playersWithUniversity(null).filter((p) => p.university && r() < 0.6)
    .map((p) => ({ nickname: p.nickname, university: p.university, points: 3 + Math.floor(r() * 40) }));
}

function challengeRows(me) {
  const rows = fakeChallengeRows();
  const week = kstWeekStart();
  const byUniv = new Map();
  for (const c of mockChallenges().filter((c) => c.week === week)) byUniv.set(c.university, (byUniv.get(c.university) ?? 0) + c.points);
  for (const [university, points] of byUniv) rows.push({ nickname: me?.nickname ?? '나', university, points, me: true });
  return rows;
}

export async function getChallengeLeaderboard() {
  await sleep(300);
  const me = await getProfile();
  const groups = new Map();
  for (const c of challengeRows(me)) {
    const g = groups.get(c.university) ?? { university: c.university, points: 0, contributors: 0 };
    g.points += c.points;
    g.contributors += 1;
    groups.set(c.university, g);
  }
  const list = [...groups.values()].filter((g) => g.points > 0)
    .sort((a, b) => b.points - a.points || b.contributors - a.contributors || a.university.localeCompare(b.university))
    .map((g, i) => ({ ...g, rank: i + 1, mine: g.university === me?.university }));
  const mine = me?.university ? (list.find((u) => u.mine) ?? { university: me.university, points: 0, contributors: 0, rank: null }) : null;
  return { list, mine, weekStart: kstWeekStart() };
}

export async function getChallengeContributors({ university } = {}) {
  await sleep(300);
  const me = await getProfile();
  const name = university ?? me?.university;
  if (!name) return { university: '', list: [] };
  const list = challengeRows(me).filter((c) => c.university === name)
    .sort((a, b) => b.points - a.points)
    .map((c, i) => ({ rank: i + 1, nickname: c.nickname, points: c.points, me: Boolean(c.me) }));
  return { university: name, list };
}

// ── 친구 (가짜)
let mockFriends = null;
function friendsState() {
  if (!mockFriends) {
    mockFriends = {
      friends: FAKE_PLAYERS.slice(0, 3).map((p, i) => ({ ...p, region: REGIONS[i], online: i < 2, status: i < 2 ? 'waiting' : 'offline', record: { w: i + 1, l: 2 - i, d: 0 } })),
      incoming: [{ ...FAKE_PLAYERS[4], region: REGIONS[4] }],
      outgoing: [],
    };
  }
  return mockFriends;
}
export async function listFriends() { await sleep(300); return structuredClone(friendsState()); }
export async function requestFriend(nickname) {
  await sleep(300);
  friendsState().outgoing.push({ id: `o${Date.now()}`, nickname: nickname.trim(), elo: 1000, region: REGIONS[0] });
  return 'pending';
}
export async function respondFriend(id, accept) {
  const s = friendsState();
  const p = s.incoming.find((x) => x.id === id);
  s.incoming = s.incoming.filter((x) => x.id !== id);
  if (accept && p) s.friends.push({ ...p, online: true, status: 'waiting', record: { w: 0, l: 0, d: 0 } });
}
export async function removeFriend(id) {
  const s = friendsState();
  s.friends = s.friends.filter((x) => x.id !== id);
  s.outgoing = s.outgoing.filter((x) => x.id !== id);
}
export async function countFriendRequests() { return friendsState().incoming.length; }
export async function getMyRanks() {
  const me = await getProfile();
  if (!me) return null;
  const all = await getLeaderboard();
  const region = await getLeaderboard({ scope: 'region', region: me.region });
  return { all: all.find((p) => p.me)?.rank, region: region.find((p) => p.me)?.rank };
}
export async function getMyMatches() { return []; }
export function onFriendSignal() {}

// 영상 연결 (가짜: 지원 안 함)
export const VIDEO_SUPPORTED = false;
export function rtcSend() {}
export function onRtc() {}
