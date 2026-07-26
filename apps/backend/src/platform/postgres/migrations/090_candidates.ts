import { sql, type Kysely } from "kysely";

// PKG-301 (candidates): candidates table — schema manifest row #18
// (contract §6). One immutable row per real git commit the runtime
// produced from a provisioned workspace, PLUS its verify receipt for that
// exact SHA (the package spec forbids a second table just for verify
// receipts, so the receipt columns live here). Application code runs the
// commit AND the verify subprocess BEFORE ever touching this table, then
// inserts the fully-populated row in the SAME transaction as the task
// status transition (AC7) — so there is no in-DB lifecycle to mutate and
// this table is a pure INSERT-only append log, exactly like PKG-200's
// `artifacts` table (see 060_artifacts.ts for the identical trigger
// mechanism).
//
// Invariants at the storage layer:
// - append-only: a trigger rejects ALL UPDATE and DELETE, unconditionally;
// - candidate_sha/base_sha/expected_target_sha are 40-hex git SHAs;
// - intent_digest/diff_digest are sha256 hex digests.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("candidates")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("task_id", "uuid", (col) => col.notNull())
    .addColumn("attempt_id", "uuid", (col) => col.notNull())
    .addColumn("task_version", "integer", (col) => col.notNull())
    .addColumn("intent_version", "integer", (col) => col.notNull())
    .addColumn("intent_digest", "text", (col) => col.notNull())
    .addColumn("plan_artifact_id", "uuid", (col) => col.notNull())
    .addColumn("base_sha", "text", (col) => col.notNull())
    .addColumn("expected_target_sha", "text")
    .addColumn("candidate_sha", "text", (col) => col.notNull())
    .addColumn("diff_digest", "text", (col) => col.notNull())
    .addColumn("workspace_relative_ref", "text", (col) => col.notNull())
    .addColumn("producer_attempt_id", "uuid", (col) => col.notNull())
    .addColumn("producer_session_id", "text", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("verify_command", "text", (col) => col.notNull())
    .addColumn("verify_config_digest", "text", (col) => col.notNull())
    .addColumn("verify_exit_code", "integer", (col) => col.notNull())
    .addColumn("verify_started_at", "timestamptz", (col) => col.notNull())
    .addColumn("verify_finished_at", "timestamptz", (col) => col.notNull())
    .addColumn("verify_output_ref", "text", (col) => col.notNull())
    .addColumn("verify_output_truncated", "boolean", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .execute();

  await sql`
    ALTER TABLE candidates
    ADD CONSTRAINT candidates_status_check
    CHECK (status IN ('verified', 'verify-failed'))
  `.execute(db);
  await sql`
    ALTER TABLE candidates
    ADD CONSTRAINT candidates_base_sha_check
    CHECK (base_sha ~ '^[0-9a-f]{40}$')
  `.execute(db);
  await sql`
    ALTER TABLE candidates
    ADD CONSTRAINT candidates_expected_target_sha_check
    CHECK (expected_target_sha IS NULL OR expected_target_sha ~ '^[0-9a-f]{40}$')
  `.execute(db);
  await sql`
    ALTER TABLE candidates
    ADD CONSTRAINT candidates_candidate_sha_check
    CHECK (candidate_sha ~ '^[0-9a-f]{40}$')
  `.execute(db);
  await sql`
    ALTER TABLE candidates
    ADD CONSTRAINT candidates_diff_digest_check
    CHECK (diff_digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  await sql`
    ALTER TABLE candidates
    ADD CONSTRAINT candidates_intent_digest_check
    CHECK (intent_digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  // Exactly one candidate row per attempt (AC6: retry either reuses the
  // prior candidate or creates an explicit new identity for the NEXT
  // attempt id — never a second candidate for the SAME attempt).
  await sql`
    ALTER TABLE candidates
    ADD CONSTRAINT candidates_attempt_unique UNIQUE (task_id, attempt_id)
  `.execute(db);

  await sql`
    CREATE INDEX candidates_task_idx ON candidates (task_id)
  `.execute(db);

  // Append-only enforcement (AC5, same mechanism as PKG-200's artifacts
  // table — see 060_artifacts.ts).
  await sql`
    CREATE FUNCTION candidates_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'candidates is append-only (PKG-301)';
    END;
    $$
  `.execute(db);
  await sql`
    CREATE TRIGGER candidates_append_only
    BEFORE UPDATE OR DELETE ON candidates
    FOR EACH ROW EXECUTE FUNCTION candidates_append_only()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP TRIGGER IF EXISTS candidates_append_only ON candidates
  `.execute(db);
  await sql`DROP FUNCTION IF EXISTS candidates_append_only`.execute(db);
  await db.schema.dropTable("candidates").execute();
}
