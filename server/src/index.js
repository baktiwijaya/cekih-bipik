import express from "express";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { Server } from "socket.io";
import { createGame } from "./engine.js";
import * as db from "./db.js";

const PORT = process.env.PORT || 8080;
const AI_NAMES = ["Bo", "Ada", "Cy", "Dee"];
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: true } });
const rooms = new Map();            // room code -> room (kept in memory while it is being played)

/* ---------- HTTP ---------- */
app.use(express.json());
app.get("/api/health", (_req, res) => res.json({ ok: true, database: db.enabled }));
app.get("/api/rooms/:code", (req, res) => {
  const room = rooms.get(req.params.code.toUpperCase());
  if (!room) return res.status(404).json({ error: "Room not found" });
  res.json(lobbyView(room));
});
app.get("/api/matches", async (_req, res) => res.json(await db.recentMatches()));

const clientDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../client/dist");
app.use(express.static(clientDir));
app.get("*", (_req, res) => res.sendFile(path.join(clientDir, "index.html")));

/* ---------- rooms ---------- */
function makeCode() {
  let code;
  do { code = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(""); }
  while (rooms.has(code));
  return code;
}

const lobbyView = room => ({
  code: room.code,
  status: room.status,
  seats: room.seats.map((seat, i) => (seat ? { seat: i, name: seat.name, connected: Boolean(seat.socketId) } : null))
});

const broadcastLobby = room => io.to(room.code).emit("room:update", lobbyView(room));

function sendView(room, seat) {
  const target = room.seats[seat];
  if (room.game && target && target.socketId) io.to(target.socketId).emit("game:state", room.game.viewFor(seat));
}

/* ---------- game events -> sockets + database ---------- */
function handleGameEvent(room, event) {
  switch (event.type) {
    case "state":
      room.seats.forEach((_, seat) => sendView(room, seat));
      break;
    case "message":
      io.to(room.code).emit("game:message", event.text);
      break;
    case "warning":
      io.to(room.code).emit("game:warning", { seat: event.seat, name: room.seats[event.seat].name });
      break;
    case "error": {
      const target = room.seats[event.seat];
      if (target && target.socketId) io.to(target.socketId).emit("game:error", event.text);
      break;
    }
    case "round_start":
      room.roundNumber = event.round;
      db.startRound(room.matchId, event.round).then(id => { room.roundId = id; });
      break;
    case "move":
      if (room.roundId) db.saveMove(room.roundId, event);
      if (event.action !== "draw_deck") db.saveSnapshot(room.matchId, room.game.snapshot());
      break;
    case "round_end":
      io.to(room.code).emit("game:roundEnd", event);
      db.endRound(room.matchId, room.roundId, event);
      break;
  }
}

async function startGame(room) {
  room.seats.forEach((seat, i) => {
    if (!seat) room.seats[i] = { name: AI_NAMES[i - 1] || `Bot ${i}`, isAI: true, token: null, socketId: null };
  });
  room.status = "playing";
  room.game = createGame(room.seats.map(s => ({ name: s.name, isAI: Boolean(s.isAI) })), event => handleGameEvent(room, event));
  room.matchId = await db.createMatch(room);
  broadcastLobby(room);
  room.game.playMatch()
    .then(winnerSeat => {
      room.status = "finished";
      db.finishMatch(room.matchId, winnerSeat);
      broadcastLobby(room);
      setTimeout(() => rooms.delete(room.code), 30 * 60 * 1000);   // forget the room after 30 minutes
    })
    .catch(error => console.error("[game] crashed:", error));
}

/* ---------- sockets ---------- */
io.on("connection", socket => {
  let current = null;     // { room, seat }

  const attach = (room, seat) => {
    room.seats[seat].socketId = socket.id;
    current = { room, seat };
    socket.join(room.code);
    broadcastLobby(room);
    sendView(room, seat);
  };

  socket.on("room:create", ({ nickname, token }, ack) => {
    if (!nickname || !token) return ack({ error: "Nickname required" });
    const room = { code: makeCode(), status: "lobby", seats: [null, null, null, null], game: null };
    room.seats[0] = { name: nickname.slice(0, 16), token, isAI: false, socketId: null };
    rooms.set(room.code, room);
    attach(room, 0);
    ack({ code: room.code, seat: 0 });
  });

  socket.on("room:join", ({ code, nickname, token }, ack) => {
    const room = rooms.get(String(code || "").toUpperCase());
    if (!room) return ack({ error: "Room not found" });
    let seat = room.seats.findIndex(s => s && s.token === token);      // reconnecting
    if (seat < 0) {
      if (room.status !== "lobby") return ack({ error: "The game already started" });
      seat = room.seats.findIndex(s => !s);
      if (seat < 0) return ack({ error: "Room is full" });
      if (!nickname) return ack({ error: "Nickname required" });
      room.seats[seat] = { name: nickname.slice(0, 16), token, isAI: false, socketId: null };
    }
    attach(room, seat);
    ack({ code: room.code, seat });
  });

  socket.on("room:start", ack => {
    if (!current || current.seat !== 0 || current.room.status !== "lobby") return ack && ack({ error: "Only the host can start" });
    startGame(current.room);
    ack && ack({ ok: true });
  });

  socket.on("game:action", action => {
    if (current && current.room.game) current.room.game.submit(current.seat, action);
  });

  socket.on("disconnect", () => {
    if (!current) return;
    current.room.seats[current.seat].socketId = null;
    broadcastLobby(current.room);
  });
});

await db.initDb();
server.listen(PORT, () => console.log(`Rummy server on :${PORT} (database ${db.enabled ? "on" : "off"})`));
