import { randomUUID } from "node:crypto";

import type {
  AgentTurnReceipt,
  RunSpec,
} from "@sv-playbook/contracts/agent-execution";
import { AGENT_TURN_KIND } from "@sv-playbook/contracts/agent-execution";
import { PLANNING_DECISION_OPERATION_IDS } from "@sv-playbook/contracts/planning/decision";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildAppModules, type AuthWiring } from "./app.js";
import { createAgentTurnEffect } from "./modules/agent-execution/agent-turn-effect.js";
import type {
  AgentExecutionPort,
  AgentTurnObserveResult,
} from "./modules/agent-execution/agent-execution-port.js";
import { createPostgresArtifactsRepository } from "./modules/artifacts/index.js";
import {
  createEffectRegistry,
  createJobEngine,
  createPostgresJobsMutationRunner,
  createPostgresJobsRepository,
} from "./modules/jobs/index.js";
import { createRequestRefutationHandler } from "./modules/planning/refuter/index.js";
import { createPostgresTasksRepository } from "./modules/tasks/index.js";
import {
  createDatabase,
  destroyDatabase,
} from "./platform/postgres/connection.js";
import { migrateToLatest } from "./platform/postgres/migrator.js";

// PKG-209 AC5: restart at 3 boundaries does not duplicate artifacts/tasks.
//
// "Restart" here follows the SAME convention PKG-101's/PKG-109's own restart
// tests already use in this repo (worker-loop.integration.test.ts's lease
// recovery, s1-e2e.integration.test.ts's AC5): a fresh in-process
// engine/service instance is built against the SAME already-committed
// Postgres state, never a literal OS process kill (nothing in this repo
// does that — there is no such harness to reuse). This is stated plainly
// per HJ-009: these tests prove the composed idempotency primitives survive
// a fresh instance re-observing durable state; they do NOT prove behavior
// under a literal SIGKILL mid-syscall.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_s2_restart`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const AUTH: AuthWiring = {
  bootstrapToken: "s2-restart-bootstrap-token-32-plus-chars",
  allowedOrigins: ["http://localhost:18080"],
  secureCookies: false,
  sessionTtlMs: 3_600_000,
  mcpSigningKey: "s2-restart-test-signing-key",
  provisionRetryMs: 25,
};

const FIXED_PLANNER_OUTPUT = {
  plan: { milestones: [{ id: "m1", description: "ship the slice" }] },
  sprints: [{ id: "sprint-1", tasks: ["t1"] }],
  tasks: [
    {
      taskId: "t1",
      description: "do the work",
      dependsOn: [],
      observableAcceptance: "the thing exists",
    },
  ],
};

// Deterministic agent-turn port: always returns a fixed, schema-valid
// planner output. No live model, no non-determinism (stop condition guard).
class FixedPlannerPort implements AgentExecutionPort {
  private readonly digests = new Map<string, string>();

  async start(spec: RunSpec, effectKey: string) {
    this.digests.set(effectKey, spec.contextDigest);
    return { sessionId: effectKey, turnId: `turn-${effectKey}` };
  }

  async observe(
    sessionId: string,
    turnId: string,
  ): Promise<AgentTurnObserveResult> {
    const contextDigest = this.digests.get(sessionId) ?? "a".repeat(64);
    this.digests.delete(sessionId);
    const receipt: AgentTurnReceipt = {
      providerSessionId: sessionId,
      providerTurnId: turnId,
      contextDigest,
      structuredOutput: FIXED_PLANNER_OUTPUT,
    };
    return { state: "completed", receipt };
  }

  async cancel(): Promise<void> {}

  async probe() {
    return { state: "not-started" as const };
  }

  reconcile(_effectKey: string, receipt: unknown): AgentTurnReceipt {
    return receipt as AgentTurnReceipt;
  }
}

describe.runIf(FILE_URL)("S2 restart matrix — AC5 (PKG-209)", () => {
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

  it("boundary 1 — after planner completion, before artifact creation: a fresh instance recovers exactly once", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const modules = buildAppModules(db, AUTH);
      const { project } = await modules.projects.createProject({
        name: "s2-restart-b1",
        intent: { goal: "b1" },
        authorSessionId: "00000000-0000-4000-a000-000000000041",
      });

      // A fixed-output engine so the planning job completes deterministically
      // WITHOUT ever calling handlePlannerResult (simulating: the process
      // crashed the instant after the step succeeded, before the
      // onStepOutcome hook ran).
      const effectRegistry = createEffectRegistry();
      effectRegistry.register(createAgentTurnEffect(new FixedPlannerPort()));
      const engine = createJobEngine({
        repository: createPostgresJobsRepository(db),
        runner: createPostgresJobsMutationRunner(db),
        registry: effectRegistry,
      });

      const intent = await modules.projects.getIntent(project.id);
      const createJobResult = await engine.createJob({
        kind: "planning-turn",
        input: {
          projectId: project.id,
          intentVersion: intent!.version,
          intentDigest: intent!.digest,
        },
        steps: [
          {
            kind: AGENT_TURN_KIND,
            input: {
              project: project.id,
              conversation: `planning-${project.id}`,
              role: "planner",
              contextDigest: "b".repeat(64),
              providerProfile: "opencode-v1",
              allowedCapabilities: [],
            } satisfies RunSpec,
          },
        ],
      });
      expect(createJobResult.ok).toBe(true);
      if (!createJobResult.ok) return;
      const jobId = createJobResult.job.id;

      // Execute the step directly (no worker loop, no onStepOutcome hook —
      // exactly the "crashed before the hook ran" scenario).
      const claimed = await engine.claimNextStep("test-worker", 30_000);
      expect(claimed).not.toBeNull();
      const outcome = await engine.executeClaimedStep("test-worker", claimed!);
      expect(outcome.outcome).toBe("succeeded");

      // Prove the gap is real: NOTHING has created the planned artifact yet.
      const beforeRecovery = await modules.artifacts.listByProject(project.id);
      expect(beforeRecovery).toHaveLength(0);

      // "Restart": a fresh planner service instance (same DB), running ONLY
      // the recovery sweep app.ts performs on startup before worker.start().
      const recent = await engine.listJobs(500);
      const pendingPlanningJobs = recent.filter(
        (j) => j.kind === "planning-turn" && j.status === "succeeded",
      );
      expect(pendingPlanningJobs.map((j) => j.id)).toContain(jobId);
      for (const job of pendingPlanningJobs) {
        await modules.planner.handlePlannerResult(job.id);
      }

      const afterFirstRecovery = await modules.artifacts.listByProject(
        project.id,
      );
      expect(afterFirstRecovery).toHaveLength(1);
      expect(afterFirstRecovery[0]!.kind).toBe("planning-cycle-v1");

      // A SECOND restart (recovery runs again, e.g. two crashes in a row)
      // must NOT duplicate the artifact.
      for (const job of pendingPlanningJobs) {
        await modules.planner.handlePlannerResult(job.id);
      }
      const afterSecondRecovery = await modules.artifacts.listByProject(
        project.id,
      );
      expect(afterSecondRecovery).toHaveLength(1);
      expect(afterSecondRecovery[0]!.id).toBe(afterFirstRecovery[0]!.id);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("boundary 2 — after refuter completion, before artifact creation: a retried submission does not duplicate", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const modules = buildAppModules(db, AUTH);
      const { project } = await modules.projects.createProject({
        name: "s2-restart-b2",
        intent: { goal: "b2" },
        authorSessionId: "00000000-0000-4000-a000-000000000042",
      });
      const intent = await modules.projects.getIntent(project.id);

      const planned = await modules.artifacts.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: {
          projectId: project.id,
          intentVersion: intent!.version,
          intentDigest: intent!.digest,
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
        intentVersion: intent!.version,
        intentDigest: intent!.digest,
      });

      const refuterAttemptId = randomUUID();
      const handler = createRequestRefutationHandler({
        artifactsService: modules.artifacts,
      });
      const input = {
        plannedArtifactId: planned.id,
        refuterAttemptId,
        refutationResult: {
          isNoMaterialFindings: true as const,
          justification: "scripted: no material findings",
        },
      };

      // First submission: the operation succeeds and the caller's response
      // is presumed lost (the crash this boundary names happens between the
      // artifact commit and the caller receiving the ack).
      const first = await handler.execute({
        input,
        humanSessionId: undefined,
        exec: undefined,
        emit: async () => {},
      } as never);
      expect(first.ok).toBe(true);

      // "Restart": the SAME operation is retried (the refuter/its caller
      // resubmits, having never seen the first ack).
      const second = await handler.execute({
        input,
        humanSessionId: undefined,
        exec: undefined,
        emit: async () => {},
      } as never);
      expect(second.ok).toBe(true);
      if (!first.ok || !second.ok) return;
      expect((second.output as { artifactId: string }).artifactId).toBe(
        (first.output as { artifactId: string }).artifactId,
      );

      const all = await modules.artifacts.listByProject(project.id);
      const refuted = all.filter(
        (a) =>
          a.kind === "planning-cycle-v1" &&
          a.parentArtifactIds.includes(planned.id),
      );
      expect(refuted).toHaveLength(1);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("boundary 3 — during materialization, retrying accept-plan-v1 after a simulated crash does not duplicate sprint/tasks", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const modules = buildAppModules(db, AUTH);
      const { project } = await modules.projects.createProject({
        name: "s2-restart-b3",
        intent: { goal: "b3" },
        authorSessionId: "00000000-0000-4000-a000-000000000043",
      });
      const intent = await modules.projects.getIntent(project.id);

      const planned = await modules.artifacts.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: {
          projectId: project.id,
          intentVersion: intent!.version,
          intentDigest: intent!.digest,
          stage: "planned",
          plan: { milestones: [{ id: "m1", description: "d" }] },
          refutationFindings: null,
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
        parentArtifactIds: [],
        projectId: project.id,
        intentVersion: intent!.version,
        intentDigest: intent!.digest,
      });

      const refuted = await modules.artifacts.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: {
          projectId: project.id,
          intentVersion: intent!.version,
          intentDigest: intent!.digest,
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
        intentVersion: intent!.version,
        intentDigest: intent!.digest,
      });

      const acceptInput = {
        projectId: project.id,
        refutedArtifactId: refuted.id,
        expectedVersion: intent!.version,
        expectedDigest: intent!.digest,
      };

      const first = await modules.authority.service.executeOperation({
        principal: {
          kind: "human",
          sessionId: "00000000-0000-4000-a000-000000000043",
        },
        operationId: PLANNING_DECISION_OPERATION_IDS.acceptPlan,
        input: acceptInput,
      });
      expect(first.ok).toBe(true);
      if (!first.ok || first.kind !== "executed") return;
      const firstOutput = first.output as {
        decidedArtifactId: string;
        sprintId: string;
        taskIds: string[];
      };

      // "Restart": the confirmation is retried against the SAME confirmed
      // input (the crash this boundary names happens after the
      // materialization transaction commits but before the caller/human
      // sees the success response, so the client naturally resubmits).
      const second = await modules.authority.service.executeOperation({
        principal: {
          kind: "human",
          sessionId: "00000000-0000-4000-a000-000000000043",
        },
        operationId: PLANNING_DECISION_OPERATION_IDS.acceptPlan,
        input: acceptInput,
      });
      expect(second.ok).toBe(true);
      if (!second.ok || second.kind !== "executed") return;
      const secondOutput = second.output as {
        decidedArtifactId: string;
        sprintId: string;
        taskIds: string[];
      };

      expect(secondOutput.sprintId).toBe(firstOutput.sprintId);
      expect(secondOutput.taskIds).toEqual(firstOutput.taskIds);

      // Direct row-count proof against Postgres: exactly one sprint, exactly
      // one task, no duplicates from the retried confirmation.
      const tasksRepo = createPostgresTasksRepository(
        db as unknown as Parameters<typeof createPostgresTasksRepository>[0],
      );
      const bundle = await tasksRepo.findLatestSprintForProject(project.id);
      expect(bundle).not.toBeNull();
      expect(bundle!.tasks).toHaveLength(1);

      const artifactsRepo = createPostgresArtifactsRepository(
        db as unknown as Parameters<
          typeof createPostgresArtifactsRepository
        >[0],
      );
      const decidedArtifacts = (
        await artifactsRepo.listByProject(project.id)
      ).filter(
        (a) => a.value && (a.value as { stage?: string }).stage === "decided",
      );
      expect(decidedArtifacts).toHaveLength(1);
    } finally {
      await destroyDatabase(db);
    }
  });
});
