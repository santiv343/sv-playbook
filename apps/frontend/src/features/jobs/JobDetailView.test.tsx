import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { JobDetailViewModel, SignalMeta } from "./jobs-view-model.js";
import { JobDetailView, type JobEventsPanelState } from "./JobDetailView.js";

// Component tests for the job detail (PKG-101): the step effect triple and
// the audit events render from authoritative state; unavailable/not-found
// are honest states, never rendered as data.

const SIGNAL: SignalMeta = {
  source: "postgres:job-tables",
  observedAt: "2026-07-25T00:00:59.000Z",
  ageSeconds: 1,
  freshness: "fresh",
};

const READY: JobDetailViewModel = {
  kind: "ready",
  job: {
    id: "11111111-1111-4111-8111-111111111111",
    kind: "system.noop-v1",
    status: "succeeded",
    version: 2,
    detail: null,
    input: { note: "demo" },
    result: [{ digest: "a".repeat(64), input: { note: "demo" } }],
    createdAt: "2026-07-25T00:00:00.000Z",
    updatedAt: "2026-07-25T00:00:01.000Z",
    steps: [
      {
        id: "22222222-2222-4222-8222-222222222222",
        jobId: "11111111-1111-4111-8111-111111111111",
        seq: 0,
        kind: "system.noop-v1",
        status: "succeeded",
        version: 3,
        effectKey: "system.noop-v1:11111111-1111-4111-8111-111111111111:0",
        effectState: "completed",
        effectReceipt: { digest: "a".repeat(64), input: { note: "demo" } },
        currentAttempt: 1,
        leaseOwner: null,
        leaseExpiresAt: null,
        availableAt: "2026-07-25T00:00:00.000Z",
        createdAt: "2026-07-25T00:00:00.000Z",
        updatedAt: "2026-07-25T00:00:01.000Z",
      },
    ],
  },
  signal: SIGNAL,
};

const EVENTS: JobEventsPanelState = {
  kind: "ready",
  events: [
    {
      sequence: 1,
      eventId: "33333333-3333-4333-8333-333333333333",
      jobId: "11111111-1111-4111-8111-111111111111",
      stepId: null,
      eventType: "JobCreated",
      occurredAt: "2026-07-25T00:00:00.000Z",
      payload: { jobId: "11111111-1111-4111-8111-111111111111" },
    },
  ],
};

function render(
  view: JobDetailViewModel,
  events: JobEventsPanelState = { kind: "loading" },
): string {
  return renderToStaticMarkup(<JobDetailView view={view} events={events} />);
}

describe("JobDetailView", () => {
  it("renders the job with the step effect triple and signal metadata", () => {
    const html = render(READY, EVENTS);
    expect(html).toContain('data-job-state="ready"');
    expect(html).toContain('data-job-status="succeeded"');
    expect(html).toContain('data-signal-source="postgres:job-tables"');
    expect(html).toContain('data-step-status="succeeded"');
    expect(html).toContain('data-effect-state="completed"');
    expect(html).toContain("system.noop-v1:11111111-1111-4111-8111");
    expect(html).toContain('data-event-sequence="1"');
    expect(html).toContain("JobCreated");
  });

  it("renders unavailable and not-found distinctly — never as data", () => {
    const unavailable = render({ kind: "unavailable" });
    expect(unavailable).toContain('data-job-state="unavailable"');
    expect(unavailable).not.toContain("data-step-seq");

    const notFound = render({ kind: "not-found" });
    expect(notFound).toContain('data-job-state="not-found"');
    expect(notFound).not.toContain("data-step-seq");
  });

  it("renders events-unavailable honestly inside a ready job", () => {
    const html = render(READY, { kind: "unavailable" });
    expect(html).toContain('data-job-events="unavailable"');
    expect(html).not.toContain("data-event-sequence");
  });
});
