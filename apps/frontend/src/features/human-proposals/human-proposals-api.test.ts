import { afterEach, describe, expect, it, vi } from "vitest";

import {
  confirmProposal,
  fetchProposalDetail,
  fetchProposals,
  rejectProposal,
} from "./human-proposals-api.js";

// API client tests for the human-proposals feature (PKG-100): typed results
// for every expected failure (401/404/409 variants/422/network), never
// thrown, never invented success. The 409 variants are distinguished by the
// problem URN, not by prose.

const PROPOSAL = {
  id: "55555555-5555-4555-8555-555555555555",
  operationId: "projects.intent.amend",
  projectId: "33333333-3333-4333-8333-333333333333",
  conversationId: "44444444-4444-4444-8444-444444444444",
  grantId: "11111111-1111-4111-8111-111111111111",
  grantVersion: 1,
  proposerRole: "planner",
  payload: {
    projectId: "33333333-3333-4333-8333-333333333333",
    expectedVersion: 1,
    payload: { goal: "ship S1" },
    reason: "agent proposal",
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

const DETAIL = {
  proposal: PROPOSAL,
  operation: {
    id: "projects.intent.amend",
    summary: "Activates a new intent version for the project.",
    authorityClass: "human-required",
    scopes: ["project:intent"],
    executionMode: "sync",
    idempotency: "cas",
    eventType: "IntentAmended",
    receiptType: "human-proposal-receipt-v1",
    problems: [],
  },
  currentVersion: 1,
  currentDocument: { goal: "v1 goal" },
  proposedDocument: { goal: "ship S1" },
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type":
        status >= 400 ? "application/problem+json" : "application/json",
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchProposals", () => {
  it("parses the inbox and passes the status filter", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(200, { proposals: [PROPOSAL] }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchProposals("pending");
    expect(result.ok).toBe(true);
    const [url] = fetchMock.mock.calls[0]!;
    expect(url).toBe("/api/human-proposals?status=pending");
    if (result.ok) {
      expect(result.proposals[0]!.digest).toBe("c".repeat(64));
    }
  });

  it("maps 401 to unauthenticated and network failure to unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          type: "urn:sv-playbook:problem:unauthenticated",
          title: "Authentication required",
          status: 401,
        }),
      ),
    );
    expect(await fetchProposals()).toEqual({
      ok: false,
      reason: "unauthenticated",
    });
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("down")));
    expect(await fetchProposals()).toEqual({
      ok: false,
      reason: "unavailable",
    });
  });
});

describe("fetchProposalDetail", () => {
  it("parses the detail with descriptor, live state and proposed document", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(jsonResponse(200, DETAIL)),
    );
    const result = await fetchProposalDetail(PROPOSAL.id);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.detail.currentVersion).toBe(1);
      expect(result.detail.proposedDocument).toEqual({ goal: "ship S1" });
      expect(result.detail.operation.summary).toContain("intent version");
    }
  });

  it("maps 404 to not-found", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(404, {
          type: "urn:sv-playbook:problem:human-proposal-not-found",
          title: "Human proposal not found",
          status: 404,
        }),
      ),
    );
    expect(await fetchProposalDetail(PROPOSAL.id)).toEqual({
      ok: false,
      reason: "not-found",
    });
  });
});

describe("confirmProposal", () => {
  const CONFIRMED = {
    proposal: {
      ...PROPOSAL,
      status: "confirmed",
      decidedAt: "2026-07-25T12:30:00.000Z",
      decidedBySessionId: "22222222-2222-4222-8222-222222222222",
    },
    receipt: {
      receiptType: "human-proposal-receipt-v1",
      proposalId: PROPOSAL.id,
      operationId: PROPOSAL.operationId,
      digest: PROPOSAL.digest,
      proposer: {
        principal: "agent",
        role: "planner",
        conversationId: PROPOSAL.conversationId,
        grantId: PROPOSAL.grantId,
      },
      confirmer: {
        principal: "human",
        sessionId: "22222222-2222-4222-8222-222222222222",
      },
      confirmedAt: "2026-07-25T12:30:00.000Z",
    },
  };

  it("posts the exact digest + version and parses the receipt", async () => {
    const fetchMock = vi.fn().mockResolvedValue(jsonResponse(200, CONFIRMED));
    vi.stubGlobal("fetch", fetchMock);
    const result = await confirmProposal(PROPOSAL.id, {
      digest: PROPOSAL.digest,
      expectedVersion: 1,
    });
    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/human-proposals/${PROPOSAL.id}/confirm`);
    expect(JSON.parse(String(init.body))).toEqual({
      digest: PROPOSAL.digest,
      expectedVersion: 1,
    });
    if (result.ok) {
      expect(result.receipt.proposer.principal).toBe("agent");
      expect(result.receipt.confirmer.principal).toBe("human");
    }
  });

  it("maps the 409 variants by problem URN", async () => {
    const cases: Array<[string, unknown, string]> = [
      [
        "not-pending",
        {
          type: "urn:sv-playbook:problem:human-proposal-not-pending",
          title: "Human proposal is not pending",
          status: 409,
          currentStatus: "confirmed",
          recoveryHint: "Reload the inbox.",
        },
        "not-pending",
      ],
      [
        "digest-mismatch",
        {
          type: "urn:sv-playbook:problem:human-proposal-digest-mismatch",
          title: "Digest mismatch",
          status: 409,
          recoveryHint: "Refetch.",
        },
        "digest-mismatch",
      ],
      [
        "grant-invalid",
        {
          type: "urn:sv-playbook:problem:delegation-grant-invalid",
          title: "Delegation grant is no longer valid",
          status: 409,
          recoveryHint: "New grant.",
        },
        "grant-invalid",
      ],
      [
        "stale",
        {
          type: "urn:sv-playbook:problem:human-proposal-stale-version",
          title: "Proposal is stale",
          status: 409,
          currentVersion: 2,
          recoveryHint: "Re-propose.",
        },
        "stale",
      ],
    ];
    for (const [, problem, expected] of cases) {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(jsonResponse(409, problem)),
      );
      const result = await confirmProposal(PROPOSAL.id, {
        digest: PROPOSAL.digest,
        expectedVersion: 1,
      });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.reason).toBe(expected);
      }
    }
  });
});

describe("rejectProposal", () => {
  it("posts the optional reason and parses the rejected proposal", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        proposal: {
          ...PROPOSAL,
          status: "rejected",
          decidedAt: "2026-07-25T12:30:00.000Z",
          decidedBySessionId: "22222222-2222-4222-8222-222222222222",
          decisionReason: "wrong direction",
        },
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await rejectProposal(PROPOSAL.id, {
      reason: "wrong direction",
    });
    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe(`/api/human-proposals/${PROPOSAL.id}/reject`);
    expect(JSON.parse(String(init.body))).toEqual({
      reason: "wrong direction",
    });
    if (result.ok) {
      expect(result.proposal.status).toBe("rejected");
    }
  });

  it("maps a 409 not-pending", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(409, {
          type: "urn:sv-playbook:problem:human-proposal-not-pending",
          title: "Human proposal is not pending",
          status: 409,
          currentStatus: "rejected",
          recoveryHint: "Reload the inbox.",
        }),
      ),
    );
    const result = await rejectProposal(PROPOSAL.id, {});
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("not-pending");
    }
  });
});
