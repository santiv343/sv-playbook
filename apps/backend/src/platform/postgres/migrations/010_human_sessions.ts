import { sql, type Kysely } from "kysely";

// PKG-020 (identity): human_sessions — the only identity table (schema
// manifest #3, contract §6). One table holds both credential kinds:
// bootstrap rows carry the one-use bootstrap token hash and are consumed on
// redemption; session rows carry the live session token hash and expire or
// get revoked. Only SHA-256 hashes are ever stored, never raw tokens.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("human_sessions")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("kind", "text", (col) => col.notNull())
    .addColumn("token_hash", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("expires_at", "timestamptz")
    .addColumn("consumed_at", "timestamptz")
    .addColumn("revoked_at", "timestamptz")
    .execute();

  // Lifecycle invariants at the storage layer (no JSONB, no hidden rules):
  await sql`
    ALTER TABLE human_sessions
    ADD CONSTRAINT human_sessions_kind_check
    CHECK (kind IN ('bootstrap', 'session'))
  `.execute(db);
  await sql`
    ALTER TABLE human_sessions
    ADD CONSTRAINT human_sessions_lifecycle_check
    CHECK (
      (kind = 'session' AND expires_at IS NOT NULL AND consumed_at IS NULL)
      OR (kind = 'bootstrap' AND expires_at IS NULL AND revoked_at IS NULL)
    )
  `.execute(db);

  // A token hash identifies exactly one credential, ever.
  await sql`
    CREATE UNIQUE INDEX human_sessions_token_hash_key
    ON human_sessions (token_hash)
  `.execute(db);

  // At most one unredeemed bootstrap token exists at any time.
  await sql`
    CREATE UNIQUE INDEX human_sessions_single_active_bootstrap
    ON human_sessions (kind)
    WHERE kind = 'bootstrap' AND consumed_at IS NULL
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("human_sessions").execute();
}
