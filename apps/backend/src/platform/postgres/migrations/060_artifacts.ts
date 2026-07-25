import { sql, type Kysely } from "kysely";

// PKG-200 (artifacts): artifacts table — schema manifest row #13 (contract
// §6). The single application table for immutable, typed, digested artifacts
// linked to exact producer, intent and lineage.
//
// Invariants at the storage layer (no JSONB-hidden rules):
// - artifacts are append-only: a trigger rejects UPDATE and DELETE;
// - every artifact has a kind from a known set (CHECK);
// - the digest is a sha256 hex string;
// - producer principal is 'agent' or 'human' (contract §4);
// - every artifact references its project (FK) and the exact intent version
//   and digest (sha256 CHECK);
// - lineage is preserved through parent_artifact_ids (array of uuid refs;
//   integrity is application-enforced via verifyLineage since Postgres does
//   not support FK on array elements);
// - each artifact carries a schema version for the value document (non-empty).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("artifacts")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("schema_version", "text", (col) => col.notNull())
    .addColumn("value", "jsonb", (col) => col.notNull())
    .addColumn("digest", "text", (col) => col.notNull())
    .addColumn("producer_principal", "text", (col) => col.notNull())
    .addColumn("producer_attempt_id", "uuid", (col) => col.notNull())
    .addColumn("parent_artifact_ids", sql`uuid[]`, (col) =>
      col.notNull().defaultTo(sql`'{}'`),
    )
    .addColumn("project_id", "uuid", (col) =>
      col.notNull().references("projects.id"),
    )
    .addColumn("intent_version", "integer", (col) => col.notNull())
    .addColumn("intent_digest", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .execute();

  await sql`
    ALTER TABLE artifacts
    ADD CONSTRAINT artifacts_kind_check
    CHECK (kind IN ('planning-cycle-v1'))
  `.execute(db);
  await sql`
    ALTER TABLE artifacts
    ADD CONSTRAINT artifacts_schema_version_check
    CHECK (length(schema_version) > 0)
  `.execute(db);
  await sql`
    ALTER TABLE artifacts
    ADD CONSTRAINT artifacts_digest_check
    CHECK (digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  await sql`
    ALTER TABLE artifacts
    ADD CONSTRAINT artifacts_producer_principal_check
    CHECK (producer_principal IN ('agent', 'human'))
  `.execute(db);
  await sql`
    ALTER TABLE artifacts
    ADD CONSTRAINT artifacts_intent_digest_check
    CHECK (intent_digest ~ '^[0-9a-f]{64}$')
  `.execute(db);

  // AC4: stage vocabulary CHECK at storage for planning-cycle-v1 rows
  // (contract §7: canonical vocabularies must be re-checked at storage).
  // Only applies to planning-cycle-v1 so it does not constrain other future
  // artifact kinds with their own value shapes.
  await sql`
    ALTER TABLE artifacts
    ADD CONSTRAINT artifacts_stage_check
    CHECK (
      kind != 'planning-cycle-v1'
      OR (value->>'stage' IN ('intent-snapshot','planned','refuted','decided'))
    )
  `.execute(db);

  await sql`
    CREATE INDEX artifacts_project_idx ON artifacts (project_id)
  `.execute(db);
  await sql`
    CREATE INDEX artifacts_kind_idx ON artifacts (kind)
  `.execute(db);
  await sql`
    CREATE INDEX artifacts_created_at_idx ON artifacts (created_at)
  `.execute(db);

  // Append-only enforcement (contract §16, REQ-016)
  await sql`
    CREATE FUNCTION artifacts_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'artifacts is append-only (PKG-200)';
    END;
    $$
  `.execute(db);
  await sql`
    CREATE TRIGGER artifacts_append_only
    BEFORE UPDATE OR DELETE ON artifacts
    FOR EACH ROW EXECUTE FUNCTION artifacts_append_only()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP TRIGGER IF EXISTS artifacts_append_only ON artifacts
  `.execute(db);
  await sql`DROP FUNCTION IF EXISTS artifacts_append_only`.execute(db);
  await db.schema.dropTable("artifacts").execute();
}
