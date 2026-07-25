import { sql, type Kysely } from "kysely";

// PKG-021 (projects): projects + intent_versions — schema manifest rows #1
// and #2 (contract §6).
//
// Invariants at the storage layer (no JSONB-hidden rules):
// - exactly one active intent version per project, by construction: the
//   project row carries active_intent_version and a DEFERRED composite FK
//   proves it points at a real version of THIS project (deferred so the
//   create transaction can insert the project before its v1 row; the CAS
//   update before the new row relies on the same deferral — both are
//   validated at commit);
// - intent_versions is append-only: a trigger rejects UPDATE and DELETE;
// - versions form a strict parent chain (parent = version - 1, v1 has none);
// - every version carries author, sha256 digest, non-empty reason and the
//   canonical payload document.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("projects")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("name", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("active_intent_version", "integer", (col) => col.notNull())
    .execute();

  await db.schema
    .createTable("intent_versions")
    .addColumn("project_id", "uuid", (col) =>
      col.notNull().references("projects.id"),
    )
    .addColumn("version", "integer", (col) => col.notNull())
    .addColumn("parent_version", "integer")
    .addColumn("author_session_id", "uuid", (col) => col.notNull())
    .addColumn("digest", "text", (col) => col.notNull())
    .addColumn("reason", "text", (col) => col.notNull())
    .addColumn("payload", "jsonb", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addPrimaryKeyConstraint("intent_versions_pk", ["project_id", "version"])
    .execute();

  await sql`
    ALTER TABLE projects
    ADD CONSTRAINT projects_name_check CHECK (length(name) > 0)
  `.execute(db);
  await sql`
    ALTER TABLE projects
    ADD CONSTRAINT projects_active_intent_version_check
    CHECK (active_intent_version >= 1)
  `.execute(db);

  await sql`
    ALTER TABLE intent_versions
    ADD CONSTRAINT intent_versions_version_check CHECK (version >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE intent_versions
    ADD CONSTRAINT intent_versions_parent_chain_check
    CHECK (
      (version = 1 AND parent_version IS NULL)
      OR (version > 1 AND parent_version = version - 1)
    )
  `.execute(db);
  await sql`
    ALTER TABLE intent_versions
    ADD CONSTRAINT intent_versions_digest_check
    CHECK (digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  await sql`
    ALTER TABLE intent_versions
    ADD CONSTRAINT intent_versions_reason_check CHECK (length(reason) > 0)
  `.execute(db);

  // One active version per project, and it must exist and belong to the
  // project. DEFERRABLE INITIALLY DEFERRED: validated at commit, so the
  // atomic create (project + v1 in one transaction) and the CAS activation
  // (flip first, insert the new row second) both pass.
  await sql`
    ALTER TABLE projects
    ADD CONSTRAINT projects_active_intent_fk
    FOREIGN KEY (id, active_intent_version)
    REFERENCES intent_versions (project_id, version)
    DEFERRABLE INITIALLY DEFERRED
  `.execute(db);

  // Append-only, mechanically: history is never rewritten (contract §8).
  await sql`
    CREATE FUNCTION intent_versions_append_only() RETURNS trigger
    LANGUAGE plpgsql AS $$
    BEGIN
      RAISE EXCEPTION 'intent_versions is append-only';
    END;
    $$
  `.execute(db);
  await sql`
    CREATE TRIGGER intent_versions_append_only
    BEFORE UPDATE OR DELETE ON intent_versions
    FOR EACH ROW EXECUTE FUNCTION intent_versions_append_only()
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    DROP TRIGGER IF EXISTS intent_versions_append_only ON intent_versions
  `.execute(db);
  await sql`DROP FUNCTION IF EXISTS intent_versions_append_only`.execute(db);
  // Break the circular FK explicitly, then drop in dependency order.
  await sql`
    ALTER TABLE projects DROP CONSTRAINT IF EXISTS projects_active_intent_fk
  `.execute(db);
  await db.schema.dropTable("intent_versions").execute();
  await db.schema.dropTable("projects").execute();
}
