-- vehicle-service schema. Idempotent: the service runs every file on each start-up.

CREATE TABLE IF NOT EXISTS vehicles (
  vin            text PRIMARY KEY,
  owner_user_id  text        NOT NULL,
  model          text        NOT NULL,
  trim           text,
  year           integer     NOT NULL,
  color          text,
  powertrain     text        NOT NULL CHECK (powertrain IN ('EV', 'ICE', 'HYBRID')),
  nickname       text        NOT NULL,
  image_key      text        NOT NULL,
  data_pack_id   text,
  enrolled_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vehicles_owner_idx ON vehicles (owner_user_id);
CREATE INDEX IF NOT EXISTS vehicles_pack_idx ON vehicles (data_pack_id) WHERE data_pack_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS commands (
  command_id      text PRIMARY KEY,
  vin             text        NOT NULL REFERENCES vehicles (vin) ON DELETE CASCADE,
  owner_user_id   text        NOT NULL,
  type            text        NOT NULL,
  status          text        NOT NULL CHECK (status IN ('QUEUED', 'PENDING', 'SUCCEEDED', 'FAILED')),
  reason          text,
  tsp_command_id  text        NOT NULL,
  actor           text        NOT NULL,
  poll_count      integer     NOT NULL DEFAULT 0,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  completed_at    timestamptz,
  data_pack_id    text
);
CREATE INDEX IF NOT EXISTS commands_vin_created_idx ON commands (vin, created_at DESC);
CREATE INDEX IF NOT EXISTS commands_pack_idx ON commands (data_pack_id) WHERE data_pack_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS trips (
  trip_id          text PRIMARY KEY,
  vin              text             NOT NULL REFERENCES vehicles (vin) ON DELETE CASCADE,
  started_at       timestamptz      NOT NULL,
  ended_at         timestamptz      NOT NULL,
  distance_mi      double precision NOT NULL,
  duration_min     integer          NOT NULL,
  avg_mph          double precision NOT NULL,
  efficiency       double precision NOT NULL,
  efficiency_unit  text             NOT NULL CHECK (efficiency_unit IN ('MI_PER_KWH', 'MPG')),
  data_pack_id     text
);
CREATE INDEX IF NOT EXISTS trips_vin_started_idx ON trips (vin, started_at DESC);
CREATE INDEX IF NOT EXISTS trips_pack_idx ON trips (data_pack_id) WHERE data_pack_id IS NOT NULL;
