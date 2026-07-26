import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AGENT_TURN_KIND } from "@sv-playbook/contracts/agent-execution";

import type { ArtifactsService } from "../../../artifacts/application/artifacts-service.js";
import { createArtifactsService } from "../../../artifacts/application/artifacts-service.js";
import { createPostgresArtifactsRepository } from "../../../artifacts/infrastructure/postgres-artifacts-repository.js";
import type { ArtifactsDatabase } from "../../../artifacts/infrastructure/artifacts-database.js";
import {
  createDatabase,
  destroyDatabase,
} from "../../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../../platform/postgres/migrator.js";
import type { Database } from "../../../../platform/postgres/connection.js";
import type { JobEngine } from "../../../jobs/application/job-engine.js";
import type {
  AuthorityService,
  CreateGrantResult,
} from "../../../authority/application/authority-service.js";
import type { HandlePlannerResultOutcome } from "../planner-service.js";
import { createPlannerService } from "../planner-service.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_planner_ac3`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const PROJECT_ID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";
const INTENT_DIGEST = "ab".repeat(32);
const STEP_ID = "f0000000-0000-0000-0000-000000000001";
const JOB_ID = "job-ac3-pg";
const NOW = new Date("2026-07-25T12:00:00Z");

function makeJobEngine(): JobEngine {
  return {
    createJob: async () => ({
      ok: true as const,
      job: {
        id: JOB_ID,
        kind: "planning-turn",
        status: "pending",
        version: 1,
        input: {
          projectId: PROJECT_ID,
          intentVersion: 1,
          intentDigest: INTENT_DIGEST,
        },
        result: null,
        detail: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
    }),
    getJob: async () => ({
      id: JOB_ID,
      kind: "planning-turn",
      status: "succeeded",
      version: 1,
      input: {
        projectId: PROJECT_ID,
        intentVersion: 1,
        intentDigest: INTENT_DIGEST,
      },
      result: null,
      detail: null,
      createdAt: NOW,
      updatedAt: NOW,
    }),
    getJobWithSteps: async () => ({
      job: {
        id: JOB_ID,
        kind: "planning-turn",
        status: "succeeded",
        version: 1,
        input: {
          projectId: PROJECT_ID,
          intentVersion: 1,
          intentDigest: INTENT_DIGEST,
        },
        result: null,
        detail: null,
        createdAt: NOW,
        updatedAt: NOW,
      },
      steps: [
        {
          id: STEP_ID,
          jobId: JOB_ID,
          seq: 0,
          kind: AGENT_TURN_KIND,
          status: "succeeded",
          version: 1,
          input: {},
          effectKey: `agent-turn-v1:${JOB_ID}:0`,
          effectState: "completed",
          effectReceipt: {
            providerSessionId: "s-ac3-pg",
            providerTurnId: "t-ac3-pg",
            contextDigest: "cc".repeat(32),
            structuredOutput: {
              plan: { milestones: [{ id: "m1", description: "M1" }] },
              sprints: [{ id: "s1", tasks: ["t1"] }],
              tasks: [
                {
                  taskId: "t1",
                  description: "Task 1",
                  dependsOn: [],
                  observableAcceptance: "test passes",
                },
              ],
            },
          },
          currentAttempt: 1,
          leaseOwner: null,
          leaseExpiresAt: null,
          attemptStartedAt: null,
          availableAt: NOW,
          createdAt: NOW,
          updatedAt: NOW,
        },
      ],
    }),
    listJobs: async () => [],
    listJobEvents: async () => [],
    claimNextStep: async () => null,
    executeClaimedStep: async () => ({ outcome: "succeeded" }),
    heartbeatStep: async () => false,
    recoverExpiredLeases: async () => 0,
    cancelJob: async () => ({ ok: true }),
  };
}

function makeNullAuthorityService(): AuthorityService {
  return {
    createGrant: async () =>
      ({ ok: false, reason: "not-found" }) as unknown as CreateGrantResult,
    revokeGrant: async () =>
      ({ ok: false, reason: "not-found" }) as unknown as ReturnType<
        AuthorityService["revokeGrant"]
      > extends Promise<infer R>
        ? R
        : never,
    executeOperation: async () => ({ ok: false, reason: "not-found" }),
    listProposals: async () => [],
    getProposalDetail: async () => ({ ok: false, reason: "not-found" }),
    confirmProposal: async () => ({ ok: false, reason: "not-found" }),
    rejectProposal: async () => ({ ok: false, reason: "not-found" }),
  };
}

describe.runIf(FILE_URL)(
  "PKG-201-AC3: planner idempotency (PG integration)",
  () => {
    let db: Database;
    let artifactsService: ArtifactsService;

    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
      await admin.query(`CREATE DATABASE "${dbName}"`);
      await admin.end();

      db = createDatabase(FILE_URL!);
      await migrateToLatest(db);

      // Seed a project for FK references
      await db.transaction().execute(async (trx) => {
        await trx
          .insertInto("projects")
          .values({
            id: PROJECT_ID,
            name: "ac3-test-project",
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

      const repo = createPostgresArtifactsRepository(
        db as unknown as ArtifactsDatabase,
      );
      artifactsService = createArtifactsService({ repository: repo });
    });

    afterAll(async () => {
      await destroyDatabase(db);
    });

    it("PKG-201-AC3: GREEN — second handlePlannerResult returns same artifactId (PG-backed idempotency)", async () => {
      // GREEN (with idempotency fix): calling handlePlannerResult twice for
      // the same job produces exactly one artifact row in Postgres.
      const plannerService = createPlannerService({
        jobs: makeJobEngine(),
        artifacts: artifactsService,
        authority: makeNullAuthorityService(),
        projectNameProvider: async () => "ac3-test-project",
        intentProvider: async () => ({
          version: 1,
          digest: INTENT_DIGEST,
          payload: { goal: "test" },
        }),
      });

      const result1: HandlePlannerResultOutcome =
        await plannerService.handlePlannerResult(JOB_ID);
      expect(result1.ok).toBe(true);

      const result2: HandlePlannerResultOutcome =
        await plannerService.handlePlannerResult(JOB_ID);
      expect(result2.ok).toBe(true);

      // Same artifactId → no duplicate created
      expect(result1.ok).toBe(true);
      expect(result2.ok).toBe(true);
      if (result1.ok && result2.ok) {
        expect(result2.artifactId).toBe(result1.artifactId);
      }

      // Exactly one artifact in the database
      const rows = await db
        .selectFrom("artifacts")
        .selectAll()
        .where("project_id", "=", PROJECT_ID)
        .execute();
      expect(rows.length).toBe(1);
      if (result1.ok) {
        expect(rows[0]!.id).toBe(result1.artifactId);
      }
    });
  },
);
