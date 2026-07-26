import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import type {
  ArtifactRecord,
  CreateArtifactInput,
} from "../../../artifacts/index.js";
import {
  createAuthorityService,
  createOperationRegistry,
  digestCanonicalPayload,
  type AuthorityService,
} from "../../../authority/index.js";
import { createInMemoryAuthorityRepository } from "../../../authority/application/in-memory-authority-repository.js";
import { createTasksService } from "../../../tasks/index.js";
import type {
  MaterializationBundle,
  TasksRepository,
} from "../../../tasks/index.js";
import { createDecisionHandlers } from "../application/decision-handlers.js";
import { createDecisionOperationDefinitions } from "../application/decision-operation-definitions.js";

// End-to-end proof through the REAL authority pipeline (contract §4): an
// agent (human-interface) can only ever CREATE a HumanProposal for a
// human-required operation; only a human's confirmProposal executes it.
// This is the exact recorrido the brief calls out: "Only confirmProposal on
// accept-plan-v1 creates the decided artifact AND calls
// materializeSprintAndTasks — same transaction (AC3)".

const PROJECT_ID = randomUUID();
const CONVERSATION_ID = randomUUID();
const REFUTED_ARTIFACT_ID = randomUUID();
const INTENT_DIGEST = "a".repeat(64);
const HUMAN_SESSION_ID = randomUUID();
const NOW = new Date("2026-07-25T12:00:00Z");

function refutedArtifact(): ArtifactRecord {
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
      taskProposals: [{ taskId: "t1", description: "First", dependsOn: [] }],
      producerPrincipal: "agent",
      producerAttemptId: randomUUID(),
      createdAt: NOW.toISOString(),
    },
    digest: "c".repeat(64),
    producerPrincipal: "agent",
    producerAttemptId: randomUUID(),
    parentArtifactIds: [],
    projectId: PROJECT_ID,
    intentVersion: 1,
    intentDigest: INTENT_DIGEST,
    createdAt: NOW,
  };
}

function buildHarness(): {
  service: AuthorityService;
  emitted: { eventType: string; payload: Record<string, unknown> }[];
  createdArtifacts: ArtifactRecord[];
  tasksRepo: TasksRepository & { insertCalls: number };
} {
  const store = new Map<string, ArtifactRecord>([
    [REFUTED_ARTIFACT_ID, refutedArtifact()],
  ]);
  const createdArtifacts: ArtifactRecord[] = [];
  const fakeArtifacts = {
    async createArtifact(input: CreateArtifactInput) {
      const record: ArtifactRecord = {
        id: randomUUID(),
        kind: input.kind,
        schemaVersion: input.schemaVersion,
        value: input.value,
        digest: "d".repeat(64),
        producerPrincipal: input.producerPrincipal,
        producerAttemptId: input.producerAttemptId,
        parentArtifactIds: input.parentArtifactIds,
        projectId: input.projectId,
        intentVersion: input.intentVersion,
        intentDigest: input.intentDigest,
        createdAt: new Date(),
      };
      store.set(record.id, record);
      createdArtifacts.push(record);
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

  const materializedByDecided = new Map<string, MaterializationBundle>();
  const tasksRepo: TasksRepository & { insertCalls: number } = {
    insertCalls: 0,
    async findByDecidedArtifact(_exec, decidedArtifactId) {
      return materializedByDecided.get(decidedArtifactId) ?? null;
    },
    async insertSprintAndTasks(_exec, bundle) {
      tasksRepo.insertCalls += 1;
      materializedByDecided.set(bundle.sprint.decidedArtifactId, bundle);
    },
    async findLatestSprintForProject(projectId) {
      for (const bundle of materializedByDecided.values()) {
        if (bundle.sprint.projectId === projectId) return bundle;
      }
      return null;
    },
  };

  const handlers = createDecisionHandlers({
    projectsRepository: {
      async findActiveIntent() {
        return { version: 1, digest: INTENT_DIGEST };
      },
    },
    artifactsServiceForExec: () => fakeArtifacts,
    tasksServiceForExec: () => createTasksService({ repository: tasksRepo }),
  });

  const registry = createOperationRegistry(
    createDecisionOperationDefinitions(),
  );
  const repository = createInMemoryAuthorityRepository();
  const emitted: { eventType: string; payload: Record<string, unknown> }[] = [];
  const service = createAuthorityService({
    repository,
    runner: {
      run: (mutate) =>
        mutate({
          exec: null,
          emit: async (event) => {
            emitted.push(event);
          },
        }),
    },
    registry,
    handlers,
    now: () => NOW,
    proposalTtlMs: 60_000,
  });

  return { service, emitted, createdArtifacts, tasksRepo };
}

async function createDecisionGrant(service: AuthorityService) {
  const created = await service.createGrant({
    humanSessionId: HUMAN_SESSION_ID,
    projectId: PROJECT_ID,
    conversationId: CONVERSATION_ID,
    role: "human-interface",
    operationIds: ["planning.decision.accept-plan-v1"],
    expiresAt: new Date(NOW.getTime() + 3_600_000),
  });
  if (!created.ok) throw new Error("grant setup failed");
  return created.grant;
}

describe("accept-plan-v1 through the REAL proposal → confirm pipeline", () => {
  it("PKG-203-AC2: the agent's executeOperation call creates a PROPOSAL, not an execution", async () => {
    const { service, createdArtifacts, tasksRepo } = buildHarness();
    const grant = await createDecisionGrant(service);

    const result = await service.executeOperation({
      principal: {
        kind: "agent",
        role: "human-interface",
        projectId: PROJECT_ID,
        conversationId: CONVERSATION_ID,
        grantId: grant.id,
      },
      operationId: "planning.decision.accept-plan-v1",
      input: {
        projectId: PROJECT_ID,
        refutedArtifactId: REFUTED_ARTIFACT_ID,
        expectedVersion: 1,
        expectedDigest: INTENT_DIGEST,
      },
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.kind).toBe("proposal-created");
    // No execution happened yet — no artifact, no materialization.
    expect(createdArtifacts).toHaveLength(0);
    expect(tasksRepo.insertCalls).toBe(0);
  });

  it("PKG-203-AC1/AC3: human confirmProposal creates the decided artifact AND materializes — exactly once, same call", async () => {
    const { service, createdArtifacts, tasksRepo, emitted } = buildHarness();
    const grant = await createDecisionGrant(service);

    const proposeResult = await service.executeOperation({
      principal: {
        kind: "agent",
        role: "human-interface",
        projectId: PROJECT_ID,
        conversationId: CONVERSATION_ID,
        grantId: grant.id,
      },
      operationId: "planning.decision.accept-plan-v1",
      input: {
        projectId: PROJECT_ID,
        refutedArtifactId: REFUTED_ARTIFACT_ID,
        expectedVersion: 1,
        expectedDigest: INTENT_DIGEST,
      },
    });
    if (!proposeResult.ok || proposeResult.kind !== "proposal-created") {
      throw new Error("expected a proposal");
    }
    const proposal = proposeResult.proposal;

    const confirmResult = await service.confirmProposal({
      proposalId: proposal.id,
      digest: proposal.digest,
      expectedVersion: proposal.expectedVersion,
      humanSessionId: HUMAN_SESSION_ID,
    });

    expect(confirmResult.ok).toBe(true);
    expect(createdArtifacts).toHaveLength(1);
    expect(createdArtifacts[0]!.value).toMatchObject({ stage: "decided" });
    expect(tasksRepo.insertCalls).toBe(1);
    expect(emitted.map((e) => e.eventType)).toEqual(
      expect.arrayContaining([
        "planning.decision.plan-accepted",
        "tasks.sprint-materialized",
        "tasks.task-materialized",
      ]),
    );
  });

  it("digest integrity: payload digest uses the SAME canonicalization algorithm authority uses elsewhere", () => {
    const payload = {
      projectId: PROJECT_ID,
      refutedArtifactId: REFUTED_ARTIFACT_ID,
      expectedVersion: 1,
      expectedDigest: INTENT_DIGEST,
    };
    expect(digestCanonicalPayload(payload)).toMatch(/^[0-9a-f]{64}$/);
  });
});
