import { randomUUID } from "node:crypto";

import { PLANNING_DECISION_OPERATION_IDS } from "@sv-playbook/contracts/planning/decision";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAppModules, type AuthWiring } from "./app.js";
import {
  createDatabase,
  destroyDatabase,
} from "./platform/postgres/connection.js";
import { migrateToLatest } from "./platform/postgres/migrator.js";

// PKG-209 AC6: an intent amend that lands WHILE a planning/refutation
// continuation is in flight stales that continuation end to end, through
// the REAL S2 composition (buildAppModules — the same authority
// service/registry/decision-handlers wiring app.ts registers). The
// staleness mechanism itself is NOT reimplemented here — it already exists
// in decision-handlers.ts's `checkFreshnessAndLoad` (PKG-203) comparing the
// confirmation's expectedVersion/expectedDigest against the CURRENT active
// intent. This test proves that mechanism actually fires when a real amend
// happens mid-flow in this package's own composed system (PRINCIPLE-011:
// single source — no second staleness check is added).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_s2_ac6_stale`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const AUTH: AuthWiring = {
  bootstrapToken: "s2-ac6-bootstrap-token-with-32-plus-chars",
  allowedOrigins: ["http://localhost:18080"],
  secureCookies: false,
  sessionTtlMs: 3_600_000,
  mcpSigningKey: "s2-ac6-test-signing-key",
  provisionRetryMs: 25,
};

describe.runIf(FILE_URL)(
  "S2 AC6 — amend stales in-flight continuation (PKG-209)",
  () => {
    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${dbName}`);
      await admin.end();
      const db = createDatabase(FILE_URL!);
      try {
        await migrateToLatest(db);
      } finally {
        await destroyDatabase(db);
      }
    });

    afterAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    });

    it("PKG-209-AC6: amending the intent after planning/refutation completed blocks the accept-plan-v1 confirmation as stale", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const modules = buildAppModules(db, AUTH);
        const humanSessionId = "00000000-0000-4000-a000-00000000ac06";

        const { project } = await modules.projects.createProject({
          name: "s2-ac6-stale",
          intent: { goal: "v1 goal" },
          authorSessionId: humanSessionId,
        });
        const v1Intent = await modules.projects.getIntent(project.id);
        expect(v1Intent!.version).toBe(1);

        // 1. Planning completes against v1 (a `planned` artifact referencing
        // the v1 version/digest — the real shape handlePlannerResult writes).
        const planned = await modules.artifacts.createArtifact({
          kind: "planning-cycle-v1",
          schemaVersion: "1",
          value: {
            projectId: project.id,
            intentVersion: v1Intent!.version,
            intentDigest: v1Intent!.digest,
            stage: "planned",
            plan: { milestones: [{ id: "m1", description: "d" }] },
            refutationFindings: null,
            humanDecision: null,
            sprintProposal: null,
            taskProposals: [],
            producerPrincipal: "agent",
            producerAttemptId: randomUUID(),
            createdAt: new Date().toISOString(),
          },
          producerPrincipal: "agent",
          producerAttemptId: randomUUID(),
          parentArtifactIds: [],
          projectId: project.id,
          intentVersion: v1Intent!.version,
          intentDigest: v1Intent!.digest,
        });

        // 2. Refutation completes against the SAME v1 planned artifact (the
        // real shape createRequestRefutationHandler writes) — the
        // continuation the human is about to be asked to decide over.
        const refuted = await modules.artifacts.createArtifact({
          kind: "planning-cycle-v1",
          schemaVersion: "1",
          value: {
            projectId: project.id,
            intentVersion: v1Intent!.version,
            intentDigest: v1Intent!.digest,
            stage: "refuted",
            plan: { milestones: [{ id: "m1", description: "d" }] },
            refutationFindings: [
              {
                findingId: "no-material-findings",
                severity: "info",
                claim: "No material findings",
                evidence: "none identified",
                consequence: "none",
                suggestedResolution: "proceed with plan as-is",
              },
            ],
            humanDecision: null,
            sprintProposal: null,
            taskProposals: [
              { taskId: "t1", description: "do it", dependsOn: [] },
            ],
            producerPrincipal: "agent",
            producerAttemptId: randomUUID(),
            createdAt: new Date().toISOString(),
          },
          producerPrincipal: "agent",
          producerAttemptId: randomUUID(),
          parentArtifactIds: [planned.id],
          projectId: project.id,
          intentVersion: v1Intent!.version,
          intentDigest: v1Intent!.digest,
        });

        // 3. THE MID-FLOW AMEND: the human changes the intent WHILE this
        // refuted bundle is sitting there awaiting a decision. This is a real
        // amendIntent call through the real projects service — not a
        // fabricated digest.
        const amended = await modules.projects.amendIntent({
          projectId: project.id,
          expectedVersion: 1,
          payload: { goal: "v2 goal — changed mid-flow" },
          reason: "human changed their mind while refutation was pending",
          authorSessionId: humanSessionId,
        });
        expect(amended.ok).toBe(true);
        const v2Intent = await modules.projects.getIntent(project.id);
        expect(v2Intent!.version).toBe(2);
        expect(v2Intent!.digest).not.toBe(v1Intent!.digest);

        // 4. The human now tries to confirm the STALE bundle (still holding
        // the v1 version/digest they were shown before the amend). The REAL
        // composed authority service must reject it as stale — through the
        // SAME path a browser's accept-plan click would take.
        const attempt = await modules.authority.service.executeOperation({
          principal: { kind: "human", sessionId: humanSessionId },
          operationId: PLANNING_DECISION_OPERATION_IDS.acceptPlan,
          input: {
            projectId: project.id,
            refutedArtifactId: refuted.id,
            expectedVersion: v1Intent!.version,
            expectedDigest: v1Intent!.digest,
          },
        });

        expect(attempt.ok).toBe(false);
        if (attempt.ok) return;
        expect(attempt.reason).toBe("stale");
        if (attempt.reason !== "stale") return;
        expect(attempt.currentVersion).toBe(2);
        expect(attempt.currentDigest).toBe(v2Intent!.digest);

        // No materialization happened: the stale rejection is BEFORE any
        // write (AC1/AC4 of the decision package) — confirmed here in the
        // S2 composition, not assumed.
        const board = await modules.tasks.getSprintBoard(project.id);
        expect(board).toBeNull();

        // Recovery is non-destructive, not a dead end: the SAME stale bundle
        // retried again (e.g. the human clicks "accept" twice) still fails
        // the SAME way — deterministic, not a crash, not a partial write —
        // and the recovery path (re-request planning against the new
        // intent) is the frontend's `canRetriggerPlanning` flow (PKG-203),
        // out of scope to re-verify here.
        const retriedSameInput =
          await modules.authority.service.executeOperation({
            principal: { kind: "human", sessionId: humanSessionId },
            operationId: PLANNING_DECISION_OPERATION_IDS.acceptPlan,
            input: {
              projectId: project.id,
              refutedArtifactId: refuted.id,
              expectedVersion: v1Intent!.version,
              expectedDigest: v1Intent!.digest,
            },
          });
        expect(retriedSameInput.ok).toBe(false);
        if (!retriedSameInput.ok) {
          expect(retriedSameInput.reason).toBe("stale");
        }
      } finally {
        await destroyDatabase(db);
      }
    });
  },
);
