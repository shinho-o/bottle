import { CONFIG } from './config.js';

const KEY = 'bottle-flip.records';
const INITIAL_ELO = CONFIG.ELO_INITIAL;

function read() {
  const saved = localStorage.getItem(KEY);
  return saved ? JSON.parse(saved) : { players: [], matches: [], attempts: [] };
}

function write(records) {
  localStorage.setItem(KEY, JSON.stringify(records));
}

export async function listPlayers() {
  return read().players;
}

export async function ensurePlayers(nicknames) {
  const records = read();
  const players = nicknames.map((name) => {
    const nickname = name.trim();
    if (!nickname) throw new Error('닉네임을 입력해 주세요.');
    const existing = records.players.find((player) => player.nickname === nickname);
    if (existing) return existing;
    const player = { nickname, elo: INITIAL_ELO, wins: 0, losses: 0, draws: 0 };
    records.players.push(player);
    return player;
  });
  write(records);
  return players;
}

export async function listMatches() {
  return read().matches;
}

// 한 경기와 게임 로직에서 계산한 선수 전적을 함께 저장한다.
export async function saveMatch(match, updatedPlayers = []) {
  if (!match.id) throw new Error('경기 ID가 필요합니다.');
  const records = read();
  if (records.matches.some(({ id }) => id === match.id)) return;
  for (const player of updatedPlayers) {
    const index = records.players.findIndex(({ nickname }) => nickname === player.nickname);
    if (index === -1) throw new Error('등록된 선수를 찾을 수 없습니다.');
    records.players[index] = player;
  }
  records.matches.push(match);
  write(records);
}

export async function listAttempts() {
  return read().attempts;
}

// ── 판정 자동 보정 상태 (js/detect/adapt.js). 기기 안에만, 숫자만 저장한다. 영상·이미지 없음.
const ADAPT_KEY = 'bottle-flip.judge-adapt';

export async function loadJudgeAdapt() {
  try {
    const saved = localStorage.getItem(ADAPT_KEY);
    return saved ? JSON.parse(saved) : null;
  } catch {
    return null;
  }
}

export async function saveJudgeAdapt(state) {
  localStorage.setItem(ADAPT_KEY, JSON.stringify(state));
}

export async function resetJudgeAdapt() {
  localStorage.removeItem(ADAPT_KEY);
}

export async function saveAttempt({ timestamp, mode, nickname, aiVerdict, confirmedVerdict, bestScore, reason = '' }) {
  const records = read();
  records.attempts.push({ timestamp, mode, nickname, aiVerdict, confirmedVerdict, bestScore, reason });
  write(records);
}
