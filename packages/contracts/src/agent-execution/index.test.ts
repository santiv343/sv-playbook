import { describe, expect, it } from "vitest";

import {
  AGENT_TURN_KIND,
  agentTurnReceiptSchema,
  runSpecSchema,
} from "./index.js";

describe("agent-execution contracts", () => {
  it("exports the canonical effect kind", () => {
    expect(AGENT_TURN_KIND).toBe("agent-turn-v1");
  });

  it("validates a minimal RunSpec", () => {
    const spec = runSpecSchema.parse({
      project: "proj-1",
      conversation: "conv-1",
      role: "implementer",
      contextDigest: "a".repeat(64),
      providerProfile: "opencode-v1",
    });
    expect(spec.allowedCapabilities).toEqual([]);
  });

  it("rejects a RunSpec with a short digest", () => {
    expect(() =>
      runSpecSchema.parse({
        project: "proj-1",
        conversation: "conv-1",
        role: "implementer",
        contextDigest: "too-short",
        providerProfile: "opencode-v1",
      }),
    ).toThrow();
  });

  it("rejects a RunSpec with extra fields", () => {
    expect(() =>
      runSpecSchema.parse({
        project: "proj-1",
        conversation: "conv-1",
        role: "implementer",
        contextDigest: "a".repeat(64),
        providerProfile: "opencode-v1",
        secret: "nope",
      }),
    ).toThrow();
  });

  it("validates a minimal agent turn receipt", () => {
    const receipt = agentTurnReceiptSchema.parse({
      providerSessionId: "ses_abc123",
      providerTurnId: "turn_001",
      contextDigest: "a".repeat(64),
      structuredOutput: { result: "ok" },
    });
    expect(receipt.providerSessionId).toBe("ses_abc123");
    expect(receipt.structuredOutput).toEqual({ result: "ok" });
  });

  it("rejects a receipt with an empty sessionId", () => {
    expect(() =>
      agentTurnReceiptSchema.parse({
        providerSessionId: "",
        providerTurnId: "turn_001",
        contextDigest: "a".repeat(64),
      }),
    ).toThrow();
  });

  it("rejects a receipt with extra fields", () => {
    expect(() =>
      agentTurnReceiptSchema.parse({
        providerSessionId: "ses_abc",
        providerTurnId: "turn_001",
        contextDigest: "a".repeat(64),
        secret: "nope",
      }),
    ).toThrow();
  });
});
