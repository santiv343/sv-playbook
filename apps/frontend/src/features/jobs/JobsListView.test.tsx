import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { JobsViewModel, SignalMeta } from "./jobs-view-model.js";
import { JobsListView } from "./JobsListView.js";

// Component tests for the jobs list (PKG-101): every observable state is
// distinct; unavailable is never rendered as empty or as data, and a ready
// list always exposes its signal metadata (REQ-027).

const SIGNAL: SignalMeta = {
  source: "postgres:job-tables",
  observedAt: "2026-07-25T00:00:59.000Z",
  ageSeconds: 1,
  freshness: "fresh",
};

const READY: JobsViewModel = {
  kind: "ready",
  jobs: [
    {
      id: "11111111-1111-4111-8111-111111111111",
      kind: "system.noop-v1",
      status: "succeeded",
      version: 2,
      detail: null,
      createdAt: "2026-07-25T00:00:00.000Z",
      updatedAt: "2026-07-25T00:00:01.000Z",
    },
  ],
  signal: SIGNAL,
};

function render(view: JobsViewModel): string {
  return renderToStaticMarkup(
    <JobsListView view={view} onSelectJob={() => {}} />,
  );
}

describe("JobsListView", () => {
  it("renders the ready list with signal metadata and job rows", () => {
    const html = render(READY);
    expect(html).toContain('data-jobs-state="ready"');
    expect(html).toContain('data-signal-source="postgres:job-tables"');
    expect(html).toContain('data-signal-freshness="fresh"');
    expect(html).toContain(
      'data-job-id="11111111-1111-4111-8111-111111111111"',
    );
    expect(html).toContain('data-job-status="succeeded"');
  });

  it("renders unavailable distinctly — never as empty or data", () => {
    const html = render({ kind: "unavailable" });
    expect(html).toContain('data-jobs-state="unavailable"');
    expect(html).not.toContain('data-jobs-state="ready"');
    expect(html).not.toContain("No jobs");
    expect(html).not.toContain("data-job-id");
  });

  it("renders empty distinctly from unavailable", () => {
    const html = render({ kind: "empty" });
    expect(html).toContain('data-jobs-state="empty"');
    expect(html).not.toContain("unavailable");
  });

  it("renders unauthenticated and loading as their own states", () => {
    expect(render({ kind: "unauthenticated" })).toContain(
      'data-jobs-state="unauthenticated"',
    );
    expect(render({ kind: "loading" })).toContain('data-jobs-state="loading"');
  });
});
