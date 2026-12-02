// AI-only regression test: plays full matches and reports basic statistics.
// Usage: npm run simulate -- 50
import { createGame } from "../src/engine.js";

const matches = Number(process.argv[2]) || 20;
const seats = ["Ann", "Bo", "Ada", "Cy"].map(name => ({ name, isAI: true }));
const endTypes = {};
const wins = [0, 0, 0, 0];
let totalRounds = 0;

for (let i = 0; i < matches; i++) {
  const game = createGame(seats, event => {
    if (event.type === "round_end") {
      totalRounds++;
      endTypes[event.endType] = (endTypes[event.endType] || 0) + 1;
    }
  }, { fast: true });
  const winnerSeat = await game.playMatch();
  wins[winnerSeat]++;
  if (game.players[winnerSeat].score < 1000) throw new Error("winner has fewer than 1000 points");
}
console.log({ matches, avgRounds: (totalRounds / matches).toFixed(1), endTypes, winsBySeat: wins });
