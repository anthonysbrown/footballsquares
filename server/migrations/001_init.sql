CREATE TABLE teams (
  id         serial PRIMARY KEY,
  name       text NOT NULL,
  abbr       text NOT NULL,
  logo_url   text,
  color      text NOT NULL DEFAULT '#334155',
  alt_color  text NOT NULL DEFAULT '#e2e8f0',
  espn_key   text UNIQUE
);

CREATE TABLE games (
  id             serial PRIMARY KEY,
  name           text NOT NULL,
  home_team_id   int NOT NULL REFERENCES teams ON DELETE RESTRICT,
  away_team_id   int NOT NULL REFERENCES teams ON DELETE RESTRICT,
  kickoff_at     timestamptz,
  status         text NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','live','halftime','final')),
  period         int  NOT NULL DEFAULT 0 CHECK (period BETWEEN 0 AND 20),
  clock          text,
  home_score     int  NOT NULL DEFAULT 0 CHECK (home_score >= 0),
  away_score     int  NOT NULL DEFAULT 0 CHECK (away_score >= 0),
  score_source   text NOT NULL DEFAULT 'manual' CHECK (score_source IN ('manual','espn')),
  espn_league    text,
  espn_event_id  text,
  last_synced_at timestamptz,
  sync_error     text,
  created_at     timestamptz NOT NULL DEFAULT now(),
  CHECK (home_team_id <> away_team_id)
);

-- Cumulative score at each payout checkpoint.
CREATE TABLE game_scores (
  game_id int  NOT NULL REFERENCES games ON DELETE CASCADE,
  period  text NOT NULL CHECK (period IN ('q1','half','q3','final')),
  home    int  NOT NULL CHECK (home >= 0),
  away    int  NOT NULL CHECK (away >= 0),
  PRIMARY KEY (game_id, period)
);

CREATE TABLE boards (
  id              serial PRIMARY KEY,
  slug            text NOT NULL UNIQUE,
  game_id         int  NOT NULL REFERENCES games ON DELETE RESTRICT,
  name            text NOT NULL,
  price_cents     int  NOT NULL CHECK (price_cents >= 0),
  status          text NOT NULL DEFAULT 'open' CHECK (status IN ('open','locked','archived')),
  visible         boolean NOT NULL DEFAULT false,
  number_mode     text NOT NULL DEFAULT 'single' CHECK (number_mode IN ('single','quarter')),
  payout_type     text NOT NULL DEFAULT 'percent' CHECK (payout_type IN ('fixed','percent')),
  reverse_enabled boolean NOT NULL DEFAULT false,
  notes           text NOT NULL DEFAULT '',
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX boards_game_idx ON boards (game_id);

CREATE TABLE participants (
  id         serial PRIMARY KEY,
  board_id   int  NOT NULL REFERENCES boards ON DELETE CASCADE,
  name       text NOT NULL,
  initials   text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, board_id)
);
CREATE UNIQUE INDEX participants_name_idx ON participants (board_id, lower(name));

-- A row exists only for a claimed square, so the primary key is what makes a
-- double claim impossible. Payment is tracked per square so that somebody who
-- has paid and then takes more squares shows the right balance.
CREATE TABLE squares (
  board_id       int NOT NULL REFERENCES boards ON DELETE CASCADE,
  row            int NOT NULL CHECK (row BETWEEN 0 AND 9),
  col            int NOT NULL CHECK (col BETWEEN 0 AND 9),
  participant_id int NOT NULL,
  paid           boolean NOT NULL DEFAULT false,
  claimed_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (board_id, row, col),
  FOREIGN KEY (participant_id, board_id) REFERENCES participants (id, board_id) ON DELETE CASCADE
);
CREATE INDEX squares_participant_idx ON squares (participant_id);

CREATE TABLE number_assignments (
  board_id int  NOT NULL REFERENCES boards ON DELETE CASCADE,
  period   text NOT NULL CHECK (period IN ('all','q1','half','q3','final')),
  axis     text NOT NULL CHECK (axis IN ('home','away')),
  position int  NOT NULL CHECK (position BETWEEN 0 AND 9),
  digit    int  NOT NULL CHECK (digit BETWEEN 0 AND 9),
  PRIMARY KEY (board_id, period, axis, position),
  UNIQUE (board_id, period, axis, digit)
);

CREATE TABLE payouts (
  board_id int  NOT NULL REFERENCES boards ON DELETE CASCADE,
  period   text NOT NULL CHECK (period IN ('q1','half','q3','final')),
  kind     text NOT NULL CHECK (kind IN ('standard','reverse')),
  value    int  NOT NULL CHECK (value >= 0), -- cents (fixed) or basis points (percent)
  PRIMARY KEY (board_id, period, kind)
);

-- Derived from scores + numbers + squares; rebuilt whenever any of those change.
CREATE TABLE winners (
  board_id       int  NOT NULL REFERENCES boards ON DELETE CASCADE,
  period         text NOT NULL CHECK (period IN ('q1','half','q3','final')),
  kind           text NOT NULL CHECK (kind IN ('standard','reverse')),
  row            int  NOT NULL,
  col            int  NOT NULL,
  home_score     int  NOT NULL,
  away_score     int  NOT NULL,
  participant_id int  REFERENCES participants ON DELETE SET NULL,
  amount_cents   int  NOT NULL,
  PRIMARY KEY (board_id, period, kind)
);

CREATE TABLE admin_settings (
  key   text PRIMARY KEY,
  value text NOT NULL
);
