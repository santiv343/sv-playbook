import { describe, expect, it } from "vitest";

import type { AgentExecutionPort } from "./agent-execution-port.js";
import { FakeAgentExecutionPort } from "./fake-adapter.js";
import type {
  RunSpec,
  AgentTurnReceipt,
} from "@sv-playbook/contracts/agent-execution";

const MIN_SPEC: RunSpec = {
  project: "proj-1",
  conversation: "conv-1",
  role: "implementer",
  contextDigest: "a".repeat(64),
  providerProfile: "opencode-v1",
  allowedCapabilities: [],
};

function contractTests(
  createPort: () => AgentExecutionPort,
  label: string,
): void {
  describe(`${label} — AgentExecutionPort contract`, () => {
    it(`${label}: PKG-103-AC1 satisfies the AgentExecutionPort interface`, () => {
      const port = createPort();
      expect(port).toBeDefined();
      expect(typeof port.start).toBe("function");
      expect(typeof port.observe).toBe("function");
      expect(typeof port.cancel).toBe("function");
      expect(typeof port.probe).toBe("function");
      expect(typeof port.reconcile).toBe("function");
    });

    it(`${label}: PKG-103-AC2 receipt carries provider session/turn/context digest`, async () => {
      const port = createPort();
      const effectKey = "test-effect-key";
      const handle = await port.start(MIN_SPEC, effectKey);
      const result = await port.observe(handle.sessionId, handle.turnId);

      expect(result.state).toBe("completed");
      if (result.state === "completed") {
        expect(result.receipt.providerSessionId).toBeTruthy();
        expect(result.receipt.providerTurnId).toBeTruthy();
        expect(result.receipt.contextDigest).toBeTruthy();
      }
    });

    // AC3: cancel is callable and idempotent on the port interface. The
    // adapter-level guarantee varies by implementation:
    //   - FakeAdapter: no-op (no process to kill), proves the interface contract
    //   - OpenCodeAdapter: sends AbortController.signal, removes from tracker;
    //     process-group termination on Windows is a v1 limitation (documented
    //     residual in the receipt). Full kill-tree guarantee is deferred.
    it(`${label}: PKG-103-AC3 cancel is callable and idempotent`, async () => {
      const port = createPort();
      const handle = await port.start(MIN_SPEC, "cancel-test");
      await expect(port.cancel(handle.sessionId)).resolves.toBeUndefined();
      // Second cancel must not throw (idempotent)
      await expect(port.cancel(handle.sessionId)).resolves.toBeUndefined();
    });

    it(`${label}: PKG-103-AC5 unknown effectKey returns not-started, never success`, async () => {
      const port = createPort();
      const probe = await port.probe("nonexistent-key-" + Date.now(), MIN_SPEC);
      expect(probe.state).not.toBe("completed");
      expect(["not-started", "ambiguous"]).toContain(probe.state);
    });

    it(`${label}: PKG-103-AC6 reconcile validates receipt schema, rejecting bad data`, () => {
      const port = createPort();
      const valid: AgentTurnReceipt = {
        providerSessionId: "ses_test",
        providerTurnId: "turn_test",
        contextDigest: "a".repeat(64),
        structuredOutput: { ok: true },
      };
      expect(() => port.reconcile("key", valid)).not.toThrow();
      expect(() => port.reconcile("key", {})).toThrow();
      expect(() => port.reconcile("key", { providerSessionId: "" })).toThrow();
    });
  });
}

contractTests(() => new FakeAgentExecutionPort(), "FakeAdapter");
