import { describe, expect, it } from "vitest";

import {
  AGENT_TURN_KIND,
  agentTurnReceiptSchema,
} from "@sv-playbook/contracts/agent-execution";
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
import type {
  AgentExecutionPort,
  AgentTurnObserveResult,
} from "./agent-execution-port.js";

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

  // AC4 real-path: the engine stores effectKey from the effect's computeKey,
  // passes it in invocation.effectKey — invoke MUST use that exact key so the
  // marker path matches what probe() reads. This test proves the production
  // path works end to end: compute → invoke (with stored key) → probe (with
  // stored key) → completed.
  it("PKG-109: the receipt carries the real contextDigest from RunSpec (not a placeholder)", async () => {
    // Proves the cross-domain fix: context compiler → RunSpec → adapter →
    // receipt must carry the same digest end to end.
    const port = new FakeAgentExecutionPort();
    const effect = createAgentTurnEffect(port);

    const REAL_DIGEST = "c".repeat(64);
    const spec: RunSpec = {
      project: "digest-test",
      conversation: "digest-conv",
      role: "human-interface",
      contextDigest: REAL_DIGEST,
      providerProfile: "opencode-v1",
      allowedCapabilities: [],
    };

    const receipt = await effect.invoke(effect.prepare(spec), {
      jobId: "job-digest-1",
      stepId: "step-1",
      attempt: 1,
    });

    expect(receipt.contextDigest).toBe(REAL_DIGEST);
    expect(receipt.contextDigest).not.toBe("pending-digest");
    expect(receipt.contextDigest).not.toBe("a".repeat(64));
  });

  it("PKG-103-AC4: invoke uses stored effectKey — probe finds the receipt (real engine path)", async () => {
    // Capturing port that stores receipts on observe (like the real adapter's
    // marker system) so probe can find them after invoke.
    class RecordingPort implements AgentExecutionPort {
      readonly receivedKeys: string[] = [];
      private readonly store = new Map<string, AgentTurnReceipt>();

      async start(_spec: RunSpec, effectKey: string) {
        this.receivedKeys.push(effectKey);
        return { sessionId: effectKey, turnId: `turn-${effectKey}` };
      }

      async observe(
        sessionId: string,
        turnId: string,
      ): Promise<AgentTurnObserveResult> {
        const receipt: AgentTurnReceipt = {
          providerSessionId: sessionId,
          providerTurnId: turnId,
          contextDigest: "a".repeat(64),
          structuredOutput: { completed: true },
        };
        this.store.set(sessionId, receipt);
        return { state: "completed", receipt };
      }

      async cancel(
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _sessionId: string,
      ): Promise<void> {
        /* interface requirement */
      }
      async probe(
        effectKey: string,
        // eslint-disable-next-line @typescript-eslint/no-unused-vars
        _spec: RunSpec,
      ): Promise<
        | { readonly state: "not-started" }
        | { readonly state: "completed"; readonly receipt: AgentTurnReceipt }
        | { readonly state: "ambiguous"; readonly detail: string }
      > {
        const stored = this.store.get(effectKey);
        if (stored) return { state: "completed", receipt: stored };
        return { state: "not-started" };
      }
      reconcile(_effectKey: string, receipt: unknown): AgentTurnReceipt {
        return agentTurnReceiptSchema.parse(receipt);
      }
    }

    const port = new RecordingPort();
    const effect = createAgentTurnEffect(port);

    // Step 1 — engine computes the stored key during createJob
    const storedKey = effect.effectKey(MIN_SPEC, {
      jobId: "job-ac4-real",
      stepSeq: 0,
    });
    expect(storedKey).toBe("agent-turn-v1:job-ac4-real:0");

    // Step 2 — engine passes the stored key in invocation.effectKey
    await effect.invoke(effect.prepare(MIN_SPEC), {
      jobId: "job-ac4-real",
      stepId: "step-uuid",
      attempt: 1,
      effectKey: storedKey,
    });

    // Step 3 — verify invoke passed the STORED key to start(), not a
    // re-computed key from jobId+stepId (the cross-domain bug)
    expect(port.receivedKeys).toContain(storedKey);
    expect(port.receivedKeys).not.toContain(
      "agent-turn-v1:job-ac4-real:step-uuid",
    );

    // Step 4 — probe with the stored key (as the engine does) returns
    // completed because RecordingPort.observe stored the receipt under
    // sessionId (which IS the effectKey)
    const probeResult = await effect.probe(storedKey, MIN_SPEC);
    expect(probeResult.state).toBe("completed");
  });
});
