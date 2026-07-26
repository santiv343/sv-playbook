import { describe, expect, it } from "vitest";

import { compileRefuterContext } from "../application/refuter-context-pack.js";

describe("PKG-202: refuter fixture (deterministic)", () => {
  it("compiles a refuter context pack matching RunSpec expectations", () => {
    const pack = compileRefuterContext({
      intent: {
        version: 1,
        digest:
          "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        payload: { goal: "Build a CI/CD pipeline" },
      },
      plannedArtifact: {
        id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb",
        digest:
          "cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
        value: {
          stage: "planned",
          plan: { milestones: [{ id: "m1", description: "Setup CI" }] },
          refutationFindings: null,
        },
      },
      evidence: [
        { source: "requirements", data: "Must support GitHub Actions" },
      ],
    });

    // RunSpec shape the AgentExecutionPort expects
    expect(pack.role).toBe("refuter");
    expect(typeof pack.contextDigest).toBe("string");
    expect(pack.contextDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(typeof pack.prompt).toBe("string");
    expect(pack.prompt.length).toBeGreaterThan(50);

    // Context content: intent + planned artifact + evidence, NO planner data
    expect(pack.content.intent).toBeDefined();
    expect(pack.content.plannedArtifact).toBeDefined();
    expect(pack.content.evidence).toBeDefined();
    // Verify content section has NO planner transcript/chain-of-thought
    const content = JSON.stringify(pack.content);
    expect(content).not.toContain("transcript");
    expect(content).not.toContain("chain-of-thought");
    expect(content).not.toContain("planner-reasoning");
  });
});
