-- Idempotent: safe to run on every start.
CREATE TABLE IF NOT EXISTS players (
  id         SERIAL PRIMARY KEY,
  token      TEXT UNIQUE NOT NULL,            -- random id kept in the browser
  nickname   TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS rooms (
  id             SERIAL PRIMARY KEY,
  code           TEXT NOT NULL,
  host_player_id INT REFERENCES players(id),
  status         TEXT NOT NULL DEFAULT 'lobby',   -- lobby | playing | finished
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rooms_code_idx ON rooms (code);

CREATE TABLE IF NOT EXISTS matches (
  id          SERIAL PRIMARY KEY,
  room_id     INT NOT NULL REFERENCES rooms(id),
  status      TEXT NOT NULL DEFAULT 'playing',    -- playing | finished
  win_score   INT NOT NULL DEFAULT 1000,
  winner_seat INT,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS matches_room_idx ON matches (room_id);

CREATE TABLE IF NOT EXISTS match_players (
  match_id    INT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  seat        INT NOT NULL CHECK (seat BETWEEN 0 AND 3),
  player_id   INT REFERENCES players(id),         -- NULL for AI seats
  name        TEXT NOT NULL,
  is_ai       BOOLEAN NOT NULL,
  total_score INT NOT NULL DEFAULT 0,
  PRIMARY KEY (match_id, seat)
);

CREATE TABLE IF NOT EXISTS rounds (
  id           SERIAL PRIMARY KEY,
  match_id     INT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
  round_number INT NOT NULL,
  wild_rank    INT,
  end_type     TEXT,                              -- perfect | set_only | normal | deck_exhausted
  closer_seat  INT,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  ended_at     TIMESTAMPTZ,
  UNIQUE (match_id, round_number)
);

CREATE TABLE IF NOT EXISTS round_scores (
  round_id     INT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  seat         INT NOT NULL,
  score_before INT NOT NULL,
  delta        INT NOT NULL,
  score_after  INT NOT NULL,
  PRIMARY KEY (round_id, seat)
);

-- Append-only log of every action. Cards are short codes such as 7♠ or J♦.
CREATE TABLE IF NOT EXISTS moves (
  id          BIGSERIAL PRIMARY KEY,
  round_id    INT NOT NULL REFERENCES rounds(id) ON DELETE CASCADE,
  turn_number INT NOT NULL,
  seat        INT NOT NULL,
  action      TEXT NOT NULL,   -- draw_deck | take_discard | meld | discard | close
  payload     JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS moves_round_idx ON moves (round_id, turn_number);

-- Latest full server-side state of each running match (deck order and hands included).
CREATE TABLE IF NOT EXISTS match_state (
  match_id   INT PRIMARY KEY REFERENCES matches(id) ON DELETE CASCADE,
  version    INT NOT NULL DEFAULT 1,
  state      JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
