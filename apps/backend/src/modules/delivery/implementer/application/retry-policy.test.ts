import { describe, expect, it } from "vitest";

import { decideRetryOrBlock } from "./retry-policy.js";

describe("decideRetryOrBlock (AC11)", () => {
  it("retries while attempts remain, conserving position implicitly (caller keeps it)", () => {
    const decision = decideRetryOrBlock({ attemptsUsed: 1, maxAttempts: 3 });
    expect(decision).toEqual({ outcome: "retry", nextAttempt: 2 });
  });

  it("retries on the last remaining attempt", () => {
    const decision = decideRetryOrBlock({ attemptsUsed: 2, maxAttempts: 3 });
    expect(decision).toEqual({ outcome: "retry", nextAttempt: 3 });
  });

  it("blocks once the configured attempt budget is exhausted", () => {
    const decision = decideRetryOrBlock({ attemptsUsed: 3, maxAttempts: 3 });
    expect(decision.outcome).toBe("blocked");
  });

  it("honors a maxAttempts read from config, not a hardcoded 3", () => {
    const decision = decideRetryOrBlock({ attemptsUsed: 1, maxAttempts: 1 });
    expect(decision.outcome).toBe("blocked");
  });
});
