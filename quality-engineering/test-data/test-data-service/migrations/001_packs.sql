-- Data packs and their manifests. Idempotent.
CREATE TABLE IF NOT EXISTS packs (
    pack_id        text PRIMARY KEY,
    template       text        NOT NULL,
    label          text,
    status         text        NOT NULL,
    request        jsonb       NOT NULL,
    manifest       jsonb       NOT NULL,
    error          text,
    teardown       jsonb,
    correlation_id text,
    created_at     timestamptz NOT NULL DEFAULT now(),
    updated_at     timestamptz NOT NULL DEFAULT now(),
    ready_at       timestamptz,
    expires_at     timestamptz
);

CREATE INDEX IF NOT EXISTS packs_status_idx ON packs (status, created_at DESC);
CREATE INDEX IF NOT EXISTS packs_expiry_idx ON packs (expires_at) WHERE status = 'READY';
