import { describe, expect, it } from "vitest";

import { validateDependencyGraph } from "./index.js";

function proposal(taskId: string, dependsOn: string[] = []) {
  return { taskId, description: `desc-${taskId}`, dependsOn };
}

describe("validateDependencyGraph", () => {
  it("accepts a batch with no dependencies (all ready)", () => {
    const result = validateDependencyGraph([proposal("t1"), proposal("t2")]);
    expect(result.ok).toBe(true);
  });

  it("accepts a valid linear dependency chain", () => {
    const result = validateDependencyGraph([
      proposal("t1"),
      proposal("t2", ["t1"]),
      proposal("t3", ["t2"]),
    ]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.order.indexOf("t1")).toBeLessThan(
        result.order.indexOf("t2"),
      );
      expect(result.order.indexOf("t2")).toBeLessThan(
        result.order.indexOf("t3"),
      );
    }
  });

  it("PKG-203-AC4: rejects a dependency referencing an unknown taskId", () => {
    const result = validateDependencyGraph([proposal("t1", ["missing"])]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/unknown taskId/);
    }
  });

  it("PKG-203-AC4: rejects a 2-cycle", () => {
    const result = validateDependencyGraph([
      proposal("t1", ["t2"]),
      proposal("t2", ["t1"]),
    ]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/cycle/);
    }
  });

  it("PKG-203-AC4: rejects a self-cycle", () => {
    const result = validateDependencyGraph([proposal("t1", ["t1"])]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/cycle/);
    }
  });

  it("PKG-203-AC8: rejects duplicate taskId (duplicate position)", () => {
    const result = validateDependencyGraph([proposal("t1"), proposal("t1")]);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.join(" ")).toMatch(/duplicate taskId/);
    }
  });

  it("rejects an empty batch", () => {
    const result = validateDependencyGraph([]);
    expect(result.ok).toBe(false);
  });
});
