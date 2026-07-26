import { sql, type Kysely } from "kysely";

// PKG-300 (task delivery / worktree provisioning): `workspaces` — one row
// per (task, attempt), created transactionally alongside the job that
// drives the implementer turn (contract §15). The durable identity is
// `relative_ref` — a path relative to the project repo root, NEVER an
// absolute path or the process cwd (this is the exact stop-condition
// defect class the package spec calls out by name). `base_sha`/
// `target_sha` are the git commit the worktree was provisioned from and
// the expected integration target; both are re-checked by CAS on retry so
// a retried attempt reuses the SAME workspace identity (AC2).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("workspaces")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("task_id", "uuid", (col) => col.notNull())
    .addColumn("attempt_id", "uuid", (col) => col.notNull())
    .addColumn("job_id", "uuid", (col) => col.notNull())
    .addColumn("relative_ref", "text", (col) => col.notNull())
    .addColumn("base_sha", "text", (col) => col.notNull())
    .addColumn("target_sha", "text")
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("version", "integer", (col) => col.notNull().defaultTo(1))
    .addColumn("lease_owner", "text")
    .addColumn("lease_expires_at", "timestamptz")
    .addColumn("cleanup_evidence", "jsonb")
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .addColumn("updated_at", "timestamptz", (col) => col.notNull())
    .execute();

  await sql`
    ALTER TABLE workspaces
    ADD CONSTRAINT workspaces_status_check
    CHECK (status IN ('provisioning','active','preserved','cleaning','cleaned','cleanup-failed'))
  `.execute(db);
  await sql`
    ALTER TABLE workspaces
    ADD CONSTRAINT workspaces_base_sha_check
    CHECK (base_sha ~ '^[0-9a-f]{40}$')
  `.execute(db);
  await sql`
    ALTER TABLE workspaces
    ADD CONSTRAINT workspaces_target_sha_check
    CHECK (target_sha IS NULL OR target_sha ~ '^[0-9a-f]{40}$')
  `.execute(db);
  // No absolute path / cwd ever lands in storage: the ref is always
  // `.worktrees/<task-id>/<attempt-id>`, relative to the project repo root.
  await sql`
    ALTER TABLE workspaces
    ADD CONSTRAINT workspaces_relative_ref_check
    CHECK (relative_ref ~ '^\\.worktrees/[^./][^/]*/[^./][^/]*$')
  `.execute(db);
  await sql`
    ALTER TABLE workspaces
    ADD CONSTRAINT workspaces_version_check
    CHECK (version > 0)
  `.execute(db);
  // One workspace per (task, attempt) — retry reuses the same attempt_id
  // only when it means "same workspace"; a NEW attempt gets a new row.
  await sql`
    ALTER TABLE workspaces
    ADD CONSTRAINT workspaces_task_attempt_unique
    UNIQUE (task_id, attempt_id)
  `.execute(db);
  await sql`
    ALTER TABLE workspaces
    ADD CONSTRAINT workspaces_job_unique
    UNIQUE (job_id)
  `.execute(db);
  await sql`
    CREATE INDEX workspaces_task_idx ON workspaces (task_id)
  `.execute(db);
  await sql`
    CREATE INDEX workspaces_status_idx ON workspaces (status)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("workspaces").execute();
}
