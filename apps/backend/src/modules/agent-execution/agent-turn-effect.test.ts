import { describe, expect, it } from "vitest";

import { AGENT_TURN_KIND } from "@sv-playbook/contracts/agent-execution";
import type {
  AgentTurnReceipt,
  RunSpec,
} from "@sv-playbook/contracts/agent-execution";
import {
  createAgentTurnEffect,
  AGENT_TURN_RETRY,
  AGENT_TURN_TIMEOUT_MS,
} from "./agent-turn-effect.js";
import { FakeAgentExecutionPort } from "./fake-adapter.js";

const MIN_SPEC: RunSpec = {
  project: "proj-test",
  conversation: "conv-test",
  role: "implementer",
  contextDigest: "d".repeat(64),
  providerProfile: "opencode-v1",
  allowedCapabilities: [],
};

const INVOCATION = { jobId: "job-123", stepId: "step-456", attempt: 1 };
const LOCATION = { jobId: "job-123", stepSeq: 0 };

describe("agent-turn-v1 effect definition", () => {
  it("has the canonical kind and budgets", () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    expect(effect.kind).toBe(AGENT_TURN_KIND);
    expect(effect.retry).toEqual(AGENT_TURN_RETRY);
    expect(effect.timeoutMs).toBe(AGENT_TURN_TIMEOUT_MS);
  });

  it("validates input via prepare", () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    const prepared = effect.prepare(MIN_SPEC);
    expect(prepared.project).toBe("proj-test");
    expect(() => effect.prepare({})).toThrow();
  });

  it("computes a deterministic effect key per job/step location", () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    const key1 = effect.effectKey(MIN_SPEC, LOCATION);
    const key2 = effect.effectKey(MIN_SPEC, LOCATION);
    expect(key1).toBe(key2);
    expect(key1).toBe("agent-turn-v1:job-123:0");
    const key3 = effect.effectKey(MIN_SPEC, { jobId: "job-456", stepSeq: 0 });
    expect(key3).not.toBe(key1);
  });

  it("invoke returns a valid receipt with provider ids (AC2)", async () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    const receipt = await effect.invoke(effect.prepare(MIN_SPEC), INVOCATION);
    expect(receipt.providerSessionId).toBeTruthy();
    expect(receipt.providerTurnId).toBeTruthy();
    expect(receipt.contextDigest).toBeTruthy();
    expect(effect.receiptSchema.parse(receipt)).toEqual(receipt);
  });

  it("probe returns not-started for unknown keys (AC5)", async () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    const probe = await effect.probe("nonexistent", MIN_SPEC);
    expect(probe.state).toBe("not-started");
  });

  it("probe returns completed for seeded receipts (AC4)", async () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    const key = "agent-turn-v1:test-job:0";
    const receipt: AgentTurnReceipt = {
      providerSessionId: key,
      providerTurnId: `turn-${key}`,
      contextDigest: "e".repeat(64),
      structuredOutput: { recovered: true },
    };
    port.seedReceipt(key, receipt);

    const probe = await effect.probe(key, MIN_SPEC);
    expect(probe.state).toBe("completed");
    if (probe.state === "completed") {
      expect(probe.receipt.structuredOutput).toEqual({ recovered: true });
    }
  });

  it("probe completed receipt can be reconciled (AC4)", async () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    const key = "agent-turn-v1:reconcile-test:0";
    const receipt: AgentTurnReceipt = {
      providerSessionId: key,
      providerTurnId: `turn-${key}`,
      contextDigest: "f".repeat(64),
      structuredOutput: { reconciled: true },
    };
    port.seedReceipt(key, receipt);

    const probe = await effect.probe(key, MIN_SPEC);
    expect(probe.state).toBe("completed");
    if (probe.state === "completed") {
      const reconciled = effect.reconcile(key, probe.receipt);
      expect(reconciled.providerSessionId).toBe(key);
    }
  });

  it("reconcile rejects malformed data (AC6)", () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    expect(() => effect.reconcile("key", {})).toThrow();
    expect(() => effect.reconcile("key", null)).toThrow();
  });

  it("the effect key uses the canonical format", () => {
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);
    const key = effect.effectKey(MIN_SPEC, LOCATION);
    expect(key).toBe("agent-turn-v1:job-123:0");

    const key2 = effect.effectKey(MIN_SPEC, { jobId: "other-job", stepSeq: 2 });
    expect(key2).toBe("agent-turn-v1:other-job:2");
  });

  it("invoke throws for ambiguous turn (engine handles probe after)", async () => {
    class AmbiguousPort extends FakeAgentExecutionPort {
      override async observe(): Promise<
        import("./agent-execution-port.js").AgentTurnObserveResult
      > {
        return { state: "ambiguous", detail: "provider unreachable" };
      }
    }
    await expect(
      createAgentTurnEffect(new AmbiguousPort()).invoke(MIN_SPEC, INVOCATION),
    ).rejects.toThrow("agent turn ambiguous");
  });

  it("invoke throws for failed turn", async () => {
    class FailingPort extends FakeAgentExecutionPort {
      override async observe(): Promise<
        import("./agent-execution-port.js").AgentTurnObserveResult
      > {
        return { state: "failed", detail: "LLM refused" };
      }
    }
    await expect(
      createAgentTurnEffect(new FailingPort()).invoke(MIN_SPEC, INVOCATION),
    ).rejects.toThrow("agent turn failed");
  });
});
