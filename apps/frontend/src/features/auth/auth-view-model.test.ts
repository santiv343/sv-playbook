import { describe, expect, it } from "vitest";

import type { SessionResult } from "./auth-api.js";
import {
  deriveAuthView,
  type SessionQueryState,
} from "./auth-view-model.js";

// View-model derivation for the auth feature (PKG-020). Pure and testable
// without a QueryClient, mirroring the health feature pattern.

const ACTIVE: SessionResult = {
  ok: true,
  session: {
    status: "active",
    createdAt: "2026-07-25T00:00:00.000Z",
    expiresAt: "2026-07-25T12:00:00.000Z",
  },
};

function state(
  status: SessionQueryState["status"],
  data?: SessionResult,
): SessionQueryState {
  return { status, data };
}

describe("deriveAuthView", () => {
  it("is loading while the session query is pending", () => {
    expect(deriveAuthView(state("pending"))).toEqual({ kind: "loading" });
  });

  it("is unavailable when the backend cannot be reached", () => {
    expect(deriveAuthView(state("error"))).toEqual({ kind: "unavailable" });
    expect(
      deriveAuthView(state("success", { ok: false, reason: "unavailable" })),
    ).toEqual({ kind: "unavailable" });
  });

  it("requires bootstrap when there is no session", () => {
    expect(
      deriveAuthView(state("success", { ok: false, reason: "no-session" })),
    ).toEqual({ kind: "bootstrap-required" });
  });

  it("surfaces session-expired distinctly from bootstrap-required", () => {
    expect(
      deriveAuthView(
        state("success", { ok: false, reason: "session-expired" }),
      ),
    ).toEqual({ kind: "session-expired" });
  });

  it("is active with the session expiry when authenticated", () => {
    expect(deriveAuthView(state("success", ACTIVE))).toEqual({
      kind: "active",
      expiresAt: "2026-07-25T12:00:00.000Z",
    });
  });

  it("returns to bootstrap-required after logout invalidates the session (AC5)", () => {
    // The logout mutation invalidates the session query; the refetch comes
    // back with no-session and the UI lands on the bootstrap form again.
    expect(
      deriveAuthView(state("success", { ok: false, reason: "no-session" })),
    ).toEqual({ kind: "bootstrap-required" });
  });
});
