import {
  AGENT_TURN_KIND,
  agentTurnReceiptSchema,
  runSpecSchema,
} from "@sv-playbook/contracts/agent-execution";
import type {
  AgentTurnReceipt,
  RunSpec,
} from "@sv-playbook/contracts/agent-execution";
import type { EffectDefinition } from "../jobs/index.js";
import type { AgentExecutionPort } from "./agent-execution-port.js";

export const AGENT_TURN_RETRY = { maxAttempts: 3, backoffMs: 5_000 } as const;
export const AGENT_TURN_TIMEOUT_MS = 600_000;

export function computeAgentTurnEffectKey(
  jobId: string,
  stepSeq: number,
): string {
  return `${AGENT_TURN_KIND}:${jobId}:${stepSeq}`;
}

export function createAgentTurnEffect(
  port: AgentExecutionPort,
): EffectDefinition<RunSpec, AgentTurnReceipt> {
  return {
    kind: AGENT_TURN_KIND,
    inputSchema: runSpecSchema,
    receiptSchema: agentTurnReceiptSchema,
    retry: AGENT_TURN_RETRY,
    timeoutMs: AGENT_TURN_TIMEOUT_MS,
    effectKey: (input, location) =>
      computeAgentTurnEffectKey(location.jobId, location.stepSeq),
    prepare: (input) => runSpecSchema.parse(input),
    invoke: async (input, invocation) => {
      // Use the stored effectKey the engine passes via the authorized seam.
      // Fall back to a derived key when effectKey is absent (backward compat
      // for tests that construct EffectInvocation directly without the seam).
      const effectKey =
        invocation.effectKey ??
        `${AGENT_TURN_KIND}:${invocation.jobId}:${invocation.stepId}`;
      const handle = await port.start(input, effectKey);
      const result = await port.observe(handle.sessionId, handle.turnId);
      if (result.state === "completed") return result.receipt;
      if (result.state === "ambiguous") {
        throw new Error(`agent turn ambiguous: ${result.detail}`);
      }
      throw new Error(`agent turn failed: ${result.detail}`);
    },
    probe: async (effectKey, input) => port.probe(effectKey, input),
    reconcile: (effectKey, receipt) => port.reconcile(effectKey, receipt),
  };
}
