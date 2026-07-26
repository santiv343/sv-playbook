import { sql, type Kysely } from "kysely";

// Shared fixture builder for delivery/implementer integration tests
// (PKG-300): inserts the minimal valid row chain (human_sessions ->
// projects -> intent_versions -> artifacts -> sprints -> tasks ->
// task_dependencies) so this package's own tests can exercise real
// Postgres FK/CHECK constraints without touching any other module's
// application code. Raw SQL only (test-only fixture, not production
// writes — the tasks module still owns tasks writes at runtime; the
// ready->running transition is the one exception the contract §15
// explicitly assigns to delivery).
export async function insertBaseFixture(
  db: Kysely<unknown>,
  overrides: { digest?: string } = {},
): Promise<{
  projectId: string;
  sprintId: string;
  decidedArtifactId: string;
  intentDigest: string;
}> {
  const now = new Date("2026-07-25T00:00:00.000Z");
  const sessionId = crypto.randomUUID();
  const projectId = crypto.randomUUID();
  const artifactId = crypto.randomUUID();
  const sprintId = crypto.randomUUID();
  const intentDigest = overrides.digest ?? "b".repeat(64);

  await sql`
    INSERT INTO human_sessions (id, kind, token_hash, created_at, expires_at)
    VALUES (${sessionId}, 'session', ${`hash-${sessionId}`}, ${now}, ${new Date(now.getTime() + 3_600_000)})
  `.execute(db);

  // The project<->intent_versions FK is DEFERRABLE INITIALLY DEFERRED (see
  // migration 020) precisely so both rows can be created together; both
  // inserts must land in the SAME transaction or the FK fails at commit.
  await db.transaction().execute(async (trx) => {
    await sql`
      INSERT INTO projects (id, name, created_at, active_intent_version)
      VALUES (${projectId}, 'PKG-300 fixture project', ${now}, 1)
    `.execute(trx);

    await sql`
      INSERT INTO intent_versions
        (project_id, version, parent_version, author_session_id, digest, reason, payload, created_at)
      VALUES
        (${projectId}, 1, NULL, ${sessionId}, ${intentDigest}, 'fixture', ${sql.raw(`'{}'::jsonb`)}, ${now})
    `.execute(trx);
  });

  await sql`
    INSERT INTO artifacts
      (id, kind, schema_version, value, digest, producer_principal, producer_attempt_id, parent_artifact_ids, project_id, intent_version, intent_digest, created_at)
    VALUES
      (${artifactId}, 'planning-cycle-v1', '1', ${sql.raw(`'{}'::jsonb`)}, ${intentDigest}, 'human', ${crypto.randomUUID()}, ${sql.raw(`'{}'::uuid[]`)}, ${projectId}, 1, ${intentDigest}, ${now})
  `.execute(db);

  await sql`
    INSERT INTO sprints
      (id, project_id, decided_artifact_id, status, intent_version, intent_digest, created_at)
    VALUES
      (${sprintId}, ${projectId}, ${artifactId}, 'accepted', 1, ${intentDigest}, ${now})
  `.execute(db);

  return { projectId, sprintId, decidedArtifactId: artifactId, intentDigest };
}

export interface TaskFixtureInput {
  readonly id: string;
  readonly sprintId: string;
  readonly projectId: string;
  readonly decidedArtifactId: string;
  readonly intentDigest: string;
  readonly proposalTaskId: string;
  readonly position: number;
  readonly status: string;
  readonly createdAt?: Date;
  readonly writeScope?: readonly string[];
}

export async function insertTaskFixture(
  db: Kysely<unknown>,
  input: TaskFixtureInput,
): Promise<void> {
  const createdAt = input.createdAt ?? new Date("2026-07-25T00:00:00.000Z");
  const writeScope = JSON.stringify(input.writeScope ?? []);
  await sql`
    INSERT INTO tasks
      (id, sprint_id, proposal_task_id, title, objective, requirements, acceptance, write_scope, position, status, version, project_id, intent_version, intent_digest, decided_artifact_id, created_at)
    VALUES
      (${input.id}, ${input.sprintId}, ${input.proposalTaskId}, ${`task ${input.proposalTaskId}`}, 'objective', ${sql.raw(`'[]'::jsonb`)}, 'acceptance', ${sql.raw(`'${writeScope}'::jsonb`)}, ${input.position}, ${input.status}, 1, ${input.projectId}, 1, ${input.intentDigest}, ${input.decidedArtifactId}, ${createdAt})
  `.execute(db);
}

export async function insertTaskDependency(
  db: Kysely<unknown>,
  input: { taskId: string; dependsOnTaskId: string; sprintId: string },
): Promise<void> {
  await sql`
    INSERT INTO task_dependencies (task_id, depends_on_task_id, sprint_id)
    VALUES (${input.taskId}, ${input.dependsOnTaskId}, ${input.sprintId})
  `.execute(db);
}
