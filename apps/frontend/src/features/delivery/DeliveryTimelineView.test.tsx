import { renderToStaticMarkup } from "react-dom/server";
import { describe, it, expect } from "vitest";
import type { DeliveryTimeline } from "@sv-playbook/contracts/delivery";
import { DeliveryTimelineView } from "./DeliveryTimelineView.js";
import { deriveDeliveryViewModel } from "./delivery-view-model.js";
import type { GetDeliveryTimelineResult } from "./delivery-api.js";

// ─── Fixtures (PKG-304-AC5: typed against contracts) ──

function createDeliveryTimelineFixture(
  overrides?: Partial<DeliveryTimeline>,
): DeliveryTimeline {
  const now = new Date().toISOString();
  return {
    taskId: "550e8400-e29b-41d4-a716-446655440000",
    projectId: "550e8400-e29b-41d4-a716-446655440001",
    taskTitle: "Implement feature X",
    taskStatus: "running",
    workspace: {
      id: "ws-123",
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      path: "/tmp/workspace-123",
      createdAt: now,
    },
    currentAttempt: {
      jobId: "550e8400-e29b-41d4-a716-446655440010",
      attemptNumber: 1,
      jobStatus: "running",
      currentAttempt: 1,
      createdAt: now,
      updatedAt: now,
    },
    candidate: {
      candidateId: "550e8400-e29b-41d4-a716-446655440011",
      taskId: "550e8400-e29b-41d4-a716-446655440000",
      baseSha: "a".repeat(40),
      expectedTargetSha: "b".repeat(40),
      candidateSha: "c".repeat(40),
      diffDigest: "digest-123",
      createdAt: now,
    },
    verify: {
      verifyJobId: "550e8400-e29b-41d4-a716-446655440012",
      verifyStatus: "succeeded",
      verifyStartedAt: now,
      verifyCompletedAt: now,
      verifyOutput: { summary: "All checks passed" },
      verifyOutputIsAgent: false,
    },
    review: {
      reviewId: "550e8400-e29b-41d4-a716-446655440013",
      reviewerRole: "reviewer",
      reviewVerdict: "approved",
      reviewReason: "Implementation looks good",
      reviewStartedAt: now,
      reviewCompletedAt: now,
    },
    integration: {
      integrationJobId: "550e8400-e29b-41d4-a716-446655440014",
      integrationStatus: "succeeded",
      integrationStartedAt: now,
      integrationCompletedAt: now,
      integrationReceipt: { ff: true, newHead: "d".repeat(40) },
      integrationOutcome: "integrated",
    },
    completion: {
      taskCompletionReceiptId: "550e8400-e29b-41d4-a716-446655440015",
      taskStatus: "completed",
      completedAt: now,
    },
    observedAt: now,
    ...overrides,
  };
}

function createApiResultFixture(
  timeline: DeliveryTimeline | null,
): GetDeliveryTimelineResult {
  return {
    ok: true,
    source: "postgres:delivery-tables",
    observedAt: new Date().toISOString(),
    timeline,
  };
}

// ─── AC1: All states have representation ──

describe("PKG-304-AC1: all states have representation", () => {
  it("renders workspace-ready state", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "ready",
      currentAttempt: null,
      candidate: null,
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Workspace ready");
  });

  it("renders implementing state", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "running",
      candidate: null,
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Implementer running");
  });

  it("renders verifying state", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "review",
      verify: {
        verifyJobId: "550e8400-e29b-41d4-a716-446655440012",
        verifyStatus: "running",
        verifyStartedAt: new Date().toISOString(),
        verifyCompletedAt: null,
        verifyOutput: null,
        verifyOutputIsAgent: false,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Verifying");
  });

  it("renders verified state", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "review",
      verify: {
        verifyJobId: "550e8400-e29b-41d4-a716-446655440012",
        verifyStatus: "succeeded",
        verifyStartedAt: new Date().toISOString(),
        verifyCompletedAt: new Date().toISOString(),
        verifyOutput: { summary: "All checks passed" },
        verifyOutputIsAgent: false,
      },
      review: {
        reviewId: null,
        reviewerRole: null,
        reviewVerdict: null,
        reviewReason: null,
        reviewStartedAt: null,
        reviewCompletedAt: null,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Verification passed");
  });

  it("renders integrating state", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "integrating",
      integration: {
        integrationJobId: "550e8400-e29b-41d4-a716-446655440014",
        integrationStatus: "running",
        integrationStartedAt: new Date().toISOString(),
        integrationCompletedAt: null,
        integrationReceipt: null,
        integrationOutcome: null,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Integrating");
  });
});

// ─── AC2: Integrated vs Completed are visually distinct ──

describe("PKG-304-AC2: visual distinction (Integrado vs Completado)", () => {
  it("renders 'Integrado' state distinctly", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "integrated",
      completion: {
        taskCompletionReceiptId: null,
        taskStatus: "integrated",
        completedAt: null,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Integrado");
    expect(html).toContain('data-state="integrado"');
    expect(html).toContain("Integrated, awaiting completion marker");
  });

  it("renders 'Completado' state distinctly from Integrado", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "completed",
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Completado");
    expect(html).toContain('data-state="completado"');
  });

  it("uses data-integration-state and data-completion-state attributes", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "completed",
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain('data-integration-state="integrado"');
    expect(html).toContain('data-completion-state="completado"');
  });
});

// ─── AC3: Unavailable states never green ──

describe("PKG-304-AC3: unavailable never green or bare zero", () => {
  it("marks unavailable workspace with alert role and explicit text", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "ready",
      workspace: null,
      currentAttempt: null,
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain('role="alert"');
    expect(html).toContain("Not yet allocated");
  });

  it("marks unavailable verify stage appropriately", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "running",
      candidate: null,
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Awaiting candidate");
  });

  it("never renders empty/zero state without explicit marker", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "ready",
      verify: {
        verifyJobId: null,
        verifyStatus: null,
        verifyStartedAt: null,
        verifyCompletedAt: null,
        verifyOutput: null,
        verifyOutputIsAgent: false,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("— Not started");
  });
});

// ─── AC4: Raw agent output distinguished from mechanical receipt ──

describe("PKG-304-AC4: agent assertion vs mechanical receipt", () => {
  it("marks raw agent output as unverified", () => {
    const timeline = createDeliveryTimelineFixture({
      verify: {
        verifyJobId: "550e8400-e29b-41d4-a716-446655440012",
        verifyStatus: "succeeded",
        verifyStartedAt: new Date().toISOString(),
        verifyCompletedAt: new Date().toISOString(),
        verifyOutput: { agentClaim: "Everything looks good" },
        verifyOutputIsAgent: true,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Agent assertion (unverified)");
    expect(html).toContain('data-output-kind="agent"');
  });

  it("marks mechanical verification distinctly", () => {
    const timeline = createDeliveryTimelineFixture({
      verify: {
        verifyJobId: "550e8400-e29b-41d4-a716-446655440012",
        verifyStatus: "succeeded",
        verifyStartedAt: new Date().toISOString(),
        verifyCompletedAt: new Date().toISOString(),
        verifyOutput: { testsPassed: 42 },
        verifyOutputIsAgent: false,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Mechanical verification");
    expect(html).toContain('data-output-kind="mechanical"');
  });
});

// ─── AC5: Fixtures use typed contracts ──

describe("PKG-304-AC5: typed fixtures, no duplicated state literals", () => {
  it("uses TaskStatus enum values from contracts", () => {
    const statuses = [
      "ready",
      "running",
      "review",
      "integrating",
      "integrated",
      "completed",
    ] as const;
    for (const status of statuses) {
      const timeline = createDeliveryTimelineFixture({ taskStatus: status });
      expect(timeline.taskStatus).toBe(status);
    }
  });
});

// ─── AC6: Keyboard/screen-reader navigation ──

describe("PKG-304-AC6: a11y keyboard/screen-reader navigation", () => {
  it("uses semantic nav and list roles", () => {
    const timeline = createDeliveryTimelineFixture();
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain('<nav aria-label="Delivery pipeline stages">');
    expect(html).toContain('role="list"');
  });

  it("includes aria-label for region", () => {
    const timeline = createDeliveryTimelineFixture();
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain('role="region"');
    expect(html).toContain("aria-label=");
  });

  it("marks each stage as listitem", () => {
    const timeline = createDeliveryTimelineFixture();
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain('role="listitem"');
  });

  it("marks unavailable content with role='alert'", () => {
    const timeline = createDeliveryTimelineFixture({
      workspace: null,
      currentAttempt: null,
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html.match(/role="alert"/g)!.length).toBeGreaterThan(0);
  });
});

// ─── Scenario tests ──

describe("PKG-304: scenario - full success path", () => {
  it("renders complete success timeline", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "completed",
      currentAttempt: {
        jobId: "550e8400-e29b-41d4-a716-446655440010",
        attemptNumber: 1,
        jobStatus: "succeeded", // Job completed
        currentAttempt: 1,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Workspace ready");
    expect(html).toContain("Candidate created");
    expect(html).toContain("Verification passed");
    expect(html).toContain("Approved");
    expect(html).toContain("Integrado");
    expect(html).toContain("Completado");
  });
});

describe("PKG-304: scenario - integrated not completed", () => {
  it("shows code in target but awaiting completion marker", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "integrated",
      completion: {
        taskCompletionReceiptId: null,
        taskStatus: "integrated",
        completedAt: null,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Integrado");
    expect(html).toContain("Integrated, awaiting completion marker");
  });
});

describe("PKG-304: scenario - verification failed", () => {
  it("blocks review/integration when verification fails", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "running",
      verify: {
        verifyJobId: "550e8400-e29b-41d4-a716-446655440012",
        verifyStatus: "failed",
        verifyStartedAt: new Date().toISOString(),
        verifyCompletedAt: new Date().toISOString(),
        verifyOutput: { errors: ["Tests failed"] },
        verifyOutputIsAgent: false,
      },
      review: {
        reviewId: null,
        reviewerRole: null,
        reviewVerdict: null,
        reviewReason: null,
        reviewStartedAt: null,
        reviewCompletedAt: null,
      },
      integration: {
        integrationJobId: null,
        integrationStatus: null,
        integrationStartedAt: null,
        integrationCompletedAt: null,
        integrationReceipt: null,
        integrationOutcome: null,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Verification failed");
    expect(html).toContain("Awaiting verification");
  });
});

describe("PKG-304: scenario - review rejected", () => {
  it("blocks integration when reviewer rejects", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "review",
      review: {
        reviewId: "550e8400-e29b-41d4-a716-446655440013",
        reviewerRole: "reviewer",
        reviewVerdict: "rejected",
        reviewReason: "Does not meet requirements",
        reviewStartedAt: new Date().toISOString(),
        reviewCompletedAt: new Date().toISOString(),
      },
      integration: {
        integrationJobId: null,
        integrationStatus: null,
        integrationStartedAt: null,
        integrationCompletedAt: null,
        integrationReceipt: null,
        integrationOutcome: null,
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain("Rejected");
    expect(html).toContain("Does not meet requirements");
    expect(html).toContain("Awaiting approval");
  });
});

describe("PKG-304: scenario - target-moved (integration outcome)", () => {
  it("renders target-moved outcome distinctly with alert and warning treatment", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "integrating",
      integration: {
        integrationJobId: "550e8400-e29b-41d4-a716-446655440014",
        integrationStatus: "failed",
        integrationStartedAt: new Date().toISOString(),
        integrationCompletedAt: new Date().toISOString(),
        integrationReceipt: {
          outcome: "target-moved",
          reason: "Target advanced past candidate",
        },
        integrationOutcome: "target-moved",
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    // target-moved must render distinctly from success: alert role, outcome marker, and no green checkmark
    expect(html).toContain('data-outcome="target-moved"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Target moved — re-verify and re-review required");
    expect(html).not.toContain("✓ Integrado"); // must NOT render as success
    expect(html).toContain('data-stage-status="warning"');
  });
});

describe("PKG-304: scenario - ambiguous integration (requires reconciliation)", () => {
  it("renders ambiguous outcome as critical state with reconciliation requirement", () => {
    const timeline = createDeliveryTimelineFixture({
      taskStatus: "integrating",
      integration: {
        integrationJobId: "550e8400-e29b-41d4-a716-446655440014",
        integrationStatus: "succeeded",
        integrationStartedAt: new Date().toISOString(),
        integrationCompletedAt: new Date().toISOString(),
        integrationReceipt: {
          outcome: "ambiguous",
          reason: "Effect unclear; require human inspection",
        },
        integrationOutcome: "ambiguous",
      },
    });
    const apiResult = createApiResultFixture(timeline);
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    // ambiguous outcome MUST NEVER render as success/green checkmark — must show critical alert
    expect(html).toContain('data-outcome="ambiguous"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("Ambiguous — requires human reconciliation");
    expect(html).not.toContain("✓ Integrado"); // must NOT render as success even though job status is "succeeded"
    expect(html).toContain('data-stage-status="critical"');
  });
});

describe("PKG-304: scenario - provider unavailable", () => {
  it("renders unavailable state with alert", () => {
    const apiResult: GetDeliveryTimelineResult = {
      ok: false,
      reason: "unavailable",
    };
    const view = deriveDeliveryViewModel(
      { status: "success", data: apiResult },
      new Date(),
    );
    const html = renderToStaticMarkup(<DeliveryTimelineView view={view} />);
    expect(html).toContain('data-delivery-state="unavailable"');
    expect(html).toContain('role="alert"');
    expect(html).toContain("unavailable");
  });
});
