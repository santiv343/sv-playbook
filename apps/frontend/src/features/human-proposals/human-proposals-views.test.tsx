import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import {
  deriveInboxView,
  deriveProposalDetailView,
  type InboxRow,
} from "./human-proposals-view-model.js";
import { ProposalDetailView } from "./ProposalDetailView.js";
import { ProposalsInboxView } from "./ProposalsInboxView.js";

// Component tests for the human-proposals feature (PKG-100, AC6),
// server-rendered like the other features: the inbox lists proposals with
// status, and the detail shows operation, consequences, payload, diff,
// versions and digest — with an explicit stale state and a receipt that
// names both authorships after confirmation.

const noop = () => {};

const ROW: InboxRow = {
  id: "55555555-5555-4555-8555-555555555555",
  operationId: "projects.intent.amend",
  status: "pending",
  expectedVersion: 1,
  digest: "c".repeat(64),
  createdAt: "2026-07-25T12:00:00.000Z",
};

const DETAIL = {
  proposal: {
    id: ROW.id,
    operationId: "projects.intent.amend",
    projectId: "33333333-3333-4333-8333-333333333333",
    conversationId: "44444444-4444-4444-8444-444444444444",
    grantId: "11111111-1111-4111-8111-111111111111",
    grantVersion: 1,
    proposerRole: "planner" as const,
    payload: {
      projectId: "33333333-3333-4333-8333-333333333333",
      expectedVersion: 1,
      payload: { goal: "ship S1" },
      reason: "agent proposal",
    },
    digest: "c".repeat(64),
    expectedVersion: 1,
    status: "pending" as const,
    createdAt: "2026-07-25T12:00:00.000Z",
    expiresAt: "2026-07-26T12:00:00.000Z",
    decidedAt: null,
    decidedBySessionId: null,
    decisionReason: null,
  },
  operation: {
    id: "projects.intent.amend" as const,
    summary: "Activates a new intent version for the project.",
    authorityClass: "human-required" as const,
    scopes: ["project:intent"],
    executionMode: "sync" as const,
    idempotency: "cas" as const,
    eventType: "IntentAmended",
    receiptType: "human-proposal-receipt-v1",
    problems: [],
  },
  currentVersion: 1,
  currentDocument: { goal: "v1 goal" },
  proposedDocument: { goal: "ship S1" },
};

describe("ProposalsInboxView", () => {
  it("renders loading and unavailable states honestly", () => {
    const loading = renderToStaticMarkup(
      <ProposalsInboxView view={{ kind: "loading" }} onSelect={noop} />,
    );
    expect(loading).toContain('data-proposals-state="loading"');
    const unavailable = renderToStaticMarkup(
      <ProposalsInboxView view={{ kind: "unavailable" }} onSelect={noop} />,
    );
    expect(unavailable).toContain('data-proposals-state="unavailable"');
  });

  it("lists proposals with operation, status and expected version", () => {
    const html = renderToStaticMarkup(
      <ProposalsInboxView
        view={deriveInboxView({
          status: "success",
          data: { ok: true, proposals: [DETAIL.proposal] },
        })}
        onSelect={noop}
      />,
    );
    expect(html).toContain('data-proposals-state="ready"');
    expect(html).toContain(`data-proposal-id="${ROW.id}"`);
    expect(html).toContain("projects.intent.amend");
    expect(html).toContain('data-proposal-status="pending"');
    expect(html).toContain('data-proposal-expected-version="1"');
  });
});

describe("ProposalDetailView (PKG-100-AC6)", () => {
  it("shows payload, diff, consequences, versions and digest", () => {
    const view = deriveProposalDetailView(DETAIL);
    const html = renderToStaticMarkup(
      <ProposalDetailView
        view={view}
        pending={false}
        outcome={null}
        onConfirm={noop}
        onReject={noop}
      />,
    );
    // Operation + consequences (the registry summary).
    expect(html).toContain('data-proposal-operation="projects.intent.amend"');
    expect(html).toContain("Activates a new intent version for the project.");
    // Versions.
    expect(html).toContain('data-expected-version="1"');
    expect(html).toContain('data-current-version="1"');
    // Digest (the exact thing the human confirms).
    expect(html).toContain("c".repeat(64));
    // Payload.
    expect(html).toContain("data-proposal-payload");
    expect(html).toContain("agent proposal");
    // The diff between the live document and the proposed one.
    expect(html).toContain("data-proposal-diff");
    expect(html).toContain('data-diff-kind="changed"');
    expect(html).toContain("v1 goal");
    expect(html).toContain("ship S1");
    // Decision actions.
    expect(html).toContain('data-proposal-action="confirm"');
    expect(html).toContain('data-proposal-action="reject"');
    expect(html).not.toContain("data-proposal-stale");
  });

  it("a moved live version shows the stale state and blocks confirmation", () => {
    const view = deriveProposalDetailView({ ...DETAIL, currentVersion: 2 });
    const html = renderToStaticMarkup(
      <ProposalDetailView
        view={view}
        pending={false}
        outcome={null}
        onConfirm={noop}
        onReject={noop}
      />,
    );
    expect(html).toContain('data-proposal-stale="true"');
    expect(html).toContain('data-expected-version="1"');
    expect(html).toContain('data-current-version="2"');
    expect(html).not.toContain('data-proposal-action="confirm"');
  });

  it("a confirmed outcome shows the receipt with both authorships", () => {
    const view = deriveProposalDetailView({
      ...DETAIL,
      proposal: { ...DETAIL.proposal, status: "confirmed" },
    });
    const html = renderToStaticMarkup(
      <ProposalDetailView
        view={view}
        pending={false}
        outcome={{
          kind: "confirmed",
          receipt: {
            receiptType: "human-proposal-receipt-v1",
            proposalId: ROW.id,
            operationId: "projects.intent.amend",
            digest: "c".repeat(64),
            proposer: {
              principal: "agent",
              role: "planner",
              conversationId: "44444444-4444-4444-8444-444444444444",
              grantId: "11111111-1111-4111-8111-111111111111",
            },
            confirmer: {
              principal: "human",
              sessionId: "22222222-2222-4222-8222-222222222222",
            },
            confirmedAt: "2026-07-25T12:30:00.000Z",
          },
        }}
        onConfirm={noop}
        onReject={noop}
      />,
    );
    expect(html).toContain("data-proposal-receipt");
    expect(html).toContain('data-receipt-proposer="agent"');
    expect(html).toContain('data-receipt-confirmer="human"');
    expect(html).toContain("planner");
    expect(html).toContain("22222222-2222-4222-8222-222222222222");
  });

  it("a typed failure outcome shows the recovery hint", () => {
    const view = deriveProposalDetailView(DETAIL);
    const html = renderToStaticMarkup(
      <ProposalDetailView
        view={view}
        pending={false}
        outcome={{
          kind: "failed",
          reason: "stale",
          message: "Re-propose against the current version.",
        }}
        onConfirm={noop}
        onReject={noop}
      />,
    );
    expect(html).toContain('data-proposal-outcome="stale"');
    expect(html).toContain("Re-propose against the current version.");
  });
});
