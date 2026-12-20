CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE TABLE IF NOT EXISTS applicants (
 id text PRIMARY KEY, name text NOT NULL, dob date NOT NULL, photo_url text NOT NULL DEFAULT '',
 district_preferences text[] NOT NULL, needs_ground_floor boolean NOT NULL DEFAULT false,
 needs_scribe boolean NOT NULL DEFAULT false, fee_waived boolean NOT NULL DEFAULT false,
 applied_at timestamptz NOT NULL DEFAULT now(), status text NOT NULL DEFAULT 'pending'
);
CREATE TABLE IF NOT EXISTS payments (
 id text PRIMARY KEY, applicant_id text NOT NULL REFERENCES applicants(id), purpose text NOT NULL,
 gateway_key text NOT NULL UNIQUE, amount integer NOT NULL, status text NOT NULL DEFAULT 'pending',
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(applicant_id,purpose)
);
CREATE TABLE IF NOT EXISTS centres (
 id text PRIMARY KEY, district text NOT NULL, ground_floor_capacity integer NOT NULL,
 cancelled boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS centre_shifts (
 centre_id text NOT NULL REFERENCES centres(id), shift integer NOT NULL CHECK (shift BETWEEN 1 AND 3),
 capacity integer NOT NULL CHECK (capacity >= 0), PRIMARY KEY(centre_id,shift)
);
CREATE TABLE IF NOT EXISTS allocations (
 applicant_id text PRIMARY KEY REFERENCES applicants(id), centre_id text NOT NULL, shift integer NOT NULL,
 ground_floor boolean NOT NULL, revision integer NOT NULL DEFAULT 1,
 FOREIGN KEY(centre_id,shift) REFERENCES centre_shifts(centre_id,shift)
);
CREATE TABLE IF NOT EXISTS cards (
 applicant_id text NOT NULL REFERENCES applicants(id), revision integer NOT NULL,
 status text NOT NULL DEFAULT 'queued', object_key text, issued_at timestamptz,
 PRIMARY KEY(applicant_id,revision)
);
CREATE TABLE IF NOT EXISTS batches (
 id text PRIMARY KEY, hub_id text NOT NULL, status text NOT NULL DEFAULT 'open', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS sheets (
 id text PRIMARY KEY, applicant_id text NOT NULL REFERENCES applicants(id), shift integer NOT NULL,
 batch_id text NOT NULL REFERENCES batches(id), checksum text NOT NULL, object_key text NOT NULL,
 answers jsonb, status text NOT NULL DEFAULT 'uploaded', UNIQUE(applicant_id)
);
CREATE TABLE IF NOT EXISTS attendance (
 applicant_id text PRIMARY KEY REFERENCES applicants(id), present boolean NOT NULL, observed_at timestamptz NOT NULL,
 source_id text NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS answer_keys (
 shift integer NOT NULL, version integer NOT NULL, answers jsonb NOT NULL,
 status text NOT NULL, PRIMARY KEY(shift,version)
);
CREATE TABLE IF NOT EXISTS objections (
 id text PRIMARY KEY, applicant_id text NOT NULL REFERENCES applicants(id), shift integer NOT NULL,
 question integer NOT NULL, payment_id text NOT NULL UNIQUE REFERENCES payments(id),
 status text NOT NULL DEFAULT 'pending', refund_key text UNIQUE
);
CREATE TABLE IF NOT EXISTS refunds (
 objection_id text PRIMARY KEY REFERENCES objections(id), gateway_key text NOT NULL UNIQUE,
 status text NOT NULL DEFAULT 'pending', created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS scores (
 applicant_id text NOT NULL REFERENCES applicants(id), key_version integer NOT NULL,
 sheet_id text NOT NULL REFERENCES sheets(id), raw numeric(8,2) NOT NULL,
 wrong integer NOT NULL, scored_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(applicant_id,key_version)
);
CREATE TABLE IF NOT EXISTS result_revisions (
 id integer PRIMARY KEY, reason text NOT NULL, release_at timestamptz NOT NULL,
 status text NOT NULL DEFAULT 'preparing', snapshot_key text, snapshot_hash text, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS results (
 revision integer NOT NULL REFERENCES result_revisions(id), applicant_id text NOT NULL REFERENCES applicants(id),
 sheet_id text NOT NULL REFERENCES sheets(id), key_version integer NOT NULL,
 normalisation_version integer NOT NULL, raw numeric(8,2) NOT NULL,
 normalised numeric(8,2) NOT NULL, rank integer NOT NULL,
 PRIMARY KEY(revision,applicant_id)
);
CREATE TABLE IF NOT EXISTS notifications (
 id text PRIMARY KEY, applicant_id text NOT NULL REFERENCES applicants(id),
 channel text NOT NULL, topic text NOT NULL, status text NOT NULL DEFAULT 'queued',
 vendor_key text NOT NULL UNIQUE, UNIQUE(applicant_id,channel,topic)
);
CREATE TABLE IF NOT EXISTS vendor_receipts (
 vendor_key text PRIMARY KEY, channel text NOT NULL, accepted_at timestamptz NOT NULL DEFAULT now(),
 delivered_at timestamptz, dropped boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS outbox (
 id bigserial PRIMARY KEY, type text NOT NULL, version integer NOT NULL DEFAULT 1,
 aggregate_id text NOT NULL, payload jsonb NOT NULL, correlation_id text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), delivered_at timestamptz
);
CREATE TABLE IF NOT EXISTS inbox (consumer text NOT NULL, event_id bigint NOT NULL, PRIMARY KEY(consumer,event_id));
CREATE TABLE IF NOT EXISTS clock (id integer PRIMARY KEY DEFAULT 1, "current_time" timestamptz);
INSERT INTO clock(id,"current_time") VALUES(1,NULL) ON CONFLICT DO NOTHING;
CREATE INDEX IF NOT EXISTS ix_alloc_centre_shift ON allocations(centre_id,shift);
CREATE INDEX IF NOT EXISTS ix_outbox_pending ON outbox(id) WHERE delivered_at IS NULL;

CREATE INDEX IF NOT EXISTS ix_outbox_priority ON outbox ((type='PhotoChanged') DESC,id) WHERE delivered_at IS NULL;
