-- aftersales-service schema. Idempotent: the service runs it on start-up.

-- Owner projection, from VehicleEnrolled / VehicleUnenrolled (topic vehicle.lifecycle.v1).
CREATE TABLE IF NOT EXISTS owners (
    vin            text PRIMARY KEY,
    owner_user_id  text NOT NULL,
    powertrain     text NOT NULL,
    model          text,
    nickname       text,
    data_pack_id   text,
    updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS owners_owner_user_id_idx ON owners (owner_user_id);
CREATE INDEX IF NOT EXISTS owners_data_pack_id_idx ON owners (data_pack_id);

-- Maintenance record of each enrolled car. plan = the maintenance body without odometerMi.
CREATE TABLE IF NOT EXISTS maintenance_records (
    vin            text PRIMARY KEY,
    odometer_mi    integer NOT NULL,
    plan           jsonb NOT NULL,
    data_pack_id   text,
    created_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS maintenance_records_data_pack_id_idx ON maintenance_records (data_pack_id);

CREATE TABLE IF NOT EXISTS service_requests (
    request_id          text PRIMARY KEY,
    vin                 text NOT NULL,
    owner_user_id       text NOT NULL,
    status              text NOT NULL CHECK (status IN ('REQUESTED', 'CONFIRMED', 'DECLINED')),
    service_center_id   text NOT NULL,
    preferred_date      date NOT NULL,
    item_ids            jsonb NOT NULL DEFAULT '[]'::jsonb,
    notes               text,
    channel             text NOT NULL CHECK (channel IN ('APP', 'CARE')),
    actor               text,
    dms_appointment_id  text,
    dms_fault           text,
    scheduled_date      date,
    dealer_name         text,
    data_pack_id        text,
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS service_requests_vin_idx ON service_requests (vin, created_at DESC);
CREATE INDEX IF NOT EXISTS service_requests_data_pack_id_idx ON service_requests (data_pack_id);

-- Idempotent consumer: one row per applied eventId.
CREATE TABLE IF NOT EXISTS processed_events (
    event_id      text PRIMARY KEY,
    event_type    text NOT NULL,
    processed_at  timestamptz NOT NULL DEFAULT now()
);
