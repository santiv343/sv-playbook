import { describe, expect, it } from "vitest";

import {
  AGENT_ROLES,
  AUTHORITY_EVENT_TYPES,
  AUTHORITY_PROBLEM_TYPES,
  DIGEST_MISMATCH_RECOVERY_HINT,
  GRANT_INVALID_RECOVERY_HINT,
  HUMAN_PROPOSAL_RECEIPT_TYPE,
  HUMAN_PROPOSAL_STATUSES,
  PROPOSAL_NOT_PENDING_RECOVERY_HINT,
  STALE_VERSION_RECOVERY_HINT,
  agentRoleSchema,
  confirmHumanProposalRequestSchema,
  confirmHumanProposalResponseSchema,
  delegationGrantSchema,
  humanProposalConfirmedEventPayloadSchema,
  humanProposalDetailResponseSchema,
  humanProposalReceiptSchema,
  humanProposalSchema,
  humanProposalStatusSchema,
  listHumanProposalsResponseSchema,
  rejectHumanProposalRequestSchema,
} from "./index.js";

// Authority contracts (PKG-100, contract §4/§7, REQ-008/REQ-009): the
// DelegationGrant, the HumanProposal lifecycle, the receipt that links the
// agent proposer and the human confirmer, the safe event payloads and the
// typed problems with non-destructive recovery exits.

const GRANT = {
  id: "11111111-1111-4111-8111-111111111111",
  humanSessionId: "22222222-2222-4222-8222-222222222222",
  projectId: "33333333-3333-4333-8333-333333333333",
  conversationId: "44444444-4444-4444-8444-444444444444",
  role: "human-interface",
  operationIds: ["projects.intent.amend"],
  version: 1,
  createdAt: "2026-07-25T12:00:00.000Z",
  expiresAt: "2026-07-26T12:00:00.000Z",
  revokedAt: null,
};

const PROPOSAL = {
  id: "55555555-5555-4555-8555-555555555555",
  operationId: "projects.intent.amend",
  projectId: GRANT.projectId,
  conversationId: GRANT.conversationId,
  grantId: GRANT.id,
  grantVersion: 1,
  proposerRole: "human-interface",
  payload: {
    expectedVersion: 1,
    payload: { goal: "ship S1" },
    reason: "planning asked",
  },
  digest: "c".repeat(64),
  expectedVersion: 1,
  status: "pending",
  createdAt: "2026-07-25T12:00:00.000Z",
  expiresAt: "2026-07-26T12:00:00.000Z",
  decidedAt: null,
  decidedBySessionId: null,
  decisionReason: null,
};

const RECEIPT = {
  receiptType: "human-proposal-receipt-v1",
  proposalId: PROPOSAL.id,
  operationId: PROPOSAL.operationId,
  digest: PROPOSAL.digest,
  proposer: {
    principal: "agent",
    role: "human-interface",
    conversationId: GRANT.conversationId,
    grantId: GRANT.id,
  },
  confirmer: {
    principal: "human",
    sessionId: GRANT.humanSessionId,
  },
  confirmedAt: "2026-07-25T12:30:00.000Z",
};

describe("agent roles (contract §13)", () => {
  it("declares exactly the five v1 roles", () => {
    expect(AGENT_ROLES).toEqual([
      "human-interface",
      "planner",
      "refuter",
      "implementer",
      "reviewer",
    ]);
  });

  it("rejects invented roles", () => {
    expect(agentRoleSchema.safeParse("admin").success).toBe(false);
    expect(agentRoleSchema.safeParse("human").success).toBe(false);
  });
});

describe("delegation grant", () => {
  it("round-trips a valid grant", () => {
    expect(delegationGrantSchema.parse(GRANT)).toEqual(GRANT);
  });

  it("requires at least one operation id", () => {
    expect(
      delegationGrantSchema.safeParse({ ...GRANT, operationIds: [] }).success,
    ).toBe(false);
  });

  it("rejects a malformed operation id inside the grant", () => {
    expect(
      delegationGrantSchema.safeParse({
        ...GRANT,
        operationIds: ["not an id"],
      }).success,
    ).toBe(false);
  });
});

describe("human proposal states (contract §7)", () => {
  it("declares exactly the four canonical states", () => {
    expect(HUMAN_PROPOSAL_STATUSES).toEqual([
      "pending",
      "confirmed",
      "rejected",
      "expired",
    ]);
  });

  it("rejects synonyms", () => {
    for (const status of ["approved", "decided", "stale", "cancelled"]) {
      expect(humanProposalStatusSchema.safeParse(status).success).toBe(false);
    }
  });
});

describe("human proposal", () => {
  it("round-trips a pending proposal", () => {
    expect(humanProposalSchema.parse(PROPOSAL)).toEqual(PROPOSAL);
  });

  it("a decided proposal carries decidedAt + deciding human session", () => {
    const decided = {
      ...PROPOSAL,
      status: "confirmed",
      decidedAt: "2026-07-25T12:30:00.000Z",
      decidedBySessionId: GRANT.humanSessionId,
    };
    expect(humanProposalSchema.parse(decided)).toEqual(decided);
  });

  it("rejects a non-hex digest", () => {
    expect(
      humanProposalSchema.safeParse({ ...PROPOSAL, digest: "zzz" }).success,
    ).toBe(false);
  });
});

describe("human proposal receipt (REQ-009)", () => {
  it("declares the receipt type once", () => {
    expect(HUMAN_PROPOSAL_RECEIPT_TYPE).toBe("human-proposal-receipt-v1");
  });

  it("links the agent proposer and the human confirmer as distinct principals", () => {
    const receipt = humanProposalReceiptSchema.parse(RECEIPT);
    expect(receipt.proposer.principal).toBe("agent");
    expect(receipt.confirmer.principal).toBe("human");
    expect(receipt.proposer.grantId).toBe(GRANT.id);
    expect(receipt.confirmer.sessionId).toBe(GRANT.humanSessionId);
  });

  it("never lets the proposer pose as human or the confirmer as agent", () => {
    expect(
      humanProposalReceiptSchema.safeParse({
        ...RECEIPT,
        proposer: { ...RECEIPT.proposer, principal: "human" },
      }).success,
    ).toBe(false);
    expect(
      humanProposalReceiptSchema.safeParse({
        ...RECEIPT,
        confirmer: { ...RECEIPT.confirmer, principal: "agent" },
      }).success,
    ).toBe(false);
  });
});

describe("authority events", () => {
  it("declares the grant/proposal lifecycle event types", () => {
    expect(AUTHORITY_EVENT_TYPES).toEqual({
      delegationGrantCreated: "DelegationGrantCreated",
      delegationGrantRevoked: "DelegationGrantRevoked",
      humanProposalCreated: "HumanProposalCreated",
      humanProposalConfirmed: "HumanProposalConfirmed",
      humanProposalRejected: "HumanProposalRejected",
      humanProposalExpired: "HumanProposalExpired",
    });
  });

  it("the confirmed event links both authorships without secret material", () => {
    const payload = humanProposalConfirmedEventPayloadSchema.parse({
      proposalId: PROPOSAL.id,
      operationId: PROPOSAL.operationId,
      projectId: PROPOSAL.projectId,
      digest: PROPOSAL.digest,
      proposerRole: "human-interface",
      conversationId: GRANT.conversationId,
      grantId: GRANT.id,
      confirmedBySessionId: GRANT.humanSessionId,
      confirmedAt: "2026-07-25T12:30:00.000Z",
    });
    expect(payload.proposerRole).toBe("human-interface");
    expect(payload.confirmedBySessionId).toBe(GRANT.humanSessionId);
  });
});

describe("human proposals HTTP contracts", () => {
  it("confirm requires the exact digest and expected version", () => {
    expect(
      confirmHumanProposalRequestSchema.safeParse({ digest: "c".repeat(64) })
        .success,
    ).toBe(false);
    const parsed = confirmHumanProposalRequestSchema.parse({
      digest: "c".repeat(64),
      expectedVersion: 1,
    });
    expect(parsed.digest).toBe("c".repeat(64));
  });

  it("confirm response carries the decided proposal and the receipt", () => {
    const response = confirmHumanProposalResponseSchema.parse({
      proposal: {
        ...PROPOSAL,
        status: "confirmed",
        decidedAt: RECEIPT.confirmedAt,
        decidedBySessionId: GRANT.humanSessionId,
      },
      receipt: RECEIPT,
    });
    expect(response.receipt.proposalId).toBe(PROPOSAL.id);
  });

  it("reject accepts an optional human reason", () => {
    expect(rejectHumanProposalRequestSchema.parse({})).toEqual({});
    expect(
      rejectHumanProposalRequestSchema.parse({ reason: "not now" }).reason,
    ).toBe("not now");
  });

  it("list and detail responses validate", () => {
    expect(
      listHumanProposalsResponseSchema.parse({ proposals: [PROPOSAL] })
        .proposals,
    ).toHaveLength(1);
    const detail = humanProposalDetailResponseSchema.parse({
      proposal: PROPOSAL,
      operation: {
        id: PROPOSAL.operationId,
        summary: "Activates a new intent version for the project.",
        authorityClass: "human-required",
        scopes: ["project:intent"],
        executionMode: "sync",
        idempotency: "cas",
        eventType: "IntentAmended",
        receiptType: HUMAN_PROPOSAL_RECEIPT_TYPE,
        problems: [],
      },
      currentVersion: 1,
      currentDocument: { goal: "old" },
      proposedDocument: { goal: "ship S1" },
    });
    expect(detail.proposedDocument).toEqual({ goal: "ship S1" });
  });
});

describe("authority problem types and recovery hints", () => {
  it("authors the catalog once", () => {
    expect(AUTHORITY_PROBLEM_TYPES).toEqual({
      proposalNotFound: "urn:sv-playbook:problem:human-proposal-not-found",
      proposalNotPending: "urn:sv-playbook:problem:human-proposal-not-pending",
      digestMismatch: "urn:sv-playbook:problem:human-proposal-digest-mismatch",
      staleVersion: "urn:sv-playbook:problem:human-proposal-stale-version",
      grantInvalid: "urn:sv-playbook:problem:delegation-grant-invalid",
      invalidRequest: "urn:sv-playbook:problem:authority-invalid-request",
    });
  });

  it("every typed failure carries a non-destructive recovery exit", () => {
    for (const hint of [
      PROPOSAL_NOT_PENDING_RECOVERY_HINT,
      DIGEST_MISMATCH_RECOVERY_HINT,
      STALE_VERSION_RECOVERY_HINT,
      GRANT_INVALID_RECOVERY_HINT,
    ]) {
      expect(typeof hint).toBe("string");
      expect(hint.length).toBeGreaterThan(0);
    }
  });
});
