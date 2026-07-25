import { agentTurnReceiptSchema } from "@sv-playbook/contracts/agent-execution";
import type {
  AgentTurnReceipt,
  RunSpec,
} from "@sv-playbook/contracts/agent-execution";
import type { EffectProbeResult } from "../jobs/index.js";

import type {
  AgentExecutionPort,
  AgentTurnObserveResult,
} from "./agent-execution-port.js";

export class FakeAgentExecutionPort implements AgentExecutionPort {
  private readonly completed = new Map<string, AgentTurnReceipt>();

  seedReceipt(effectKey: string, receipt: AgentTurnReceipt): void {
    this.completed.set(effectKey, receipt);
  }

  clear(): void {
    this.completed.clear();
  }

  async start(
    _spec: RunSpec,
    effectKey: string,
  ): Promise<{ sessionId: string; turnId: string }> {
    void _spec;
    return { sessionId: effectKey, turnId: `turn-${effectKey}` };
  }

  async observe(
    sessionId: string,
    turnId: string,
  ): Promise<AgentTurnObserveResult> {
    return {
      state: "completed",
      receipt: {
        providerSessionId: sessionId,
        providerTurnId: turnId,
        contextDigest: "a".repeat(64),
        structuredOutput: { echoed: true },
      },
    };
  }

  async cancel(_sessionId: string): Promise<void> {
    void _sessionId;
  }

  async probe(
    effectKey: string,
    _spec: RunSpec,
  ): Promise<EffectProbeResult<AgentTurnReceipt>> {
    void _spec;
    const stored = this.completed.get(effectKey);
    if (stored) {
      return { state: "completed", receipt: stored };
    }
    return { state: "not-started" };
  }

  reconcile(effectKey: string, receipt: unknown): AgentTurnReceipt {
    return agentTurnReceiptSchema.parse(receipt);
  }
}
