import pg from "pg";
import { Kysely, PostgresDialect, sql } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
} from "../../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../../platform/postgres/migrator.js";
import { selectAndClaimNextReadyTask } from "../application/task-scheduler.js";
import { createPostgresTaskSchedulerRepository } from "./postgres-task-scheduler-repository.js";
import type { DeliveryTasksDatabaseSchema } from "./delivery-tasks-database.js";
import {
  insertBaseFixture,
  insertTaskDependency,
  insertTaskFixture,
} from "./test-fixtures.js";

// Scheduler against real Postgres (PKG-300, AC10): selection order
// `position ASC, createdAt ASC, taskId ASC`, dependency gating, and the
// claim CAS. RED first — a naive read-then-write claim lets two
// concurrent callers both "win" the SAME ready task; GREEN — the real CAS
// (WHERE version = expected AND status = 'ready') lets exactly one win.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_task_scheduler`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

describe.runIf(FILE_URL)(
  "postgres task scheduler repository (integration)",
  () => {
    let db: Kysely<DeliveryTasksDatabaseSchema>;
    let rawDb: Kysely<unknown>;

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
      db = new Kysely<DeliveryTasksDatabaseSchema>({
        dialect: new PostgresDialect({ pool }),
      });
      rawDb = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
    });

    afterAll(async () => {
      await db.destroy();
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    });

    beforeEach(async () => {
      // artifacts/intent_versions are append-only (triggers reject DELETE);
      // TRUNCATE ... CASCADE bypasses row-level ownership entirely by
      // resetting the whole table, which the trigger does not intercept.
      await sql`
      TRUNCATE TABLE task_dependencies, tasks, sprints, artifacts,
        intent_versions, projects, human_sessions CASCADE
    `.execute(rawDb);
    });

    it("selects ready tasks in position ASC, createdAt ASC, taskId ASC order", async () => {
      const fixture = await insertBaseFixture(rawDb);
      const repo = createPostgresTaskSchedulerRepository(db);

      // Deliberately inserted out of order to prove the ORDER BY, not
      // insertion order, decides.
      await insertTaskFixture(rawDb, {
        id: "aaaaaaaa-0000-0000-0000-000000000002",
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "T2",
        position: 2,
        status: "ready",
      });
      await insertTaskFixture(rawDb, {
        id: "aaaaaaaa-0000-0000-0000-000000000001",
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "T1",
        position: 1,
        status: "ready",
      });

      const claimed = await selectAndClaimNextReadyTask(repo, undefined);
      expect(claimed?.id).toBe("aaaaaaaa-0000-0000-0000-000000000001");
    });

    it("AC11: a blocked higher-priority task frees the slot immediately for the next ready task (no starvation)", async () => {
      const fixture = await insertBaseFixture(rawDb);
      const repo = createPostgresTaskSchedulerRepository(db);

      const blockedTaskId = "eeeeeeee-0000-0000-0000-000000000001";
      const nextTaskId = "eeeeeeee-0000-0000-0000-000000000002";
      // Position 1 (higher priority) has exhausted its attempt budget and is
      // `blocked` — it is no longer `ready`, so it must never be selected
      // and must never prevent position 2 from running.
      await insertTaskFixture(rawDb, {
        id: blockedTaskId,
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "BLOCKED-HIGH-PRIORITY",
        position: 1,
        status: "blocked",
      });
      await insertTaskFixture(rawDb, {
        id: nextTaskId,
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "NEXT",
        position: 2,
        status: "ready",
      });

      const claimed = await selectAndClaimNextReadyTask(repo, undefined);
      expect(claimed?.id).toBe(nextTaskId);
    });

    it("skips a ready task whose dependency is not yet completed", async () => {
      const fixture = await insertBaseFixture(rawDb);
      const repo = createPostgresTaskSchedulerRepository(db);

      const blockedTaskId = "bbbbbbbb-0000-0000-0000-000000000001";
      const dependencyTaskId = "bbbbbbbb-0000-0000-0000-000000000002";
      const fallbackTaskId = "bbbbbbbb-0000-0000-0000-000000000003";

      await insertTaskFixture(rawDb, {
        id: dependencyTaskId,
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "DEP",
        position: 1,
        status: "planned",
      });
      await insertTaskFixture(rawDb, {
        id: blockedTaskId,
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "BLOCKED",
        position: 2,
        status: "ready",
      });
      await insertTaskDependency(rawDb, {
        taskId: blockedTaskId,
        dependsOnTaskId: dependencyTaskId,
        sprintId: fixture.sprintId,
      });
      await insertTaskFixture(rawDb, {
        id: fallbackTaskId,
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "FALLBACK",
        position: 3,
        status: "ready",
      });

      const claimed = await selectAndClaimNextReadyTask(repo, undefined);
      expect(claimed?.id).toBe(fallbackTaskId);
    });

    // ── RED: the vulnerable read-then-write race ────────────────────────
    it("RED: naive read-then-write claim lets two concurrent callers both win the same task", async () => {
      const fixture = await insertBaseFixture(rawDb);
      const taskId = "cccccccc-0000-0000-0000-000000000001";
      await insertTaskFixture(rawDb, {
        id: taskId,
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "RACE",
        position: 1,
        status: "ready",
      });

      async function naiveClaim(): Promise<boolean> {
        const row = await db
          .selectFrom("tasks")
          .select("status")
          .where("id", "=", taskId)
          .executeTakeFirst();
        if (row?.status !== "ready") return false;
        await new Promise((resolve) => setTimeout(resolve, 25));
        await db
          .updateTable("tasks")
          .set({ status: "running" })
          .where("id", "=", taskId)
          .execute();
        return true;
      }

      const [a, b] = await Promise.all([naiveClaim(), naiveClaim()]);
      expect(a && b).toBe(true);
    });

    // ── GREEN: the real CAS prevents the same race ──────────────────────
    it("GREEN: two concurrent selectAndClaimNextReadyTask calls — exactly one wins", async () => {
      const fixture = await insertBaseFixture(rawDb);
      const taskId = "dddddddd-0000-0000-0000-000000000001";
      await insertTaskFixture(rawDb, {
        id: taskId,
        sprintId: fixture.sprintId,
        projectId: fixture.projectId,
        decidedArtifactId: fixture.decidedArtifactId,
        intentDigest: fixture.intentDigest,
        proposalTaskId: "RACE2",
        position: 1,
        status: "ready",
      });
      const repo = createPostgresTaskSchedulerRepository(db);

      const [a, b] = await Promise.all([
        selectAndClaimNextReadyTask(repo, undefined),
        selectAndClaimNextReadyTask(repo, undefined),
      ]);
      const winners = [a, b].filter((r) => r !== null);
      expect(winners).toHaveLength(1);
      expect(winners[0]?.id).toBe(taskId);
    });
  },
);
