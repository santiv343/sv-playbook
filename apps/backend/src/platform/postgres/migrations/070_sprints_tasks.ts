import { sql, type Kysely } from "kysely";

// PKG-203 (planning/decision + tasks): sprints/tasks/task_dependencies —
// schema manifest rows #14/#15/#16 (contract §6). Materializes an accepted
// plan bundle into a sprint and its tasks, exactly once per decided artifact
// (AC3/AC8 — the UNIQUE constraint on sprints.decided_artifact_id is the
// idempotency key; no generic idempotency table is added, per the package's
// own stop-condition guard).
//
// Invariants at the storage layer:
// - a sprint is materialized from exactly one decided artifact
//   (decided_artifact_id UNIQUE + FK to artifacts);
// - task.position is unique PER SPRINT (AC8: duplicate positions rejected);
// - task.status is restricted to the contract §7 lifecycle vocabulary, this
//   package only ever writes 'planned'/'ready';
// - task_dependencies edges reference tasks within the SAME sprint (both FKs
//   scoped by sprint_id, plus a composite FK to (sprint_id, task_id) so an
//   edge can never cross sprints);
// - digest/version columns re-check the same sha256/positive-integer
//   vocabularies used elsewhere (contract §7).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable("sprints")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("project_id", "uuid", (col) =>
      col.notNull().references("projects.id"),
    )
    .addColumn("decided_artifact_id", "uuid", (col) =>
      col.notNull().unique().references("artifacts.id"),
    )
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("intent_version", "integer", (col) => col.notNull())
    .addColumn("intent_digest", "text", (col) => col.notNull())
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .execute();

  await sql`
    ALTER TABLE sprints
    ADD CONSTRAINT sprints_status_check
    CHECK (status IN ('proposed','active','awaiting-acceptance','accepted','changes-requested','cancelled'))
  `.execute(db);
  await sql`
    ALTER TABLE sprints
    ADD CONSTRAINT sprints_intent_digest_check
    CHECK (intent_digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  await sql`
    CREATE INDEX sprints_project_idx ON sprints (project_id)
  `.execute(db);
  // A sprint has, at most, one row per (id) but the composite unique index
  // below lets task_dependencies FK safely against (sprint_id, task_id).
  await sql`
    ALTER TABLE sprints ADD CONSTRAINT sprints_id_unique UNIQUE (id)
  `.execute(db);

  await db.schema
    .createTable("tasks")
    .addColumn("id", "uuid", (col) => col.primaryKey())
    .addColumn("sprint_id", "uuid", (col) =>
      col.notNull().references("sprints.id"),
    )
    .addColumn("proposal_task_id", "text", (col) => col.notNull())
    .addColumn("title", "text", (col) => col.notNull())
    .addColumn("objective", "text", (col) => col.notNull())
    .addColumn("requirements", "jsonb", (col) =>
      col.notNull().defaultTo(sql`'[]'::jsonb`),
    )
    .addColumn("acceptance", "text", (col) => col.notNull().defaultTo(""))
    .addColumn("write_scope", "jsonb", (col) =>
      col.notNull().defaultTo(sql`'[]'::jsonb`),
    )
    .addColumn("position", "integer", (col) => col.notNull())
    .addColumn("status", "text", (col) => col.notNull())
    .addColumn("version", "integer", (col) => col.notNull().defaultTo(1))
    .addColumn("project_id", "uuid", (col) =>
      col.notNull().references("projects.id"),
    )
    .addColumn("intent_version", "integer", (col) => col.notNull())
    .addColumn("intent_digest", "text", (col) => col.notNull())
    .addColumn("decided_artifact_id", "uuid", (col) =>
      col.notNull().references("artifacts.id"),
    )
    .addColumn("created_at", "timestamptz", (col) => col.notNull())
    .execute();

  await sql`
    ALTER TABLE tasks
    ADD CONSTRAINT tasks_status_check
    CHECK (status IN ('planned','ready','paused','running','review','integrating','integrated','completed','blocked','cancelled','abandoned'))
  `.execute(db);
  await sql`
    ALTER TABLE tasks
    ADD CONSTRAINT tasks_intent_digest_check
    CHECK (intent_digest ~ '^[0-9a-f]{64}$')
  `.execute(db);
  await sql`
    ALTER TABLE tasks
    ADD CONSTRAINT tasks_version_check
    CHECK (version > 0)
  `.execute(db);
  // AC8: position is unique PER SPRINT — duplicates rejected at storage too.
  await sql`
    ALTER TABLE tasks
    ADD CONSTRAINT tasks_sprint_position_unique
    UNIQUE (sprint_id, position)
  `.execute(db);
  await sql`
    ALTER TABLE tasks
    ADD CONSTRAINT tasks_sprint_proposal_unique
    UNIQUE (sprint_id, proposal_task_id)
  `.execute(db);
  await sql`
    ALTER TABLE tasks ADD CONSTRAINT tasks_sprint_id_unique UNIQUE (id, sprint_id)
  `.execute(db);
  await sql`
    CREATE INDEX tasks_sprint_idx ON tasks (sprint_id)
  `.execute(db);
  await sql`
    CREATE INDEX tasks_status_idx ON tasks (status)
  `.execute(db);

  await db.schema
    .createTable("task_dependencies")
    .addColumn("task_id", "uuid", (col) => col.notNull())
    .addColumn("depends_on_task_id", "uuid", (col) => col.notNull())
    .addColumn("sprint_id", "uuid", (col) => col.notNull())
    .addPrimaryKeyConstraint("task_dependencies_pk", [
      "task_id",
      "depends_on_task_id",
    ])
    .execute();

  await sql`
    ALTER TABLE task_dependencies
    ADD CONSTRAINT task_dependencies_task_fk
    FOREIGN KEY (task_id, sprint_id) REFERENCES tasks (id, sprint_id)
  `.execute(db);
  await sql`
    ALTER TABLE task_dependencies
    ADD CONSTRAINT task_dependencies_depends_on_fk
    FOREIGN KEY (depends_on_task_id, sprint_id) REFERENCES tasks (id, sprint_id)
  `.execute(db);
  await sql`
    ALTER TABLE task_dependencies
    ADD CONSTRAINT task_dependencies_no_self
    CHECK (task_id != depends_on_task_id)
  `.execute(db);
  await sql`
    CREATE INDEX task_dependencies_sprint_idx ON task_dependencies (sprint_id)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable("task_dependencies").execute();
  await db.schema.dropTable("tasks").execute();
  await db.schema.dropTable("sprints").execute();
}
