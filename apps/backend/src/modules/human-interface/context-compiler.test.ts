import { describe, expect, it } from "vitest";

import { compileContextPack } from "./context-compiler.js";

describe("compileContextPack", () => {
  it("compiles a pack with the correct digest (deterministic)", () => {
    const { pack, digest, sources } = compileContextPack({
      projectId: "proj-1",
      projectName: "test-project",
      intent: { version: 1, digest: "a".repeat(64), payload: { goal: "test" } },
      role: "human-interface",
      delegableOperations: ["projects.list", "projects.intent.get"],
      conversationId: "conv-1",
      recentMessages: [{ kind: "human", content: "hello" }],
    });

    expect(pack.project.id).toBe("proj-1");
    expect(pack.intent?.version).toBe(1);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(sources).toContainEqual({
      kind: "project",
      ref: "proj-1",
    });
    expect(sources).toContainEqual({ kind: "role", ref: "human-interface" });
  });

  it("produces a different digest when intent changes", () => {
    const { digest: d1 } = compileContextPack({
      projectId: "proj-1",
      projectName: "test-project",
      intent: { version: 1, digest: "a".repeat(64), payload: { goal: "v1" } },
      role: "human-interface",
      delegableOperations: ["projects.list"],
      conversationId: "conv-1",
      recentMessages: [{ kind: "human", content: "hello" }],
    });

    const { digest: d2 } = compileContextPack({
      projectId: "proj-1",
      projectName: "test-project",
      intent: { version: 2, digest: "b".repeat(64), payload: { goal: "v2" } },
      role: "human-interface",
      delegableOperations: ["projects.list"],
      conversationId: "conv-1",
      recentMessages: [{ kind: "human", content: "hello" }],
    });

    expect(d1).not.toBe(d2);
  });

  it("produces the same digest for identical inputs (determinism)", () => {
    const input = {
      projectId: "proj-1",
      projectName: "test-project",
      intent: { version: 1, digest: "a".repeat(64), payload: { goal: "test" } },
      role: "human-interface",
      delegableOperations: ["projects.list"],
      conversationId: "conv-1",
      recentMessages: [{ kind: "human", content: "hello" }],
    };
    const { digest: d1 } = compileContextPack(input);
    const { digest: d2 } = compileContextPack(input);
    expect(d1).toBe(d2);
  });

  it("works without an intent (no intent yet)", () => {
    const { pack, digest, sources } = compileContextPack({
      projectId: "proj-1",
      projectName: "test-project",
      intent: null,
      role: "human-interface",
      delegableOperations: [],
      conversationId: "conv-1",
      recentMessages: [],
    });

    expect(pack.intent).toBeNull();
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(sources).not.toContainEqual(
      expect.objectContaining({ kind: "intent" }),
    );
  });
});
