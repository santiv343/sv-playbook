import type { HumanProposalDetailResponse } from "@sv-playbook/contracts/authority";
import { describe, expect, it } from "vitest";

import {
  deriveInboxView,
  deriveProposalDetailView,
  diffJsonDocuments,
} from "./human-proposals-view-model.js";

// View-model tests for the human-proposals feature (PKG-100, AC6): the diff
// is computed generically over JSON documents (no per-operation policy in
// the UI), staleness derives from current vs expected version, and every
// fetch state has an honest rendering.

describe("diffJsonDocuments", () => {
  it("reports changed, added and removed leaves with their paths", () => {
    const diff = diffJsonDocuments(
      { goal: "old", context: "keep", gone: "x" },
      { goal: "new", context: "keep", extra: ["a"] },
    );
    expect(diff).toEqual([
      { path: "goal", kind: "changed", before: "old", after: "new" },
      { path: "gone", kind: "removed", before: "x" },
      { path: "extra", kind: "added", after: ["a"] },
    ]);
  });

  it("diffs nested objects and reports no entries for equal documents", () => {
    const diff = diffJsonDocuments(
      { a: { b: 1, c: 2 } },
      { a: { b: 1, c: 3 } },
    );
    expect(diff).toEqual([
      { path: "a.c", kind: "changed", before: 2, after: 3 },
    ]);
    expect(diffJsonDocuments({ a: 1 }, { a: 1 })).toEqual([]);
  });

  it("treats a type change at the root as a single change", () => {
    expect(diffJsonDocuments(null, { goal: "x" })).toEqual([
      { path: "", kind: "changed", before: null, after: { goal: "x" } },
    ]);
  });
});

describe("deriveInboxView", () => {
  const PROPOSAL = {
    id: "55555555-5555-4555-8555-555555555555",
    operationId: "projects.intent.amend",
    projectId: "33333333-3333-4333-8333-333333333333",
    conversationId: "44444444-4444-4444-8444-444444444444",
    grantId: "11111111-1111-4111-8111-111111111111",
    grantVersion: 1,
    proposerRole: "planner" as const,
    payload: { goal: "x" },
    digest: "c".repeat(64),
    expectedVersion: 1,
    status: "pending" as const,
    createdAt: "2026-07-25T12:00:00.000Z",
    expiresAt: "2026-07-26T12:00:00.000Z",
    decidedAt: null,
    decidedBySessionId: null,
    decisionReason: null,
  };

  it("maps fetch states to loading/unavailable/ready", () => {
    expect(deriveInboxView({ status: "pending", data: undefined }).kind).toBe(
      "loading",
    );
    expect(
      deriveInboxView({
        status: "success",
        data: { ok: false, reason: "unavailable" },
      }).kind,
    ).toBe("unavailable");
    const ready = deriveInboxView({
      status: "success",
      data: { ok: true, proposals: [PROPOSAL] },
    });
    expect(ready.kind).toBe("ready");
    if (ready.kind === "ready") {
      expect(ready.rows[0]).toMatchObject({
        id: PROPOSAL.id,
        operationId: "projects.intent.amend",
        status: "pending",
        expectedVersion: 1,
      });
    }
  });
});

describe("deriveProposalDetailView (AC6)", () => {
  const DETAIL: HumanProposalDetailResponse = {
    proposal: {
      id: "55555555-5555-4555-8555-555555555555",
      operationId: "projects.intent.amend",
      projectId: "33333333-3333-4333-8333-333333333333",
      conversationId: "44444444-4444-4444-8444-444444444444",
      grantId: "11111111-1111-4111-8111-111111111111",
      grantVersion: 1,
      proposerRole: "planner",
      payload: { expectedVersion: 1, payload: { goal: "new" }, reason: "r" },
      digest: "c".repeat(64),
      expectedVersion: 1,
      status: "pending",
      createdAt: "2026-07-25T12:00:00.000Z",
      expiresAt: "2026-07-26T12:00:00.000Z",
      decidedAt: null,
      decidedBySessionId: null,
      decisionReason: null,
    },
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
    currentDocument: { goal: "old" },
    proposedDocument: { goal: "new" },
  };

  it("computes the diff, the versions and the consequences text", () => {
    const view = deriveProposalDetailView(DETAIL);
    expect(view.operationId).toBe("projects.intent.amend");
    expect(view.consequences).toContain("intent version");
    expect(view.expectedVersion).toBe(1);
    expect(view.currentVersion).toBe(1);
    expect(view.isStale).toBe(false);
    expect(view.diff).toEqual([
      { path: "goal", kind: "changed", before: "old", after: "new" },
    ]);
    expect(view.digest).toBe("c".repeat(64));
    expect(view.canDecide).toBe(true);
  });

  it("a moved current version makes the confirmation stale before it is sent", () => {
    const view = deriveProposalDetailView({ ...DETAIL, currentVersion: 2 });
    expect(view.isStale).toBe(true);
    expect(view.canDecide).toBe(false);
  });

  it("a decided proposal cannot be decided again", () => {
    const view = deriveProposalDetailView({
      ...DETAIL,
      proposal: { ...DETAIL.proposal, status: "confirmed" },
    });
    expect(view.canDecide).toBe(false);
    expect(view.status).toBe("confirmed");
  });
});
