import { describe, expect, it } from "vitest";

import type { GetJobResult, ListJobsResult } from "./jobs-api.js";
import {
  buildSignalMeta,
  deriveJobDetailView,
  deriveJobsView,
  JOBS_FRESHNESS_THRESHOLD_SECONDS,
} from "./jobs-view-model.js";

// View-model derivation for the jobs feature (PKG-101). Invariants:
// - unavailable is honest and never renders as data (REQ-027);
// - every ready signal carries source, observedAt and a derived freshness;
// - unauthenticated is its own state, never confused with empty.

const NOW = new Date("2026-07-25T00:01:00.000Z");

const SUMMARY = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "system.noop-v1",
  status: "running" as const,
  version: 2,
  detail: null,
  createdAt: "2026-07-25T00:00:00.000Z",
  updatedAt: "2026-07-25T00:00:01.000Z",
};

function listResult(jobs: (typeof SUMMARY)[]): ListJobsResult {
  return {
    ok: true,
    source: "postgres:job-tables",
    observedAt: "2026-07-25T00:00:59.000Z",
    jobs,
  };
}

describe("buildSignalMeta (REQ-027)", () => {
  it("derives age and freshness from observedAt", () => {
    const fresh = buildSignalMeta(
      "postgres:job-tables",
      "2026-07-25T00:00:59.000Z",
      NOW,
    );
    expect(fresh).toEqual({
      source: "postgres:job-tables",
      observedAt: "2026-07-25T00:00:59.000Z",
      ageSeconds: 1,
      freshness: "fresh",
    });

    const stale = buildSignalMeta(
      "postgres:job-tables",
      "2026-07-25T00:00:00.000Z",
      NOW,
    );
    expect(stale.ageSeconds).toBe(60);
    expect(stale.freshness).toBe("stale");
  });

  it("the threshold boundary is inclusive-fresh", () => {
    const atThreshold = buildSignalMeta(
      "postgres:job-tables",
      new Date(
        NOW.getTime() - JOBS_FRESHNESS_THRESHOLD_SECONDS * 1000,
      ).toISOString(),
      NOW,
    );
    expect(atThreshold.freshness).toBe("fresh");
    const beyond = buildSignalMeta(
      "postgres:job-tables",
      new Date(
        NOW.getTime() - (JOBS_FRESHNESS_THRESHOLD_SECONDS + 1) * 1000,
      ).toISOString(),
      NOW,
    );
    expect(beyond.freshness).toBe("stale");
  });
});

describe("deriveJobsView", () => {
  it("pending is loading", () => {
    expect(deriveJobsView({ status: "pending" }, NOW)).toEqual({
      kind: "loading",
    });
  });

  it("query error and unavailable result are unavailable — never empty, never data", () => {
    expect(deriveJobsView({ status: "error" }, NOW)).toEqual({
      kind: "unavailable",
    });
    expect(
      deriveJobsView(
        { status: "success", data: { ok: false, reason: "unavailable" } },
        NOW,
      ),
    ).toEqual({ kind: "unavailable" });
  });

  it("unauthenticated is its own state", () => {
    expect(
      deriveJobsView(
        { status: "success", data: { ok: false, reason: "unauthenticated" } },
        NOW,
      ),
    ).toEqual({ kind: "unauthenticated" });
  });

  it("an empty list is empty, not unavailable", () => {
    expect(
      deriveJobsView({ status: "success", data: listResult([]) }, NOW),
    ).toEqual({ kind: "empty" });
  });

  it("ready carries jobs and signal metadata", () => {
    const view = deriveJobsView(
      { status: "success", data: listResult([SUMMARY]) },
      NOW,
    );
    expect(view.kind).toBe("ready");
    if (view.kind === "ready") {
      expect(view.jobs).toHaveLength(1);
      expect(view.signal.source).toBe("postgres:job-tables");
      expect(view.signal.freshness).toBe("fresh");
    }
  });
});

describe("deriveJobDetailView", () => {
  const detail: GetJobResult = {
    ok: true,
    source: "postgres:job-tables",
    observedAt: "2026-07-25T00:00:59.000Z",
    job: { ...SUMMARY, input: {}, result: null, steps: [] },
  };

  it("loading, unavailable and not-found are distinct", () => {
    expect(deriveJobDetailView({ status: "pending" }, NOW).kind).toBe(
      "loading",
    );
    expect(deriveJobDetailView({ status: "error" }, NOW).kind).toBe(
      "unavailable",
    );
    expect(
      deriveJobDetailView(
        { status: "success", data: { ok: false, reason: "not-found" } },
        NOW,
      ).kind,
    ).toBe("not-found");
  });

  it("ready carries the job with its signal", () => {
    const view = deriveJobDetailView({ status: "success", data: detail }, NOW);
    expect(view.kind).toBe("ready");
    if (view.kind === "ready") {
      expect(view.job.status).toBe("running");
      expect(view.signal.observedAt).toBe("2026-07-25T00:00:59.000Z");
    }
  });
});
