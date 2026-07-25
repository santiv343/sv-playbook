import { describe, expect, it } from "vitest";

import {
  deriveHealthView,
  type LiveQueryState,
  type ReadyQueryState,
} from "./health-view-model.js";

const READY_BODY = {
  ok: true as const,
  data: {
    status: "ready" as const,
    checks: {
      config: "ok" as const,
      database: "ok" as const,
      migrations: "ok" as const,
    },
    observedAt: "2026-07-25T00:00:00.000Z",
  },
};

const PROBLEM_BODY = {
  ok: false as const,
  problem: {
    type: "urn:sv-playbook:problem:database-unavailable",
    title: "Database unavailable",
    status: 503,
    checks: {
      config: "ok" as const,
      database: "failed" as const,
      migrations: "failed" as const,
    },
    observedAt: "2026-07-25T00:00:00.000Z",
  },
};

const LIVE_OK: LiveQueryState = { status: "success" };
const LIVE_PENDING: LiveQueryState = { status: "pending" };
const LIVE_ERROR: LiveQueryState = { status: "error" };

function readyState(
  status: ReadyQueryState["status"],
  data?: ReadyQueryState["data"],
): ReadyQueryState {
  return { status, data };
}

describe("deriveHealthView", () => {
  it("is loading while live is pending", () => {
    expect(deriveHealthView(LIVE_PENDING, readyState("pending")).kind).toBe(
      "loading",
    );
  });

  it("is unavailable when the backend cannot be reached", () => {
    expect(deriveHealthView(LIVE_ERROR, readyState("error")).kind).toBe(
      "unavailable",
    );
  });

  it("never reports unavailable as healthy", () => {
    const view = deriveHealthView(LIVE_ERROR, readyState("error"));
    expect(view.kind).not.toBe("ready");
  });

  it("is ready only when live succeeds and ready returns 200", () => {
    const view = deriveHealthView(LIVE_OK, readyState("success", READY_BODY));
    expect(view.kind).toBe("ready");
  });

  it("is degraded with check detail when ready answers a problem", () => {
    const view = deriveHealthView(LIVE_OK, readyState("success", PROBLEM_BODY));
    expect(view.kind).toBe("degraded");
    if (view.kind !== "degraded") return;
    expect(view.checks.database).toBe("failed");
  });

  it("is loading while ready is pending and live is up", () => {
    expect(deriveHealthView(LIVE_OK, readyState("pending")).kind).toBe(
      "loading",
    );
  });

  it("is unavailable when ready failed at the network level too", () => {
    // If /ready fails without a problem body the backend cannot be trusted;
    // that is unavailable, never degraded-healthy.
    const view = deriveHealthView(LIVE_OK, readyState("error"));
    expect(view.kind).toBe("unavailable");
  });
});
