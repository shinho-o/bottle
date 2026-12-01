// 경기 결과 → 선수 전적·Elo 반영
// 같은 두 닉네임의 대결은 하루(기기 현지 날짜) 한 판만 Elo에 반영한다. 승/패/무 기록은 항상 남긴다.
import { CONFIG } from './config.js';
import { listPlayers, listMatches, saveMatch } from './storage.js';

export function expectedScore(ra, rb) {
  return 1 / (1 + 10 ** ((rb - ra) / 400));
}

// scoreA: A 기준 1(승) / 0.5(무) / 0(패). 두 사람의 변화량 합이 0이 되게 한쪽만 반올림한다.
export function eloUpdate(ra, rb, scoreA, k = CONFIG.ELO_K) {
  const delta = Math.round(k * (scoreA - expectedScore(ra, rb)));
  return [ra + delta, rb - delta];
}

export function localDateKey(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function pairKey(a, b) {
  return JSON.stringify([a, b].sort());
}

function newId() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// 저장 전 미리보기와 실제 저장이 같은 계산을 쓴다.
export async function buildMatchRecord(result, now = new Date()) {
  const [players, matches] = await Promise.all([listPlayers(), listMatches()]);
  const byName = new Map(players.map((p) => [p.nickname, { ...p }]));
  for (const n of result.players) {
    if (!byName.has(n)) byName.set(n, { nickname: n, elo: CONFIG.ELO_INITIAL, wins: 0, losses: 0, draws: 0 });
  }

  const match = {
    id: newId(),
    timestamp: now.toISOString(),
    dateKey: localDateKey(now),
    game: result.game,
    mode: result.mode,
    nicknames: result.players,
    scores: result.scores,
    throws: result.throws,
    winner: result.winner,
    draw: result.draw,
    suddenRounds: result.suddenRounds,
    resultLabel: result.label,
    rated: false,
    eloBefore: null,
    eloAfter: null,
  };

  if (result.mode !== 'duel') {
    return { match, updatedPlayers: [] };
  }

  const [a, b] = result.players;
  const pa = byName.get(a);
  const pb = byName.get(b);
  match.pairKey = pairKey(a, b);
  match.rated = !matches.some(
    (m) => m.mode === 'duel' && m.rated && m.pairKey === match.pairKey && m.dateKey === match.dateKey
  );

  if (result.draw) {
    pa.draws++;
    pb.draws++;
  } else if (result.winner === a) {
    pa.wins++;
    pb.losses++;
  } else {
    pb.wins++;
    pa.losses++;
  }

  match.eloBefore = { [a]: pa.elo, [b]: pb.elo };
  if (match.rated) {
    const scoreA = result.draw ? 0.5 : result.winner === a ? 1 : 0;
    [pa.elo, pb.elo] = eloUpdate(pa.elo, pb.elo, scoreA);
  }
  match.eloAfter = { [a]: pa.elo, [b]: pb.elo };

  return { match, updatedPlayers: [pa, pb] };
}

export async function commitMatch(result) {
  const { match, updatedPlayers } = await buildMatchRecord(result);
  await saveMatch(match, updatedPlayers);
  return match;
}
