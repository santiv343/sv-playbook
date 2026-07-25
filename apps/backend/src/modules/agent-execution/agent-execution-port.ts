import type { EffectProbeResult } from "../jobs/index.js";
import type {
  AgentTurnReceipt,
  RunSpec,
} from "@sv-playbook/contracts/agent-execution";

export type AgentTurnObserveResult =
  | { readonly state: "completed"; readonly receipt: AgentTurnReceipt }
  | { readonly state: "failed"; readonly detail: string }
  | { readonly state: "ambiguous"; readonly detail: string };

export interface AgentExecutionPort {
  start(
    spec: RunSpec,
    effectKey: string,
  ): Promise<{ sessionId: string; turnId: string }>;
  observe(sessionId: string, turnId: string): Promise<AgentTurnObserveResult>;
  cancel(sessionId: string): Promise<void>;
  probe(
    effectKey: string,
    spec: RunSpec,
  ): Promise<EffectProbeResult<AgentTurnReceipt>>;
  reconcile(effectKey: string, receipt: unknown): AgentTurnReceipt;
}
