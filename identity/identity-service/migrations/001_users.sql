-- identity-service schema. The service runs this file on each start-up. It is idempotent.
CREATE TABLE IF NOT EXISTS users (
  user_id            text PRIMARY KEY,
  email              text NOT NULL UNIQUE CHECK (email = lower(email)),
  password_hash      text NOT NULL,
  name               text NOT NULL,
  role               text NOT NULL DEFAULT 'CUSTOMER' CHECK (role IN ('CUSTOMER', 'AGENT')),
  pin                text CHECK (pin ~ '^[0-9]{4}$'),
  units_distance     text NOT NULL DEFAULT 'MI' CHECK (units_distance IN ('MI', 'KM')),
  units_temperature  text NOT NULL DEFAULT 'F' CHECK (units_temperature IN ('F', 'C')),
  phone              text,
  tier               text,
  crm_contact_id     text,
  data_pack_id       text,
  created_at         timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS users_data_pack_id_idx ON users (data_pack_id);
CREATE INDEX IF NOT EXISTS users_created_at_idx ON users (created_at DESC);
