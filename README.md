# Rummy 1000

Online 4-player rummy for friends. Node.js + Express + Socket.IO server, PostgreSQL, React + Tailwind client.
Empty seats are filled by AI bots when the host starts the game.

```
server/src/engine.js   game rules + AI (pure logic, no network)
server/src/index.js    Express, Socket.IO rooms
server/src/db.js       PostgreSQL persistence (optional locally)
server/src/schema.sql  tables, created automatically on start
server/scripts/simulate.js   AI-only regression test
client/                React + Vite + Tailwind
```

## Run locally
```bash
cd server && npm install && npm start        # http://localhost:8080  (no DATABASE_URL = no saving)
cd client && npm install && npm run dev      # http://localhost:5173  (proxies to the server)
npm run simulate -- 50                       # in server/: plays 50 AI-only matches
```
To save games locally: `DATABASE_URL=postgres://user:pass@localhost:5432/rummy npm start`.
Run `npm install` in both folders once and commit the generated `package-lock.json` files.

## Put it on GitHub
```bash
git init && git add . && git commit -m "Rummy 1000"
git branch -M main
gh repo create rummy-1000 --public --source=. --push     # or create the repo on github.com and `git remote add origin ... && git push -u origin main`
```

## Deploy on Fly.io
```bash
fly auth login
fly apps create <your-app-name>               # then put the same name in fly.toml
fly postgres create --name <your-app>-db      # note the region; use the same one as fly.toml
fly postgres attach <your-app>-db -a <your-app-name>    # sets DATABASE_URL for you
fly deploy
fly scale count 1                             # keep ONE machine: games live in its memory
```
Auto-deploy on every push to `main`:
```bash
fly tokens create deploy        # copy the token
```
GitHub repo → Settings → Secrets and variables → Actions → New secret `FLY_API_TOKEN`.

## How a game works
1. One player creates a room and shares the 4-letter code. Friends join with it (reconnecting after a reload keeps your seat).
2. The host starts the game; empty seats become bots. The server shuffles, deals and referees. Each player only receives their own hand.
3. Rules: see `engine.js`. The starting seat rotates every round; first to 1000 wins.

## Not built yet
Resuming a match from `match_state` after a server restart, turn timers, and drag-to-reorder cards (tap-to-sort only).
