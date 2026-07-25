import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { AgentRole } from "@sv-playbook/contracts/authority";

import { digestCanonicalPayload } from "../domain/canonical.js";
import type { OperationDefinition } from "../domain/operation-definition.js";
import {
  createAuthorityService,
  type AuthorityService,
  type OperationExecutorContext,
  type OperationHandlers,
  type OperationPrincipal,
} from "./authority-service.js";
import { createInMemoryAuthorityRepository } from "./in-memory-authority-repository.js";
import type { MutationAndEvent } from "./authority-service.js";
import { createOperationRegistry } from "./operation-registry.js";

// Authority service unit tests (PKG-100, REQ-008/REQ-009). The repository
// port runs on the in-memory adapter; the runner records events; handler
// spies prove whether the operation executed. Postgres and HTTP are covered
// by their own integration tests.

const NOW = new Date("2026-07-25T12:00:00.000Z");
const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const CONVERSATION_ID = "44444444-4444-4444-8444-444444444444";
const HUMAN_SESSION_ID = "22222222-2222-4222-8222-222222222222";

const AMEND_INPUT = {
  projectId: PROJECT_ID,
  expectedVersion: 1,
  payload: { goal: "ship S1" },
  reason: "planning asked",
};

interface AmendCall {
  readonly input: unknown;
  readonly humanSessionId: string | null;
}

interface Fixture {
  readonly service: AuthorityService;
  readonly emitted: MutationAndEvent[];
  readonly amendCalls: AmendCall[];
  readonly setNow: (now: Date) => void;
  readonly setAmendOutcome: (
    outcome:
      | { ok: true; output: unknown }
      | {
          ok: false;
          reason: "stale";
          currentVersion: number;
          currentDigest: string;
        },
  ) => void;
}

function testDefinitions(): OperationDefinition[] {
  return [
    {
      id: "projects.list",
      summary: "Lists projects.",
      authorityClass: "delegable",
      scopes: ["project:read"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: z.object({}).strict(),
      output: z.object({ projects: z.array(z.unknown()) }),
      problems: [],
    },
    {
      id: "projects.intent.amend",
      summary: "Activates a new intent version.",
      authorityClass: "human-required",
      scopes: ["project:intent"],
      executionMode: "sync",
      idempotency: "cas",
      eventType: "IntentAmended",
      receiptType: "human-proposal-receipt-v1",
      input: z
        .object({
          projectId: z.uuid(),
          expectedVersion: z.number().int().positive(),
          payload: z.object({ goal: z.string().min(1) }).strict(),
          reason: z.string().min(1),
        })
        .strict(),
      output: z.object({ done: z.boolean() }),
      problems: [],
      extractDocument: (input) => (input as { payload: unknown }).payload,
    },
    {
      id: "delivery.start-task",
      summary: "Starts the next ready task delivery.",
      authorityClass: "system-only",
      scopes: ["delivery"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: z.object({}).strict(),
      output: z.object({ done: z.boolean() }),
      problems: [],
    },
    {
      id: "artifacts.create",
      summary: "Creates an agent artifact.",
      authorityClass: "agent-owned",
      scopes: ["artifacts"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: z.object({}).strict(),
      output: z.object({ done: z.boolean() }),
      problems: [],
    },
  ];
}

function createFixture(): Fixture {
  const repository = createInMemoryAuthorityRepository();
  const emitted: MutationAndEvent[] = [];
  const amendCalls: AmendCall[] = [];
  let now = NOW;
  let amendOutcome:
    | { ok: true; output: unknown }
    | {
        ok: false;
        reason: "stale";
        currentVersion: number;
        currentDigest: string;
      } = { ok: true, output: { done: true } };

  const handlers: OperationHandlers = new Map([
    [
      "projects.list",
      {
        execute: async () => ({ ok: true, output: { projects: [] } }),
      },
    ],
    [
      "projects.intent.amend",
      {
        execute: async (ctx: OperationExecutorContext) => {
          amendCalls.push({
            input: ctx.input,
            humanSessionId: ctx.humanSessionId,
          });
          return amendOutcome;
        },
        readCurrentState: async () => ({
          version: 1,
          document: { goal: "current" },
        }),
      },
    ],
    [
      "artifacts.create",
      {
        execute: async () => ({ ok: true, output: { done: true } }),
      },
    ],
  ]);

  let ids = 0;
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
    registry: createOperationRegistry(testDefinitions()),
    handlers,
    now: () => now,
    createId: () => `id-${++ids}`,
    proposalTtlMs: 60_000,
  });

  return {
    service,
    emitted,
    amendCalls,
    setNow: (value) => {
      now = value;
    },
    setAmendOutcome: (outcome) => {
      amendOutcome = outcome;
    },
  };
}

async function createPlannerGrant(
  service: AuthorityService,
  operationIds: readonly string[] = ["projects.intent.amend", "projects.list"],
) {
  const created = await service.createGrant({
    humanSessionId: HUMAN_SESSION_ID,
    projectId: PROJECT_ID,
    conversationId: CONVERSATION_ID,
    role: "planner",
    operationIds,
    expiresAt: new Date(NOW.getTime() + 3_600_000),
  });
  if (!created.ok) throw new Error("grant setup failed");
  return created.grant;
}

function agentFor(
  grantId: string,
  role: AgentRole = "planner",
): OperationPrincipal {
  return {
    kind: "agent",
    role,
    projectId: PROJECT_ID,
    conversationId: CONVERSATION_ID,
    grantId,
  };
}

const HUMAN: OperationPrincipal = {
  kind: "human",
  sessionId: HUMAN_SESSION_ID,
};

async function proposeAmend(
  service: AuthorityService,
  grantId: string,
  input: unknown = AMEND_INPUT,
) {
  const result = await service.executeOperation({
    principal: agentFor(grantId),
    operationId: "projects.intent.amend",
    input,
  });
  if (!result.ok || result.kind !== "proposal-created") {
    throw new Error("proposal setup failed");
  }
  return result.proposal;
}

describe("createGrant", () => {
  it("creates a grant and emits DelegationGrantCreated", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    expect(grant.version).toBe(1);
    expect(grant.revokedAt).toBeNull();
    expect(fixture.emitted.map((e) => e.eventType)).toEqual([
      "DelegationGrantCreated",
    ]);
    expect(fixture.emitted[0]!.payload).toMatchObject({
      grantId: grant.id,
      role: "planner",
      operationIds: ["projects.intent.amend", "projects.list"],
    });
  });

  it("rejects unknown operation ids", async () => {
    const fixture = createFixture();
    const result = await fixture.service.createGrant({
      humanSessionId: HUMAN_SESSION_ID,
      projectId: PROJECT_ID,
      conversationId: CONVERSATION_ID,
      role: "planner",
      operationIds: ["projects.unknown"],
      expiresAt: new Date(NOW.getTime() + 1000),
    });
    expect(result).toEqual({
      ok: false,
      reason: "unknown-operation",
      operationId: "projects.unknown",
    });
  });

  it("rejects grants covering system-only or agent-owned operations", async () => {
    const fixture = createFixture();
    for (const operationId of ["delivery.start-task", "artifacts.create"]) {
      const result = await fixture.service.createGrant({
        humanSessionId: HUMAN_SESSION_ID,
        projectId: PROJECT_ID,
        conversationId: CONVERSATION_ID,
        role: "planner",
        operationIds: [operationId],
        expiresAt: new Date(NOW.getTime() + 1000),
      });
      expect(result).toEqual({
        ok: false,
        reason: "operation-not-delegable",
        operationId,
      });
    }
  });

  it("rejects an expiry in the past", async () => {
    const fixture = createFixture();
    const result = await fixture.service.createGrant({
      humanSessionId: HUMAN_SESSION_ID,
      projectId: PROJECT_ID,
      conversationId: CONVERSATION_ID,
      role: "planner",
      operationIds: ["projects.list"],
      expiresAt: new Date(NOW.getTime() - 1000),
    });
    expect(result).toEqual({ ok: false, reason: "invalid-expiry" });
  });
});

describe("revokeGrant", () => {
  it("revokes with CAS, bumps the version and emits DelegationGrantRevoked", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const revoked = await fixture.service.revokeGrant({
      grantId: grant.id,
      expectedVersion: 1,
    });
    expect(revoked.ok).toBe(true);
    if (revoked.ok) {
      expect(revoked.grant.version).toBe(2);
      expect(revoked.grant.revokedAt).toEqual(NOW);
    }
    expect(fixture.emitted.map((e) => e.eventType)).toContain(
      "DelegationGrantRevoked",
    );
  });

  it("a stale expected version or a double revoke is a typed conflict", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    await fixture.service.revokeGrant({
      grantId: grant.id,
      expectedVersion: 1,
    });
    const again = await fixture.service.revokeGrant({
      grantId: grant.id,
      expectedVersion: 1,
    });
    expect(again).toEqual({ ok: false, reason: "conflict", currentVersion: 2 });
    const missing = await fixture.service.revokeGrant({
      grantId: "99999999-9999-4999-8999-999999999999",
      expectedVersion: 1,
    });
    expect(missing).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("executeOperation — authority matrix (contract §4)", () => {
  it("unknown operation and invalid input are typed failures", async () => {
    const fixture = createFixture();
    const unknown = await fixture.service.executeOperation({
      principal: HUMAN,
      operationId: "projects.unknown",
      input: {},
    });
    expect(unknown).toEqual({ ok: false, reason: "unknown-operation" });
    const invalid = await fixture.service.executeOperation({
      principal: HUMAN,
      operationId: "projects.intent.amend",
      input: { expectedVersion: 0 },
    });
    expect(invalid).toEqual({ ok: false, reason: "invalid-input" });
  });

  it("system-only is forbidden for human and agent principals", async () => {
    const fixture = createFixture();
    const asHuman = await fixture.service.executeOperation({
      principal: HUMAN,
      operationId: "delivery.start-task",
      input: {},
    });
    expect(asHuman).toEqual({
      ok: false,
      reason: "forbidden",
      authorityClass: "system-only",
    });
    const grant = await createPlannerGrant(fixture.service);
    const asAgent = await fixture.service.executeOperation({
      principal: agentFor(grant.id),
      operationId: "delivery.start-task",
      input: {},
    });
    expect(asAgent).toEqual({
      ok: false,
      reason: "forbidden",
      authorityClass: "system-only",
    });
  });

  it("agent-owned is forbidden for a human principal", async () => {
    const fixture = createFixture();
    const result = await fixture.service.executeOperation({
      principal: HUMAN,
      operationId: "artifacts.create",
      input: {},
    });
    expect(result).toEqual({
      ok: false,
      reason: "forbidden",
      authorityClass: "agent-owned",
    });
  });

  it("a human executes delegable and human-required operations directly", async () => {
    const fixture = createFixture();
    const listed = await fixture.service.executeOperation({
      principal: HUMAN,
      operationId: "projects.list",
      input: {},
    });
    expect(listed).toEqual({
      ok: true,
      kind: "executed",
      output: { projects: [] },
    });
    const amended = await fixture.service.executeOperation({
      principal: HUMAN,
      operationId: "projects.intent.amend",
      input: AMEND_INPUT,
    });
    expect(amended.ok && amended.kind === "executed").toBe(true);
    expect(fixture.amendCalls).toHaveLength(1);
    expect(fixture.amendCalls[0]!.humanSessionId).toBe(HUMAN_SESSION_ID);
  });

  it("an agent without a valid grant never executes — grant-invalid", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const cases: OperationPrincipal[] = [
      // unknown grant
      agentFor("99999999-9999-4999-8999-999999999999"),
      // role mismatch
      agentFor(grant.id, "refuter"),
      // conversation mismatch
      {
        kind: "agent",
        role: "planner",
        projectId: PROJECT_ID,
        conversationId: HUMAN_SESSION_ID,
        grantId: grant.id,
      },
      // project mismatch
      {
        kind: "agent",
        role: "planner",
        projectId: HUMAN_SESSION_ID,
        conversationId: CONVERSATION_ID,
        grantId: grant.id,
      },
    ];
    for (const principal of cases) {
      const result = await fixture.service.executeOperation({
        principal,
        operationId: "projects.list",
        input: {},
      });
      expect(result).toEqual({ ok: false, reason: "grant-invalid" });
    }
  });

  it("expired or revoked grants are invalid; uncovered operations are invalid", async () => {
    const fixture = createFixture();
    const expiring = await createPlannerGrant(fixture.service);
    fixture.setNow(new Date(NOW.getTime() + 3_600_001));
    const expired = await fixture.service.executeOperation({
      principal: agentFor(expiring.id),
      operationId: "projects.list",
      input: {},
    });
    expect(expired).toEqual({ ok: false, reason: "grant-invalid" });

    fixture.setNow(NOW);
    const revokedGrant = await createPlannerGrant(fixture.service);
    await fixture.service.revokeGrant({
      grantId: revokedGrant.id,
      expectedVersion: 1,
    });
    const revoked = await fixture.service.executeOperation({
      principal: agentFor(revokedGrant.id),
      operationId: "projects.list",
      input: {},
    });
    expect(revoked).toEqual({ ok: false, reason: "grant-invalid" });

    const partial = await createPlannerGrant(fixture.service, [
      "projects.list",
    ]);
    const uncovered = await fixture.service.executeOperation({
      principal: agentFor(partial.id),
      operationId: "projects.intent.amend",
      input: AMEND_INPUT,
    });
    expect(uncovered).toEqual({ ok: false, reason: "grant-invalid" });
  });

  it("PKG-100-AC2: an agent executing a human-required operation gets a typed proposal — never an execution", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const result = await fixture.service.executeOperation({
      principal: agentFor(grant.id),
      operationId: "projects.intent.amend",
      input: AMEND_INPUT,
    });
    expect(result.ok && result.kind === "proposal-created").toBe(true);
    // The operation did NOT execute.
    expect(fixture.amendCalls).toHaveLength(0);
    if (result.ok && result.kind === "proposal-created") {
      const proposal = result.proposal;
      expect(proposal.status).toBe("pending");
      expect(proposal.proposerRole).toBe("planner");
      expect(proposal.grantId).toBe(grant.id);
      expect(proposal.grantVersion).toBe(1);
      expect(proposal.expectedVersion).toBe(1);
      expect(proposal.digest).toBe(digestCanonicalPayload(AMEND_INPUT));
    }
    expect(fixture.emitted.map((e) => e.eventType)).toContain(
      "HumanProposalCreated",
    );
  });

  it("an agent with a valid grant executes delegable operations", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const result = await fixture.service.executeOperation({
      principal: agentFor(grant.id),
      operationId: "projects.list",
      input: {},
    });
    expect(result).toEqual({
      ok: true,
      kind: "executed",
      output: { projects: [] },
    });
  });

  it("a stale CAS on direct human execution is a typed stale outcome", async () => {
    const fixture = createFixture();
    fixture.setAmendOutcome({
      ok: false,
      reason: "stale",
      currentVersion: 2,
      currentDigest: "d".repeat(64),
    });
    const result = await fixture.service.executeOperation({
      principal: HUMAN,
      operationId: "projects.intent.amend",
      input: AMEND_INPUT,
    });
    expect(result).toEqual({
      ok: false,
      reason: "stale",
      currentVersion: 2,
      currentDigest: "d".repeat(64),
    });
  });
});

describe("confirmProposal (REQ-009)", () => {
  it("not-found for an unknown proposal", async () => {
    const fixture = createFixture();
    const result = await fixture.service.confirmProposal({
      proposalId: "99999999-9999-4999-8999-999999999999",
      digest: "c".repeat(64),
      expectedVersion: 1,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(result).toEqual({ ok: false, reason: "not-found" });
  });

  it("PKG-100-AC4 (altered): a wrong digest or version confirms nothing and executes nothing", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);

    const wrongDigest = await fixture.service.confirmProposal({
      proposalId: proposal.id,
      digest: "f".repeat(64),
      expectedVersion: 1,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(wrongDigest).toEqual({ ok: false, reason: "digest-mismatch" });

    const wrongVersion = await fixture.service.confirmProposal({
      proposalId: proposal.id,
      digest: proposal.digest,
      expectedVersion: 99,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(wrongVersion).toEqual({ ok: false, reason: "digest-mismatch" });

    expect(fixture.amendCalls).toHaveLength(0);
    const still = await fixture.service.listProposals({});
    expect(still.find((p) => p.id === proposal.id)!.status).toBe("pending");
  });

  it("PKG-100-AC4 (revoked): a proposal whose grant died does not execute", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);
    await fixture.service.revokeGrant({
      grantId: grant.id,
      expectedVersion: 1,
    });
    const result = await fixture.service.confirmProposal({
      proposalId: proposal.id,
      digest: proposal.digest,
      expectedVersion: 1,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(result).toEqual({ ok: false, reason: "grant-invalid" });
    expect(fixture.amendCalls).toHaveLength(0);
  });

  it("PKG-100-AC4 (expired ttl): an expired proposal transitions to expired and does not execute", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);
    fixture.setNow(new Date(proposal.expiresAt.getTime() + 1));
    const result = await fixture.service.confirmProposal({
      proposalId: proposal.id,
      digest: proposal.digest,
      expectedVersion: 1,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(result).toEqual({
      ok: false,
      reason: "not-pending",
      currentStatus: "expired",
    });
    expect(fixture.amendCalls).toHaveLength(0);
    expect(fixture.emitted.map((e) => e.eventType)).toContain(
      "HumanProposalExpired",
    );
    const expired = fixture.emitted.find(
      (e) => e.eventType === "HumanProposalExpired",
    )!;
    expect(expired.payload.cause).toBe("ttl");
  });

  it("PKG-100-AC4 (stale): a version that moved expires the proposal and returns the winner", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);
    fixture.setAmendOutcome({
      ok: false,
      reason: "stale",
      currentVersion: 2,
      currentDigest: "d".repeat(64),
    });
    const result = await fixture.service.confirmProposal({
      proposalId: proposal.id,
      digest: proposal.digest,
      expectedVersion: 1,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(result).toEqual({
      ok: false,
      reason: "stale",
      currentVersion: 2,
      currentDigest: "d".repeat(64),
    });
    const stored = await fixture.service.listProposals({});
    expect(stored.find((p) => p.id === proposal.id)!.status).toBe("expired");
    const expired = fixture.emitted.find(
      (e) => e.eventType === "HumanProposalExpired",
    )!;
    expect(expired.payload.cause).toBe("stale-version");
  });

  it("PKG-100-AC3: an exact confirmation executes once and links both authorships", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);

    const result = await fixture.service.confirmProposal({
      proposalId: proposal.id,
      digest: proposal.digest,
      expectedVersion: 1,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // Exactly one execution, with the stored payload and the human session.
    expect(fixture.amendCalls).toHaveLength(1);
    expect(fixture.amendCalls[0]!.input).toEqual(AMEND_INPUT);
    expect(fixture.amendCalls[0]!.humanSessionId).toBe(HUMAN_SESSION_ID);

    expect(result.proposal.status).toBe("confirmed");
    expect(result.proposal.decidedBySessionId).toBe(HUMAN_SESSION_ID);

    // The receipt links the agent proposer and the human confirmer.
    expect(result.receipt.proposer).toEqual({
      principal: "agent",
      role: "planner",
      conversationId: CONVERSATION_ID,
      grantId: grant.id,
    });
    expect(result.receipt.confirmer).toEqual({
      principal: "human",
      sessionId: HUMAN_SESSION_ID,
    });
    expect(result.receipt.digest).toBe(proposal.digest);

    const confirmed = fixture.emitted.find(
      (e) => e.eventType === "HumanProposalConfirmed",
    )!;
    expect(confirmed.payload).toMatchObject({
      proposalId: proposal.id,
      proposerRole: "planner",
      conversationId: CONVERSATION_ID,
      grantId: grant.id,
      confirmedBySessionId: HUMAN_SESSION_ID,
    });

    // Replay: a second confirmation decides nothing and executes nothing more.
    const replay = await fixture.service.confirmProposal({
      proposalId: proposal.id,
      digest: proposal.digest,
      expectedVersion: 1,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(replay).toEqual({
      ok: false,
      reason: "not-pending",
      currentStatus: "confirmed",
    });
    expect(fixture.amendCalls).toHaveLength(1);
  });
});

describe("rejectProposal", () => {
  it("rejects a pending proposal with the human reason and an event", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);
    const result = await fixture.service.rejectProposal({
      proposalId: proposal.id,
      humanSessionId: HUMAN_SESSION_ID,
      reason: "not the right direction",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.proposal.status).toBe("rejected");
      expect(result.proposal.decisionReason).toBe("not the right direction");
      expect(result.proposal.decidedBySessionId).toBe(HUMAN_SESSION_ID);
    }
    expect(fixture.emitted.map((e) => e.eventType)).toContain(
      "HumanProposalRejected",
    );
    expect(fixture.amendCalls).toHaveLength(0);

    const again = await fixture.service.rejectProposal({
      proposalId: proposal.id,
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(again).toEqual({
      ok: false,
      reason: "not-pending",
      currentStatus: "rejected",
    });
  });

  it("not-found for an unknown proposal", async () => {
    const fixture = createFixture();
    const result = await fixture.service.rejectProposal({
      proposalId: "99999999-9999-4999-8999-999999999999",
      humanSessionId: HUMAN_SESSION_ID,
    });
    expect(result).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("getProposalDetail", () => {
  it("returns the descriptor, the live target state and the proposed document", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);
    const detail = await fixture.service.getProposalDetail(proposal.id);
    expect(detail.ok).toBe(true);
    if (!detail.ok) return;
    expect(detail.operation.id).toBe("projects.intent.amend");
    expect(detail.operation.authorityClass).toBe("human-required");
    expect(detail.currentVersion).toBe(1);
    expect(detail.currentDocument).toEqual({ goal: "current" });
    expect(detail.proposedDocument).toEqual({ goal: "ship S1" });
  });

  it("lazily expires a pending proposal past its ttl", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const proposal = await proposeAmend(fixture.service, grant.id);
    fixture.setNow(new Date(proposal.expiresAt.getTime() + 1));
    const detail = await fixture.service.getProposalDetail(proposal.id);
    expect(detail.ok && detail.proposal.status === "expired").toBe(true);
    expect(fixture.emitted.map((e) => e.eventType)).toContain(
      "HumanProposalExpired",
    );
  });

  it("not-found for an unknown proposal", async () => {
    const fixture = createFixture();
    const detail = await fixture.service.getProposalDetail(
      "99999999-9999-4999-8999-999999999999",
    );
    expect(detail).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("listProposals", () => {
  it("filters by status and project", async () => {
    const fixture = createFixture();
    const grant = await createPlannerGrant(fixture.service);
    const first = await proposeAmend(fixture.service, grant.id);
    await proposeAmend(fixture.service, grant.id);
    await fixture.service.rejectProposal({
      proposalId: first.id,
      humanSessionId: HUMAN_SESSION_ID,
    });
    const pending = await fixture.service.listProposals({ status: "pending" });
    expect(pending).toHaveLength(1);
    const rejected = await fixture.service.listProposals({
      status: "rejected",
    });
    expect(rejected.map((p) => p.id)).toEqual([first.id]);
    const byProject = await fixture.service.listProposals({
      projectId: PROJECT_ID,
    });
    expect(byProject).toHaveLength(2);
    const otherProject = await fixture.service.listProposals({
      projectId: "88888888-8888-4888-8888-888888888888",
    });
    expect(otherProject).toHaveLength(0);
  });
});
