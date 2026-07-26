import { describe, expect, it } from "vitest";

import { compileRefuterContext } from "../application/refuter-context-pack.js";

describe("PKG-202: refuter context pack", () => {
  it("compiles a context pack with intent, planned artifact, and evidence", () => {
    const pack = compileRefuterContext({
      intent: {
        version: 1,
        digest: "a".repeat(64),
        payload: { goal: "Build X" },
      },
      plannedArtifact: {
        id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa",
        digest: "b".repeat(64),
        value: { stage: "planned", plan: { milestones: [] } },
      },
      evidence: [{ source: "test", data: "some evidence" }],
    });

    expect(pack.role).toBe("refuter");
    expect(pack.contextDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(pack.content.intent).toBeDefined();
    expect(pack.content.plannedArtifact).toBeDefined();
    expect(pack.content.evidence).toHaveLength(1);
  });

  it("produces a deterministic digest for identical inputs", () => {
    const input = {
      intent: { version: 1, digest: "a".repeat(64), payload: { goal: "Test" } },
      plannedArtifact: {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        digest: "c".repeat(64),
        value: { stage: "planned", plan: { milestones: [] } },
      },
      evidence: [],
    };

    const pack1 = compileRefuterContext(input);
    const pack2 = compileRefuterContext(input);
    expect(pack1.contextDigest).toBe(pack2.contextDigest);
  });

  it("does NOT include planner transcript or chain-of-thought", () => {
    const pack = compileRefuterContext({
      intent: { version: 1, digest: "a".repeat(64), payload: { goal: "X" } },
      plannedArtifact: {
        id: "cccccccc-cccc-4ccc-8ccc-cccccccccccc",
        digest: "d".repeat(64),
        value: { stage: "planned", plan: { milestones: [] } },
      },
      evidence: [],
    });

    // Only intent, planned artifact, and evidence are present
    const content = pack.content as Record<string, unknown>;
    const contentKeys = Object.keys(content);
    expect(contentKeys).toEqual(["intent", "plannedArtifact", "evidence"]);
  });
});
