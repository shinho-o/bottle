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
import { normalizeSchool } from '../school.js';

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
export async function saveProfile({ nickname, region, school = '', ageConfirmed = false }) {
  const prev = (await getProfile()) ?? { id: `me-${Date.now()}`, elo: CONFIG.ELO_INITIAL, wins: 0, losses: 0, draws: 0 };
  const profile = {
    ...prev, nickname: nickname.trim(), region: region || prev.region || REGIONS[0],
    school: normalizeSchool(school), ageConfirmed: prev.ageConfirmed || ageConfirmed,
  };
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
    const schools = ['한빛고', '새솔중', '푸른고', '다온중', '하늘고'];
    return { id: `f${i}`, nickname, elo, wins, losses: games - wins, draws: 0, region: REGIONS[Math.floor(r() * REGIONS.length)], school: schools[i % schools.length], ageConfirmed: true };
  });
  return fakeRanking;
}

// scope: 'all' | 'region'. 반환: [{ rank, ...player, me }]
export async function getLeaderboard({ scope = 'all', region, school } = {}) {
  await sleep(300);
  const me = await getProfile();
  let list = [...fakePlayers()];
  if (me) list.push({ ...me, me: true });
  if (scope === 'region') list = list.filter((p) => p.region === region);
  if (scope === 'school') list = list.filter((p) => p.school === school);
  list.sort((a, b) => b.elo - a.elo);
  return list.map((p, i) => ({ ...p, rank: i + 1 }));
}

// 지역별 1등 (홈 화면 띠)
export async function getRegionChampions() {
  const me = await getProfile();
  if (!me?.region) return [];
  const list = await getLeaderboard({ scope: 'region', region: me.region });
  return list[0] ? [{ ...list[0], where: me.region }] : [];
}

export const DISTANCE_LABEL = { near: '500m 이내', '1km': '1km 이내', '2km': '2km 이내' };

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

export async function getSchoolRanking() {
  const me = await getProfile();
  const all = await getLeaderboard();
  const groups = new Map();
  for (const p of all) {
    if (!p.school) continue;
    const g = groups.get(p.school) ?? { region: p.region, school: p.school, list: [] };
    g.list.push(p);
    groups.set(p.school, g);
  }
  return [...groups.values()].map((g) => {
    const top = g.list.slice(0, 5);
    return {
      region: g.region, school: g.school, members: g.list.length,
      score: Math.round(top.reduce((s, p) => s + p.elo, 0) / top.length),
      topNickname: g.list[0].nickname, topElo: g.list[0].elo, mine: me?.school === g.school,
    };
  }).sort((a, b) => b.score - a.score).map((g, i) => ({ ...g, rank: i + 1 }));
}
export async function listSchools() {
  return ['한빛고', '새솔중', '푸른고', '다온중', '하늘고'].map((school) => ({ region: REGIONS[0], school, members: 3 }));
}
