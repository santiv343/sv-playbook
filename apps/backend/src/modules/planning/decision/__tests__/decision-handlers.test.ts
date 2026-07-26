import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type {
  ArtifactRecord,
  ArtifactsService,
  CreateArtifactInput,
} from "../../../artifacts/index.js";
import type { OperationExecutorContext } from "../../../authority/index.js";
import { createTasksService } from "../../../tasks/index.js";
import type {
  MaterializationBundle,
  TasksRepository,
} from "../../../tasks/index.js";
import {
  createDecisionHandlers,
  DependencyGraphError,
  type DecisionHandlerDeps,
} from "../application/decision-handlers.js";

const PROJECT_ID = randomUUID();
const INTENT_DIGEST = "a".repeat(64);
const REFUTED_ARTIFACT_ID = randomUUID();

function createFakeArtifactsService(
  seed: ArtifactRecord[] = [],
): ArtifactsService & { readonly created: ArtifactRecord[] } {
  const store = new Map<string, ArtifactRecord>(seed.map((a) => [a.id, a]));
  const created: ArtifactRecord[] = [];
  return {
    created,
    async createArtifact(input: CreateArtifactInput) {
      const record: ArtifactRecord = {
        id: randomUUID(),
        kind: input.kind,
        schemaVersion: input.schemaVersion,
        value: input.value,
        digest: "b".repeat(64),
        producerPrincipal: input.producerPrincipal,
        producerAttemptId: input.producerAttemptId,
        parentArtifactIds: input.parentArtifactIds,
        projectId: input.projectId,
        intentVersion: input.intentVersion,
        intentDigest: input.intentDigest,
        createdAt: new Date(),
      };
      store.set(record.id, record);
      created.push(record);
      return record;
    },
    async getArtifact(id: string) {
      return store.get(id);
    },
    async listByProject(projectId: string) {
      return [...store.values()].filter((a) => a.projectId === projectId);
    },
    async verifyLineage() {
      return true;
    },
    async isStale() {
      return false;
    },
  };
}

function refutedArtifact(
  taskProposals: { taskId: string; description: string; dependsOn: string[] }[],
): ArtifactRecord {
  return {
    id: REFUTED_ARTIFACT_ID,
    kind: "planning-cycle-v1",
    schemaVersion: "1",
    value: {
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
      stage: "refuted",
      plan: { milestones: [{ id: "m1", description: "M1" }] },
      refutationFindings: [
        {
          findingId: "f1",
          severity: "info",
          claim: "none material",
          evidence: "no material findings",
          consequence: "none",
          suggestedResolution: "proceed",
        },
      ],
      humanDecision: null,
      sprintProposal: null,
      taskProposals,
      producerPrincipal: "agent",
      producerAttemptId: randomUUID(),
      createdAt: new Date().toISOString(),
    },
    digest: "c".repeat(64),
    producerPrincipal: "agent",
    producerAttemptId: randomUUID(),
    parentArtifactIds: [],
    projectId: PROJECT_ID,
    intentVersion: 1,
    intentDigest: INTENT_DIGEST,
    createdAt: new Date(),
  };
}

function createFakeTasksRepository(): TasksRepository & {
  insertCalls: number;
} {
  const byDecidedArtifact = new Map<string, MaterializationBundle>();
  return {
    insertCalls: 0,
    async findByDecidedArtifact(_exec, decidedArtifactId) {
      return byDecidedArtifact.get(decidedArtifactId) ?? null;
    },
    async insertSprintAndTasks(_exec, bundle) {
      this.insertCalls += 1;
      byDecidedArtifact.set(bundle.sprint.decidedArtifactId, bundle);
    },
    async findLatestSprintForProject(projectId) {
      for (const bundle of byDecidedArtifact.values()) {
        if (bundle.sprint.projectId === projectId) return bundle;
      }
      return null;
    },
  };
}

function makeDeps(
  refuted: ArtifactRecord,
  overrides: Partial<DecisionHandlerDeps> = {},
): {
  deps: DecisionHandlerDeps;
  artifacts: ReturnType<typeof createFakeArtifactsService>;
  tasksRepo: ReturnType<typeof createFakeTasksRepository>;
} {
  const artifacts = createFakeArtifactsService([refuted]);
  const tasksRepo = createFakeTasksRepository();
  const deps: DecisionHandlerDeps = {
    projectsRepository: {
      async findActiveIntent() {
        return { version: 1, digest: INTENT_DIGEST };
      },
    },
    artifactsServiceForExec: () => artifacts,
    tasksServiceForExec: () => createTasksService({ repository: tasksRepo }),
    ...overrides,
  };
  return { deps, artifacts, tasksRepo };
}

function makeCtx(input: unknown): OperationExecutorContext {
  return {
    exec: {},
    emit: async () => {},
    input,
    humanSessionId: randomUUID(),
  };
}

describe("accept-plan-v1", () => {
  it("PKG-203-AC3/AC5: creates the decided artifact and materializes the sprint/tasks in one call, referencing the exact intent/decided artifact", async () => {
    const refuted = refutedArtifact([
      { taskId: "t1", description: "First", dependsOn: [] },
      { taskId: "t2", description: "Second", dependsOn: ["t1"] },
    ]);
    const { deps, artifacts } = makeDeps(refuted);
    const handlers = createDecisionHandlers(deps);
    const handler = handlers.get("planning.decision.accept-plan-v1")!;

    const outcome = await handler.execute(
      makeCtx({
        projectId: PROJECT_ID,
        refutedArtifactId: REFUTED_ARTIFACT_ID,
        expectedVersion: 1,
        expectedDigest: INTENT_DIGEST,
      }),
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const output = outcome.output as {
      decidedArtifactId: string;
      sprintId: string;
      taskIds: string[];
    };
    expect(output.taskIds).toHaveLength(2);
    expect(artifacts.created).toHaveLength(1);
    expect(artifacts.created[0]!.value).toMatchObject({ stage: "decided" });
    expect(artifacts.created[0]!.intentVersion).toBe(1);
    expect(artifacts.created[0]!.intentDigest).toBe(INTENT_DIGEST);
  });

  it("PKG-203-AC1: stale intent digest blocks confirmation", async () => {
    const refuted = refutedArtifact([
      { taskId: "t1", description: "First", dependsOn: [] },
    ]);
    const { deps } = makeDeps(refuted, {
      projectsRepository: {
        async findActiveIntent() {
          return { version: 2, digest: "f".repeat(64) };
        },
      },
    });
    const handlers = createDecisionHandlers(deps);
    const handler = handlers.get("planning.decision.accept-plan-v1")!;

    const outcome = await handler.execute(
      makeCtx({
        projectId: PROJECT_ID,
        refutedArtifactId: REFUTED_ARTIFACT_ID,
        expectedVersion: 1,
        expectedDigest: INTENT_DIGEST,
      }),
    );

    expect(outcome.ok).toBe(false);
    if (outcome.ok) return;
    expect(outcome.reason).toBe("stale");
  });

  it("PKG-203-AC4: a cyclic task batch throws BEFORE the decided artifact is created (no partial writes)", async () => {
    const refuted = refutedArtifact([
      { taskId: "t1", description: "a", dependsOn: ["t2"] },
      { taskId: "t2", description: "b", dependsOn: ["t1"] },
    ]);
    const { deps, artifacts, tasksRepo } = makeDeps(refuted);
    const handlers = createDecisionHandlers(deps);
    const handler = handlers.get("planning.decision.accept-plan-v1")!;

    await expect(
      handler.execute(
        makeCtx({
          projectId: PROJECT_ID,
          refutedArtifactId: REFUTED_ARTIFACT_ID,
          expectedVersion: 1,
          expectedDigest: INTENT_DIGEST,
        }),
      ),
    ).rejects.toThrow(DependencyGraphError);

    expect(artifacts.created).toHaveLength(0);
    expect(tasksRepo.insertCalls).toBe(0);
  });
});

describe("reject-plan-v1", () => {
  it("PKG-203-AC6: reject creates the decided artifact but NO sprint/tasks", async () => {
    const refuted = refutedArtifact([
      { taskId: "t1", description: "First", dependsOn: [] },
    ]);
    const { deps, artifacts, tasksRepo } = makeDeps(refuted);
    const handlers = createDecisionHandlers(deps);
    const handler = handlers.get("planning.decision.reject-plan-v1")!;

    const outcome = await handler.execute(
      makeCtx({
        projectId: PROJECT_ID,
        refutedArtifactId: REFUTED_ARTIFACT_ID,
        expectedVersion: 1,
        expectedDigest: INTENT_DIGEST,
        reason: "not good enough",
      }),
    );

    expect(outcome.ok).toBe(true);
    expect(artifacts.created).toHaveLength(1);
    expect(artifacts.created[0]!.value).toMatchObject({
      stage: "decided",
      humanDecision: { outcome: "rejected", reason: "not good enough" },
    });
    expect(tasksRepo.insertCalls).toBe(0);
  });
});

describe("amend-plan-v1", () => {
  it("records the amend decision and signals the frontend can re-trigger planning", async () => {
    const refuted = refutedArtifact([
      { taskId: "t1", description: "First", dependsOn: [] },
    ]);
    const { deps, tasksRepo } = makeDeps(refuted);
    const handlers = createDecisionHandlers(deps);
    const handler = handlers.get("planning.decision.amend-plan-v1")!;

    const outcome = await handler.execute(
      makeCtx({
        projectId: PROJECT_ID,
        refutedArtifactId: REFUTED_ARTIFACT_ID,
        expectedVersion: 1,
        expectedDigest: INTENT_DIGEST,
        amendmentReason: "narrow scope",
      }),
    );

    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.output).toMatchObject({ canRetriggerPlanning: true });
    expect(tasksRepo.insertCalls).toBe(0);
  });
});
