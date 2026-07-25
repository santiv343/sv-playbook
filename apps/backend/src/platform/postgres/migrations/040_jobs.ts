import { sql, type Kysely } from "kysely";

// PKG-101 (jobs): jobs, job_steps, job_attempts, job_events — schema
// manifest rows #8–#11 (contract §6), the single durable job engine (§12).
//
// Invariants at the storage layer (no JSONB-hidden rules):
// - statuses are exactly the canonical contract §7 sets (CHECK constraints);
// - effect keys are globally unique, so a completed effect is never
//   represented twice (effect-key idempotency without an idempotency table);
// - effect states are exactly not-started | completed | ambiguous;
// - job_attempts and job_events are append-only: triggers reject UPDATE and
//   DELETE, so the audit is never rewritten;
// - job_events.sequence is identity-assigned and strictly increasing per
//   insert order; job/step lifecycle events live here, and the app_events
//   mirror carries the same fact for SSE consumers (write path, same
//   transaction).
const JOB_STATUSES = [
  "pending",
  "running",
  "waiting-human",
  "blocked",
  "succeeded",
  "failed",
  "cancelled",
];
const JOB_STEP_STATUSES = [
  "pending",
  "claimed",
  "running",
  "blocked",
  "succeeded",
  "failed",
  "cancelled",
];
const EFFECT_STATES = ["not-started", "completed", "ambiguous"];
const ATTEMPT_OUTCOMES = [
  "succeeded",
  "failed",
  "ambiguous",
  "expired",
  "cancelled",
];
const JOB_EVENT_TYPES = [
  "JobCreated",
  "JobStatusChanged",
  "JobStepStatusChanged",
  "JobEffectAmbiguous",
];

function quoted(values: readonly string[]): string {
  return values.map((value) => `'${value}'`).join(", ");
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("jobs")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("version", "integer", (col) => col.notNull())
    .addColumn("input", "jsonb", (col) => col.notNull())
    .addColumn("result", "jsonb")
    .addColumn("detail", "text")
    .addColumn("created_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn("updated_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await db.schema
    .createTable("job_steps")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("job_id", "uuid", (col) =>
      col.notNull().references("jobs.id"),
    )
    .addColumn("seq", "integer", (col) => col.notNull())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("version", "integer", (col) => col.notNull())
    .addColumn("input", "jsonb", (col) => col.notNull())
    .addColumn("effect_key", "text", (col) => col.notNull().unique())
    .addColumn("effect_state", "text", (col) => col.notNull())
    .addColumn("effect_receipt", "jsonb")
    .addColumn("current_attempt", "integer", (col) =>
      col.notNull().defaultTo(0),
    )
    .addColumn("lease_owner", "text")
    .addColumn("lease_expires_at", "timestamptz")
    .addColumn("attempt_started_at", "timestamptz")
    .addColumn("available_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn("created_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn("updated_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .execute();

  await db.schema
    .createTable("job_attempts")
    .addColumn("step_id", "uuid", (col) =>
      col.notNull().references("job_steps.id"),
    )
    .addColumn("attempt", "integer", (col) => col.notNull())
    .addColumn("worker_id", "text", (col) => col.notNull())
    .addColumn("started_at", "timestamptz", (col) => col.notNull())
    .addColumn("finished_at", "timestamptz", (col) => col.notNull())
    .addColumn("outcome", "text", (col) => col.notNull())
    .addColumn("detail", "text")
    .addPrimaryKeyConstraint("job_attempts_pk", ["step_id", "attempt"])
    .execute();

  await db.schema
    .createTable("job_events")
    .addColumn("sequence", sql`bigint generated always as identity`, (col) =>
      col.primaryKey(),
    )
    .addColumn("event_id", "uuid", (col) => col.notNull().unique())
    .addColumn("job_id", "uuid", (col) =>
      col.notNull().references("jobs.id"),
    )
    .addColumn("step_id", "uuid", (col) => col.references("job_steps.id"))
    .addColumn("event_type", "text", (col) => col.notNull())
    .addColumn("occurred_at", "timestamptz", (col) =>
      col.notNull().defaultTo(sql`now()`),
    )
    .addColumn("payload", "jsonb", (col) => col.notNull())
    .execute();

  // Canonical vocabularies, enforced mechanically (contract §7/§12).
  await sql`
    ALTER TABLE jobs
    ADD CONSTRAINT jobs_status_check
    CHECK (status IN (${sql.raw(quoted(JOB_STATUSES))}))
  `.execute(db);
  await sql`
    ALTER TABLE jobs
    ADD CONSTRAINT jobs_version_check CHECK (version >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE job_steps
    ADD CONSTRAINT job_steps_status_check
    CHECK (status IN (${sql.raw(quoted(JOB_STEP_STATUSES))}))
  `.execute(db);
  await sql`
    ALTER TABLE job_steps
    ADD CONSTRAINT job_steps_effect_state_check
    CHECK (effect_state IN (${sql.raw(quoted(EFFECT_STATES))}))
  `.execute(db);
  await sql`
    ALTER TABLE job_steps
    ADD CONSTRAINT job_steps_version_check CHECK (version >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE job_steps
    ADD CONSTRAINT job_steps_current_attempt_check CHECK (current_attempt >= 0)
  `.execute(db);
  await sql`
    ALTER TABLE job_steps
    ADD CONSTRAINT job_steps_job_seq_unique UNIQUE (job_id, seq)
  `.execute(db);
  await sql`
    ALTER TABLE job_attempts
    ADD CONSTRAINT job_attempts_outcome_check
    CHECK (outcome IN (${sql.raw(quoted(ATTEMPT_OUTCOMES))}))
  `.execute(db);
  await sql`
    ALTER TABLE job_attempts
    ADD CONSTRAINT job_attempts_attempt_check CHECK (attempt >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE job_events
    ADD CONSTRAINT job_events_event_type_check
    CHECK (event_type IN (${sql.raw(quoted(JOB_EVENT_TYPES))}))
  `.execute(db);

  // Claim/sweep indexes: the worker polls claimable steps and expired leases.
  await sql`
    CREATE INDEX job_steps_claimable_idx
    ON job_steps (available_at)
    WHERE status = 'pending'
  `.execute(db);
  await sql`
    CREATE INDEX job_steps_lease_expiry_idx
    ON job_steps (lease_expires_at)
    WHERE status IN ('claimed', 'running')
  `.execute(db);
  await sql`
    CREATE INDEX job_events_job_idx ON job_events (job_id, sequence)
  `.execute(db);

  // Append-only audit, mechanically: history is never rewritten (§12).
  await sql`
    CREATE FUNCTION job_attempts_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'job_attempts is append-only';
    END;
    $$
  `.execute(db);
  await sql`
    CREATE TRIGGER job_attempts_append_only
    BEFORE UPDATE OR DELETE ON job_attempts
    FOR EACH ROW EXECUTE FUNCTION job_attempts_append_only()
  `.execute(db);
  await sql`
    CREATE FUNCTION job_events_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'job_events is append-only';
    END;
    $$
  `.execute(db);
  await sql`
    CREATE TRIGGER job_events_append_only
    BEFORE UPDATE OR DELETE ON job_events
    FOR EACH ROW EXECUTE FUNCTION job_events_append_only()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP TRIGGER IF EXISTS job_events_append_only ON job_events
  `.execute(db);
  await sql`DROP FUNCTION IF EXISTS job_events_append_only`.execute(db);
  await sql`
    DROP TRIGGER IF EXISTS job_attempts_append_only ON job_attempts
  `.execute(db);
  await sql`DROP FUNCTION IF EXISTS job_attempts_append_only`.execute(db);
  await db.schema.dropTable("job_events").execute();
  await db.schema.dropTable("job_attempts").execute();
  await db.schema.dropTable("job_steps").execute();
  await db.schema.dropTable("jobs").execute();
}
