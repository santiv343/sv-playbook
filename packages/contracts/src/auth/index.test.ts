import { describe, expect, it } from "vitest";

import {
  AUTH_PROBLEM_TYPES,
  authProblemReasonSchema,
  authProblemSchema,
  bootstrapRequestSchema,
  bootstrapResponseSchema,
  logoutResponseSchema,
  sessionInfoSchema,
} from "./index.js";

// Auth feature contracts (PKG-020): the single authored shape of
// /api/auth/* request/response bodies and typed auth problem details.

describe("bootstrapRequestSchema", () => {
  it("accepts a non-empty token", () => {
    expect(bootstrapRequestSchema.parse({ token: "abc" })).toEqual({
      token: "abc",
    });
  });

  it("rejects an empty or missing token", () => {
    expect(bootstrapRequestSchema.safeParse({ token: "" }).success).toBe(
      false,
    );
    expect(bootstrapRequestSchema.safeParse({}).success).toBe(false);
  });
});

describe("sessionInfoSchema", () => {
  it("accepts an active session with ISO datetimes", () => {
    const parsed = sessionInfoSchema.parse({
      status: "active",
      createdAt: "2026-07-25T00:00:00.000Z",
      expiresAt: "2026-07-25T12:00:00.000Z",
    });
    expect(parsed.status).toBe("active");
  });

  it("rejects non-active status and malformed datetimes", () => {
    expect(
      sessionInfoSchema.safeParse({
        status: "expired",
        createdAt: "2026-07-25T00:00:00.000Z",
        expiresAt: "2026-07-25T12:00:00.000Z",
      }).success,
    ).toBe(false);
    expect(
      sessionInfoSchema.safeParse({
        status: "active",
        createdAt: "not-a-date",
        expiresAt: "2026-07-25T12:00:00.000Z",
      }).success,
    ).toBe(false);
  });
});

describe("bootstrapResponseSchema", () => {
  it("never carries the session token or cookie value in the body", () => {
    const parsed = bootstrapResponseSchema.parse({
      session: {
        status: "active",
        createdAt: "2026-07-25T00:00:00.000Z",
        expiresAt: "2026-07-25T12:00:00.000Z",
      },
      token: "must-be-stripped",
      cookie: "must-be-stripped",
    });
    expect("token" in parsed).toBe(false);
    expect("cookie" in parsed).toBe(false);
    expect(JSON.stringify(parsed)).not.toContain("must-be-stripped");
  });
});

describe("logoutResponseSchema", () => {
  it("is exactly the revoked literal", () => {
    expect(logoutResponseSchema.parse({ status: "revoked" })).toEqual({
      status: "revoked",
    });
    expect(logoutResponseSchema.safeParse({ status: "active" }).success).toBe(
      false,
    );
  });
});

describe("authProblemSchema", () => {
  it("extends problem details with a typed reason", () => {
    const parsed = authProblemSchema.parse({
      type: AUTH_PROBLEM_TYPES.unauthenticated,
      title: "Authentication required",
      status: 401,
      reason: "session-expired",
      observedAt: "2026-07-25T00:00:00.000Z",
    });
    expect(parsed.reason).toBe("session-expired");
  });

  it("rejects an unknown reason", () => {
    expect(
      authProblemSchema.safeParse({
        type: AUTH_PROBLEM_TYPES.unauthenticated,
        title: "Authentication required",
        status: 401,
        reason: "something-else",
      }).success,
    ).toBe(false);
  });

  it("requires the reason on auth problems", () => {
    expect(
      authProblemSchema.safeParse({
        type: AUTH_PROBLEM_TYPES.unauthenticated,
        title: "Authentication required",
        status: 401,
      }).success,
    ).toBe(false);
  });
});

describe("authProblemReasonSchema", () => {
  it("covers exactly the authored reasons", () => {
    expect(authProblemReasonSchema.options).toEqual([
      "no-session",
      "session-expired",
      "invalid-bootstrap-token",
      "invalid-origin",
      "invalid-request",
    ]);
  });
});

describe("AUTH_PROBLEM_TYPES", () => {
  it("are distinct sv-playbook problem URNs", () => {
    const values = Object.values(AUTH_PROBLEM_TYPES);
    for (const value of values) {
      expect(value).toMatch(/^urn:sv-playbook:problem:/);
    }
    expect(new Set(values).size).toBe(values.length);
  });
});
