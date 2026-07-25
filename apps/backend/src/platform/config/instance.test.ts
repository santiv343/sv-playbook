import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  instanceConfigSchema,
  loadInstanceConfig,
  redactedInstanceView,
} from "./instance.js";

const VALID = {
  schemaVersion: 1,
  tier: "TIER-2",
  delivery: { maxConcurrent: 1, maxAttempts: 3 },
  agent: { noObservableProgressSeconds: 600 },
  integration: { strategy: "fast-forward-only" },
};

describe("instanceConfigSchema", () => {
  it("accepts the committed shape", () => {
    expect(instanceConfigSchema.parse(VALID)).toEqual(VALID);
  });

  it("rejects an unknown tier", () => {
    expect(
      instanceConfigSchema.safeParse({ ...VALID, tier: "TIER-99" }).success,
    ).toBe(false);
  });

  it("rejects zero maxAttempts", () => {
    const mutated = structuredClone(VALID);
    mutated.delivery.maxAttempts = 0;
    expect(instanceConfigSchema.safeParse(mutated).success).toBe(false);
  });

  it("rejects an unknown integration strategy", () => {
    const mutated = structuredClone(VALID) as Record<string, unknown>;
    mutated.integration = { strategy: "merge-commit" };
    expect(instanceConfigSchema.safeParse(mutated).success).toBe(false);
  });

  it("rejects an unsupported schemaVersion", () => {
    expect(
      instanceConfigSchema.safeParse({ ...VALID, schemaVersion: 2 }).success,
    ).toBe(false);
  });
});

describe("loadInstanceConfig", () => {
  it("loads and deep-freezes the committed instance config", async () => {
    const result = await loadInstanceConfig(
      fileURLToPath(
        new URL("../../../../../config/instance.json", import.meta.url),
      ),
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.config.tier).toBe("TIER-2");
    expect(Object.isFrozen(result.config)).toBe(true);
    expect(Object.isFrozen(result.config.delivery)).toBe(true);
  });

  it("reports an unreadable file without throwing", async () => {
    const result = await loadInstanceConfig("does/not/exist.json");
    expect(result.ok).toBe(false);
  });

  it("reports invalid content without leaking file contents", async () => {
    const result = await loadInstanceConfig(
      fileURLToPath(
        new URL("./fixtures/invalid-instance.json", import.meta.url),
      ),
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.length).toBeGreaterThan(0);
  });
});

describe("redactedInstanceView", () => {
  it("returns a read-only view of the declared config", () => {
    const config = instanceConfigSchema.parse(VALID);
    const view = redactedInstanceView(config);
    expect(view.tier).toBe("TIER-2");
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.delivery)).toBe(true);
  });

  it("strips undeclared secret-looking keys before they reach the view", () => {
    const parsed = instanceConfigSchema.parse({
      ...VALID,
      databasePassword: "should-never-survive-parse",
    }) as Record<string, unknown>;
    expect("databasePassword" in parsed).toBe(false);
    const view = redactedInstanceView(
      parsed as unknown as Parameters<typeof redactedInstanceView>[0],
    );
    expect(JSON.stringify(view)).not.toContain("should-never-survive-parse");
  });
});
