import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import { createTasksService } from "../application/tasks-service.js";
import { createPostgresTasksRepository } from "../infrastructure/postgres-tasks-repository.js";
import type { TasksDatabase } from "../infrastructure/tasks-database.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_tasks_materialize`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const PROJECT_ID = randomUUID();
const DECIDED_ARTIFACT_ID = randomUUID();
const INTENT_DIGEST = "b".repeat(64);
const NOW = new Date("2026-07-25T12:00:00Z");

describe.runIf(FILE_URL)(
  "PKG-203-AC3/AC4/AC8: materializeSprintAndTasks (PG integration)",
  () => {
    let db: Database;

    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await admin.query(`CREATE DATABASE "${dbName}"`);
      await admin.end();

      db = createDatabase(FILE_URL!);
      await migrateToLatest(db);

      await db.transaction().execute(async (trx) => {
        await trx
          .insertInto("projects")
          .values({
            id: PROJECT_ID,
            name: "tasks-materialize-test",
            created_at: NOW,
            active_intent_version: 1,
          })
          .execute();
        await trx
          .insertInto("intent_versions")
          .values({
            project_id: PROJECT_ID,
            version: 1,
            parent_version: null,
            author_session_id: randomUUID(),
            digest: INTENT_DIGEST,
            reason: "initial",
            payload: JSON.stringify({ goal: "test" }),
            created_at: NOW,
          })
          .execute();
      });
      await db
        .insertInto("artifacts")
        .values({
          id: DECIDED_ARTIFACT_ID,
          kind: "planning-cycle-v1",
          schema_version: "1",
          value: JSON.stringify({
            projectId: PROJECT_ID,
            intentVersion: 1,
            intentDigest: INTENT_DIGEST,
            stage: "decided",
            plan: { milestones: [{ id: "m1", description: "M1" }] },
            refutationFindings: [
              { findingId: "f1", description: "no material findings" },
            ],
            humanDecision: { outcome: "accepted", reason: "confirmed" },
            sprintProposal: null,
            taskProposals: [
              { taskId: "t1", description: "First task", dependsOn: [] },
              { taskId: "t2", description: "Second task", dependsOn: ["t1"] },
            ],
            producerPrincipal: "human",
            producerAttemptId: randomUUID(),
            createdAt: NOW.toISOString(),
          }),
          digest: "c".repeat(64),
          producer_principal: "human",
          producer_attempt_id: randomUUID(),
          parent_artifact_ids: [],
          project_id: PROJECT_ID,
          intent_version: 1,
          intent_digest: INTENT_DIGEST,
          created_at: NOW,
        })
        .execute();
    });

    afterAll(async () => {
      await destroyDatabase(db);
    });

    it("PKG-203-AC3/AC8: materializes once; a second call returns the SAME sprint/task ids and inserts nothing new", async () => {
      const repository = createPostgresTasksRepository(
        db as unknown as TasksDatabase,
      );
      const service = createTasksService({ repository });

      const input = {
        decidedArtifactId: DECIDED_ARTIFACT_ID,
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: INTENT_DIGEST,
        taskProposals: [
          { taskId: "t1", description: "First task", dependsOn: [] },
          { taskId: "t2", description: "Second task", dependsOn: ["t1"] },
        ],
      };

      const first = await service.materializeSprintAndTasks(
        undefined,
        async () => {},
        input,
      );
      expect(first.ok).toBe(true);
      if (!first.ok) return;
      expect(first.alreadyMaterialized).toBe(false);

      const second = await service.materializeSprintAndTasks(
        undefined,
        async () => {},
        input,
      );
      expect(second.ok).toBe(true);
      if (!second.ok) return;
      expect(second.alreadyMaterialized).toBe(true);
      expect(second.sprintId).toBe(first.sprintId);
      expect(second.taskIds).toEqual(first.taskIds);

      const sprintRows = await db
        .selectFrom("sprints" as never)
        .selectAll()
        .where(
          "decided_artifact_id" as never,
          "=",
          DECIDED_ARTIFACT_ID as never,
        )
        .execute();
      expect(sprintRows.length).toBe(1);

      const taskRows = await db
        .selectFrom("tasks" as never)
        .selectAll()
        .where(
          "decided_artifact_id" as never,
          "=",
          DECIDED_ARTIFACT_ID as never,
        )
        .execute();
      expect(taskRows.length).toBe(2);

      const t1 = (
        taskRows as {
          proposal_task_id: string;
          status: string;
          position: number;
        }[]
      ).find((r) => r.proposal_task_id === "t1")!;
      const t2 = (
        taskRows as {
          proposal_task_id: string;
          status: string;
          position: number;
        }[]
      ).find((r) => r.proposal_task_id === "t2")!;
      expect(t1.status).toBe("ready");
      expect(t1.position).toBe(0);
      expect(t2.status).toBe("planned");
      expect(t2.position).toBe(1);

      const depRows = await db
        .selectFrom("task_dependencies" as never)
        .selectAll()
        .execute();
      expect(depRows.length).toBe(1);
    });

    it("PKG-203-AC8: duplicate position at storage is rejected by the UNIQUE(sprint_id, position) constraint", async () => {
      const repository = createPostgresTasksRepository(
        db as unknown as TasksDatabase,
      );
      const sprintId = randomUUID();
      const decidedId = randomUUID();
      await db
        .insertInto("artifacts")
        .values({
          id: decidedId,
          kind: "planning-cycle-v1",
          schema_version: "1",
          value: JSON.stringify({ stage: "decided" }),
          digest: "d".repeat(64),
          producer_principal: "human",
          producer_attempt_id: randomUUID(),
          parent_artifact_ids: [],
          project_id: PROJECT_ID,
          intent_version: 1,
          intent_digest: INTENT_DIGEST,
          created_at: NOW,
        })
        .execute();
      await repository.insertSprintAndTasks(undefined, {
        sprint: {
          id: sprintId,
          projectId: PROJECT_ID,
          decidedArtifactId: decidedId,
          status: "active",
          intentVersion: 1,
          intentDigest: INTENT_DIGEST,
          createdAt: NOW,
        },
        tasks: [
          {
            id: randomUUID(),
            sprintId,
            proposalTaskId: "x1",
            dependsOnProposalTaskIds: [],
            title: "x1",
            objective: "x1",
            requirements: [],
            acceptance: "",
            writeScope: [],
            position: 0,
            status: "ready",
            version: 1,
            projectId: PROJECT_ID,
            intentVersion: 1,
            intentDigest: INTENT_DIGEST,
            decidedArtifactId: decidedId,
            createdAt: NOW,
          },
        ],
      });

      await expect(
        db
          .insertInto("tasks" as never)
          .values({
            id: randomUUID(),
            sprint_id: sprintId,
            proposal_task_id: "x2",
            title: "x2",
            objective: "x2",
            requirements: "[]",
            acceptance: "",
            write_scope: "[]",
            position: 0,
            status: "ready",
            version: 1,
            project_id: PROJECT_ID,
            intent_version: 1,
            intent_digest: INTENT_DIGEST,
            decided_artifact_id: decidedId,
            created_at: NOW,
          } as never)
          .execute(),
      ).rejects.toThrow();
    });
  },
);
