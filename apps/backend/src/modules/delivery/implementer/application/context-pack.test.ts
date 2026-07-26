import { describe, expect, it } from "vitest";

import { compileImplementerContextPack } from "./context-pack.js";

const BASE_INPUT = {
  task: {
    id: "11111111-1111-1111-1111-111111111111",
    title: "Add X",
    objective: "Do the thing",
    requirements: ["REQ-001"],
    acceptance: "acceptance text",
    writeScope: ["apps/backend/src/modules/delivery"],
  },
  intent: { version: 1, digest: "a".repeat(64) },
  plan: {
    sprintId: "22222222-2222-2222-2222-222222222222",
    decidedArtifactId: "33333333-3333-3333-3333-333333333333",
  },
  allowedOperations: ["mcp.tasks.read"],
};

describe("compileImplementerContextPack", () => {
  it("produces a role=implementer pack with a sha256 contextDigest", () => {
    const pack = compileImplementerContextPack(BASE_INPUT);
    expect(pack.role).toBe("implementer");
    expect(pack.contextDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(pack.content.task.id).toBe(BASE_INPUT.task.id);
    expect(pack.content.allowedOperations).toEqual(["mcp.tasks.read"]);
  });

  it("is deterministic: same input -> same digest", () => {
    const a = compileImplementerContextPack(BASE_INPUT);
    const b = compileImplementerContextPack(BASE_INPUT);
    expect(a.contextDigest).toBe(b.contextDigest);
  });

  it("changes digest when the task content changes (no silent stale context)", () => {
    const a = compileImplementerContextPack(BASE_INPUT);
    const b = compileImplementerContextPack({
      ...BASE_INPUT,
      task: { ...BASE_INPUT.task, objective: "Do a DIFFERENT thing" },
    });
    expect(a.contextDigest).not.toBe(b.contextDigest);
  });

  it("does not leak any field beyond the declared content shape (AC3)", () => {
    const pack = compileImplementerContextPack(BASE_INPUT);
    expect(Object.keys(pack.content).sort()).toEqual([
      "allowedOperations",
      "intent",
      "plan",
      "task",
    ]);
  });
});
