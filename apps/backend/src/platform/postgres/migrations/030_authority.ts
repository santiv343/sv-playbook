import { sql, type Kysely } from "kysely";

// PKG-100 (authority): delegation_grants + human_proposals — schema manifest
// rows #6 and #7 (contract §6).
//
// Invariants at the storage layer (no JSONB-hidden rules):
// - a grant references a real project and carries at least one operation id,
//   a positive version and a coherent lifecycle (expiry after creation,
//   revocation never before creation);
// - a proposal references a real project and a real grant at an exact grant
//   version (revocation bumps the version: a pinned proposal dies with it);
// - the proposal digest is a sha256 hex and the status is one of the four
//   canonical states (contract §7) — no synonyms;
// - pending/decided consistency: a pending proposal has no decision fields;
//   a decided one always has decided_at; only a rejection carries a reason.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("delegation_grants")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("human_session_id", "uuid", (col) => col.notNull())
    .addColumn("project_id", "uuid", (col) =>
      col.notNull().references("projects.id"),
    )
    .addColumn("conversation_id", "uuid", (col) => col.notNull())
    .addColumn("role", "text", (col) => col.notNull())
    .addColumn("operation_ids", sql`text[]`, (col) => col.notNull())
    .addColumn("version", "integer", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("expires_at", "timestamptz", (col) => col.notNull())
    .addColumn("revoked_at", "timestamptz")
    .execute();

  await sql`
    ALTER TABLE delegation_grants
    ADD CONSTRAINT delegation_grants_role_check CHECK (length(role) > 0)
  `.execute(db);
  await sql`
    ALTER TABLE delegation_grants
    ADD CONSTRAINT delegation_grants_operations_check
    CHECK (array_length(operation_ids, 1) >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE delegation_grants
    ADD CONSTRAINT delegation_grants_version_check CHECK (version >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE delegation_grants
    ADD CONSTRAINT delegation_grants_lifecycle_check
    CHECK (
      expires_at > created_at
      AND (revoked_at IS NULL OR revoked_at >= created_at)
    )
  `.execute(db);

  await db.schema
    .createTable("human_proposals")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("operation_id", "text", (col) => col.notNull())
    .addColumn("project_id", "uuid", (col) =>
      col.notNull().references("projects.id"),
    )
    .addColumn("conversation_id", "uuid", (col) => col.notNull())
    .addColumn("grant_id", "uuid", (col) =>
      col.notNull().references("delegation_grants.id"),
    )
    .addColumn("grant_version", "integer", (col) => col.notNull())
    .addColumn("proposer_role", "text", (col) => col.notNull())
    .addColumn("payload", "jsonb", (col) => col.notNull())
    .addColumn("digest", "text", (col) => col.notNull())
    .addColumn("expected_version", "integer", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("expires_at", "timestamptz", (col) => col.notNull())
    .addColumn("decided_at", "timestamptz")
    .addColumn("decided_by_session_id", "uuid")
    .addColumn("decision_reason", "text")
    .execute();

  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_status_check
    CHECK (status IN ('pending', 'confirmed', 'rejected', 'expired'))
  `.execute(db);
  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_digest_check
    CHECK (digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_expected_version_check
    CHECK (expected_version >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_grant_version_check
    CHECK (grant_version >= 1)
  `.execute(db);
  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_proposer_role_check
    CHECK (length(proposer_role) > 0)
  `.execute(db);
  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_expiry_check
    CHECK (expires_at > created_at)
  `.execute(db);
  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_pending_consistency_check
    CHECK (
      (status = 'pending' AND decided_at IS NULL AND decided_by_session_id IS NULL)
      OR (status <> 'pending' AND decided_at IS NOT NULL)
    )
  `.execute(db);
  await sql`
    ALTER TABLE human_proposals
    ADD CONSTRAINT human_proposals_reason_check
    CHECK (decision_reason IS NULL OR status = 'rejected')
  `.execute(db);

  await sql`
    CREATE INDEX human_proposals_status_idx ON human_proposals (status)
  `.execute(db);
  await sql`
    CREATE INDEX human_proposals_project_idx ON human_proposals (project_id)
  `.execute(db);
  await sql`
    CREATE INDEX delegation_grants_project_idx ON delegation_grants (project_id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("human_proposals").execute();
  await db.schema.dropTable("delegation_grants").execute();
}
