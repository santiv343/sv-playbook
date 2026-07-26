import pg from "pg";
import { Kysely, PostgresDialect, sql } from "kysely";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
} from "../../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../../platform/postgres/migrator.js";
import {
  insertBaseFixture,
  insertTaskFixture,
} from "../../implementer/infrastructure/test-fixtures.js";
import type { CandidatesDatabaseSchema } from "./candidates-database.js";
import {
  createPostgresCandidatesRepository,
  naiveCreateCandidateThenAdvanceTask,
} from "./postgres-candidates-repository.js";
import type { CandidateInsert } from "../application/candidates-repository.js";

// Real Postgres coverage for PKG-301 AC5 (immutability), AC6 (retry
// conserves previous candidate), AC7 (candidate insert + task transition
// are ONE atomic operation).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_candidates`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function baseCandidate(
  overrides: Partial<CandidateInsert> = {},
): CandidateInsert {
  const sha40 = (seed: string) => seed.repeat(40).slice(0, 40);
  return {
    id: crypto.randomUUID(),
    taskId: overrides.taskId ?? crypto.randomUUID(),
    attemptId: crypto.randomUUID(),
    taskVersion: 1,
    intentVersion: 1,
    intentDigest: "b".repeat(64),
    planArtifactId: crypto.randomUUID(),
    baseSha: sha40("a"),
    expectedTargetSha: null,
    candidateSha: sha40("c"),
    diffDigest: "d".repeat(64),
    workspaceRelativeRef: ".worktrees/task/attempt",
    producerAttemptId: crypto.randomUUID(),
    producerSessionId: "session-1",
    status: "verified",
    verifyCommand: "true",
    verifyConfigDigest: "e".repeat(64),
    verifyExitCode: 0,
    verifyStartedAt: new Date("2026-07-26T00:00:00.000Z").toISOString(),
    verifyFinishedAt: new Date("2026-07-26T00:00:01.000Z").toISOString(),
    verifyOutputRef: "/tmp/output.log",
    verifyOutputTruncated: false,
    createdAt: new Date("2026-07-26T00:00:02.000Z").toISOString(),
    ...overrides,
  };
}

describe.runIf(FILE_URL)("postgres candidates repository (integration)", () => {
  let db: Kysely<CandidatesDatabaseSchema>;

  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();

    const migrationDb = createDatabase(FILE_URL!);
    await migrateToLatest(migrationDb);
    await destroyDatabase(migrationDb);

    const pool = new pg.Pool({ connectionString: FILE_URL });
    db = new Kysely<CandidatesDatabaseSchema>({
      dialect: new PostgresDialect({ pool }),
    });
  });

  afterAll(async () => {
    await db.destroy();
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  async function makeTask(status = "running") {
    const fixture = await insertBaseFixture(db as unknown as Kysely<unknown>);
    const taskId = crypto.randomUUID();
    await insertTaskFixture(db as unknown as Kysely<unknown>, {
      id: taskId,
      sprintId: fixture.sprintId,
      projectId: fixture.projectId,
      decidedArtifactId: fixture.decidedArtifactId,
      intentDigest: fixture.intentDigest,
      proposalTaskId: crypto.randomUUID(),
      position: 1,
      status,
    });
    return { taskId, fixture };
  }

  it("AC5 (GREEN): a raw UPDATE against a candidates row is rejected by the append-only trigger", async () => {
    const { taskId } = await makeTask();
    const repo = createPostgresCandidatesRepository(db);
    const candidate = baseCandidate({ taskId });
    const result = await repo.createCandidateAndAdvanceTask({
      candidate,
      expectedTaskVersion: 1,
      taskStatus: "review",
    });
    expect(result.ok).toBe(true);

    await expect(
      sql`UPDATE candidates SET status = 'verify-failed' WHERE id = ${candidate.id}`.execute(
        db,
      ),
    ).rejects.toThrow(/append-only/);

    await expect(
      sql`DELETE FROM candidates WHERE id = ${candidate.id}`.execute(db),
    ).rejects.toThrow(/append-only/);
  });

  it("AC7 (RED): the naive insert-then-update leaves an orphan candidate when the task transition conflicts", async () => {
    const { taskId } = await makeTask();
    const naive = naiveCreateCandidateThenAdvanceTask(db);
    const candidate = baseCandidate({ taskId });

    // expectedTaskVersion is wrong (task is at version 1, not 99), so the
    // task UPDATE will not match any row.
    const result = await naive({
      candidate,
      expectedTaskVersion: 99,
      taskStatus: "review",
    });
    expect(result.ok).toBe(false);

    // THE BUG: even though the task transition never happened, the
    // candidate row was already committed by the first (unguarded) insert
    // — an orphan candidate now exists for a task that never left
    // 'running'. This is the exact observable gap AC7 forbids.
    const orphan = await db
      .selectFrom("candidates")
      .selectAll()
      .where("id", "=", candidate.id)
      .executeTakeFirst();
    expect(orphan).toBeDefined();
    const task = await db
      .selectFrom("tasks")
      .select(["status", "version"])
      .where("id", "=", taskId)
      .executeTakeFirstOrThrow();
    expect(task.status).toBe("running");
  });

  it("AC7 (GREEN): the transactional repository rolls back the candidate insert when the task transition conflicts", async () => {
    const { taskId } = await makeTask();
    const repo = createPostgresCandidatesRepository(db);
    const candidate = baseCandidate({ taskId });

    const result = await repo.createCandidateAndAdvanceTask({
      candidate,
      expectedTaskVersion: 99, // wrong version -> task UPDATE matches nothing
      taskStatus: "review",
    });
    expect(result).toEqual({ ok: false, reason: "task-version-conflict" });

    // No orphan: the whole transaction rolled back, so the candidate that
    // "would have been created" was never durably persisted either.
    const row = await db
      .selectFrom("candidates")
      .selectAll()
      .where("id", "=", candidate.id)
      .executeTakeFirst();
    expect(row).toBeUndefined();
    const task = await db
      .selectFrom("tasks")
      .select(["status", "version"])
      .where("id", "=", taskId)
      .executeTakeFirstOrThrow();
    expect(task.status).toBe("running");
    expect(task.version).toBe(1);
  });

  it("AC7 (GREEN): success case commits both the candidate and the review transition together", async () => {
    const { taskId } = await makeTask();
    const repo = createPostgresCandidatesRepository(db);
    const candidate = baseCandidate({ taskId });

    const result = await repo.createCandidateAndAdvanceTask({
      candidate,
      expectedTaskVersion: 1,
      taskStatus: "review",
    });
    expect(result.ok).toBe(true);

    const row = await repo.getCandidate(candidate.id);
    expect(row?.candidateSha).toBe(candidate.candidateSha);
    const task = await db
      .selectFrom("tasks")
      .select(["status", "version"])
      .where("id", "=", taskId)
      .executeTakeFirstOrThrow();
    expect(task.status).toBe("review");
    expect(task.version).toBe(2);
  });

  it("AC6: a retried attempt creates a NEW candidate identity while the previous verify-failed candidate/receipt is left unchanged", async () => {
    const { taskId } = await makeTask();
    const repo = createPostgresCandidatesRepository(db);

    const firstAttemptId = crypto.randomUUID();
    const first = baseCandidate({
      taskId,
      attemptId: firstAttemptId,
      status: "verify-failed",
      verifyExitCode: 1,
    });
    const firstWrite = await repo.createCandidateAndAdvanceTask({
      candidate: first,
      expectedTaskVersion: 1,
      taskStatus: "ready", // retry: task goes back to ready, budget remains
    });
    expect(firstWrite.ok).toBe(true);

    // Simulate the scheduler re-claiming the task to running for the retry
    // (delivery's own ready->running CAS, PKG-300 territory — done here
    // with raw SQL since this test only needs the resulting state).
    await sql`UPDATE tasks SET status = 'running', version = 2 WHERE id = ${taskId}`.execute(
      db,
    );

    const secondAttemptId = crypto.randomUUID();
    const second = baseCandidate({
      taskId,
      attemptId: secondAttemptId,
      taskVersion: 2,
      status: "verified",
    });
    const secondWrite = await repo.createCandidateAndAdvanceTask({
      candidate: second,
      expectedTaskVersion: 2,
      taskStatus: "review",
    });
    expect(secondWrite.ok).toBe(true);

    const candidates = await repo.listCandidatesForTask(taskId);
    expect(candidates).toHaveLength(2);
    expect(candidates[0]!.id).toBe(first.id);
    expect(candidates[0]!.status).toBe("verify-failed");
    expect(candidates[0]!.attemptId).toBe(firstAttemptId);
    expect(candidates[1]!.id).toBe(second.id);
    expect(candidates[1]!.status).toBe("verified");
    expect(candidates[1]!.attemptId).toBe(secondAttemptId);
    // The first candidate/receipt is untouched — never overwritten.
    const firstReloaded = await repo.getCandidate(first.id);
    expect(firstReloaded?.verifyReceipt.exitCode).toBe(1);
  });
});
