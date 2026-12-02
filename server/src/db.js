// PostgreSQL persistence. Without DATABASE_URL the game still runs, just without saving.
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import pg from "pg";

const url = process.env.DATABASE_URL;
export const enabled = Boolean(url);
const pool = enabled
  ? new pg.Pool({ connectionString: url, ssl: process.env.PGSSL === "1" ? { rejectUnauthorized: false } : undefined })
  : null;

// Database problems are logged but never stop a game in progress.
async function safe(label, work, fallback = null) {
  if (!enabled) return fallback;
  try { return await work(); } catch (error) { console.error(`[db] ${label}:`, error.message); return fallback; }
}

export async function initDb() {
  const schemaPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "schema.sql");
  await safe("init", () => pool.query(fs.readFileSync(schemaPath, "utf8")));
}

async function ensurePlayer(token, nickname) {
  const { rows } = await pool.query(
    `INSERT INTO players (token, nickname) VALUES ($1, $2)
     ON CONFLICT (token) DO UPDATE SET nickname = EXCLUDED.nickname RETURNING id`, [token, nickname]);
  return rows[0].id;
}

// Creates the room, match and seat rows. Returns the match id.
export const createMatch = room => safe("createMatch", async () => {
  const host = room.seats[0];
  const hostId = await ensurePlayer(host.token, host.name);
  const roomId = (await pool.query(
    "INSERT INTO rooms (code, host_player_id, status) VALUES ($1, $2, 'playing') RETURNING id", [room.code, hostId])).rows[0].id;
  const matchId = (await pool.query("INSERT INTO matches (room_id) VALUES ($1) RETURNING id", [roomId])).rows[0].id;
  for (const [seat, s] of room.seats.entries()) {
    const playerId = s.isAI ? null : await ensurePlayer(s.token, s.name);
    await pool.query("INSERT INTO match_players (match_id, seat, player_id, name, is_ai) VALUES ($1,$2,$3,$4,$5)",
      [matchId, seat, playerId, s.name, s.isAI]);
  }
  return matchId;
});

export const startRound = (matchId, roundNumber) => safe("startRound", async () =>
  (await pool.query("INSERT INTO rounds (match_id, round_number) VALUES ($1, $2) RETURNING id", [matchId, roundNumber])).rows[0].id);

export const saveMove = (roundId, move) => safe("saveMove", () => pool.query(
  "INSERT INTO moves (round_id, turn_number, seat, action, payload) VALUES ($1,$2,$3,$4,$5)",
  [roundId, move.turn, move.seat, move.action, move.payload]));

export const saveSnapshot = (matchId, state) => safe("saveSnapshot", () => pool.query(
  `INSERT INTO match_state (match_id, state) VALUES ($1, $2)
   ON CONFLICT (match_id) DO UPDATE SET state = EXCLUDED.state, version = match_state.version + 1, updated_at = now()`,
  [matchId, state]));

export const endRound = (matchId, roundId, event) => safe("endRound", async () => {
  await pool.query("UPDATE rounds SET wild_rank=$1, end_type=$2, closer_seat=$3, ended_at=now() WHERE id=$4",
    [event.wildRank, event.endType, event.closerSeat, roundId]);
  for (const s of event.scores) {
    await pool.query("INSERT INTO round_scores (round_id, seat, score_before, delta, score_after) VALUES ($1,$2,$3,$4,$5)",
      [roundId, s.seat, s.before, s.after - s.before, s.after]);
    await pool.query("UPDATE match_players SET total_score=$1 WHERE match_id=$2 AND seat=$3", [s.after, matchId, s.seat]);
  }
});

export const finishMatch = (matchId, winnerSeat) => safe("finishMatch", async () => {
  await pool.query("UPDATE matches SET status='finished', winner_seat=$1, finished_at=now() WHERE id=$2", [winnerSeat, matchId]);
  await pool.query("UPDATE rooms SET status='finished' WHERE id=(SELECT room_id FROM matches WHERE id=$1)", [matchId]);
});

// Recent finished matches, for a simple history endpoint.
export const recentMatches = () => safe("recentMatches", async () => (await pool.query(
  `SELECT m.id, m.finished_at, m.winner_seat,
          json_agg(json_build_object('seat', p.seat, 'name', p.name, 'score', p.total_score) ORDER BY p.seat) AS players
   FROM matches m JOIN match_players p ON p.match_id = m.id
   WHERE m.status = 'finished' GROUP BY m.id ORDER BY m.finished_at DESC LIMIT 20`)).rows, []);
