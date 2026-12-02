// 온라인 기능 — 가짜(목업) 구현
// 서버 없이 화면을 먼저 만들기 위한 것. 나중에 같은 함수 모양으로 Supabase 구현(supabase-service.js)을 만들어
// online-screen.js의 import만 바꾸면 된다.
//
// 데이터 모양
//   profile  { id, nickname, elo, wins, losses, draws }
//   player   { id, nickname, elo, distance: 'near' | '1km' | '2km', status: 'waiting' | 'playing' }
//   matchInfo{ id, me: profile, opponent: player, firstId, roomCode? }
import { CONFIG } from '../config.js';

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

export async function saveProfile(nickname) {
  const prev = (await getProfile()) ?? { id: `me-${Date.now()}`, elo: CONFIG.ELO_INITIAL, wins: 0, losses: 0, draws: 0 };
  const profile = { ...prev, nickname: nickname.trim() };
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

// 상대 던지기를 기다린다. onProgress(남은 ms)로 진행 상황을 알린다.
export async function waitOpponentThrow(matchInfo, { onProgress, signal }) {
  const total = rand(3500, 7000);
  const started = performance.now();
  while (performance.now() - started < total) {
    if (signal?.aborted) throw new DOMException('aborted', 'AbortError');
    onProgress?.(total - (performance.now() - started));
    await sleep(200);
  }
  return { success: Math.random() < OPP_SUCCESS_RATE };
}

// 결과 저장 (가짜: 내 프로필만 갱신)
export async function reportResult(matchInfo, { myScore, eloAfter, outcome }) {
  const p = await getProfile();
  return updateProfile({
    elo: eloAfter,
    wins: p.wins + (outcome === 'win' ? 1 : 0),
    losses: p.losses + (outcome === 'loss' ? 1 : 0),
    draws: p.draws + (outcome === 'draw' ? 1 : 0),
  });
}

export async function forfeit(matchInfo) {
  await sleep(100);
}

export const DISTANCE_LABEL = { near: '500m 이내', '1km': '1km 이내', '2km': '2km 이내' };
