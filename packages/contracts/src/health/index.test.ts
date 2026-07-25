import { describe, expect, it } from "vitest";

import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
  problemDetailsSchema,
} from "./index.js";

const NOW = "2026-07-25T00:00:00.000Z";

describe("health contracts", () => {
  it("accepts a valid live response", () => {
    const parsed = healthLiveResponseSchema.parse({
      status: "live",
      observedAt: NOW,
    });
    expect(parsed.status).toBe("live");
  });

  it("rejects a live response reporting readiness", () => {
    expect(() =>
      healthLiveResponseSchema.parse({ status: "ready", observedAt: NOW }),
    ).toThrow();
  });

  it("accepts a valid ready response with per-check states", () => {
    const parsed = healthReadyResponseSchema.parse({
      status: "ready",
      checks: { config: "ok", database: "ok", migrations: "ok" },
      observedAt: NOW,
    });
    expect(parsed.checks.migrations).toBe("ok");
  });

  it("rejects a ready response that hides a failed check", () => {
    expect(() =>
      healthReadyResponseSchema.parse({
        status: "ready",
        checks: { config: "ok", database: "failed", migrations: "ok" },
        observedAt: NOW,
      }),
    ).toThrow();
  });

  it("accepts a problem details body carrying safe check states", () => {
    const parsed = problemDetailsSchema.parse({
      type: "urn:sv-playbook:problem:database-unavailable",
      title: "Service not ready",
      status: 503,
      checks: { config: "ok", database: "failed", migrations: "ok" },
      observedAt: NOW,
    });
    expect(parsed.status).toBe(503);
  });
});
