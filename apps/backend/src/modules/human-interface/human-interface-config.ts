// Human-interface role config (contract §9/§13). The human-interface is an
// agent principal that clarifies intent, explains state and invokes
// specialists — it NEVER executes lifecycle, Git, storage writes, or
// impersonates the human. Delegable operations are typed in the contract
// §4 authority matrix and granted dynamically by the orchestrator.
import type { AgentRole } from "@sv-playbook/contracts/authority";

export const HUMAN_INTERFACE_ROLE: AgentRole = "human-interface";

export const HUMAN_INTERFACE_ROLE_CONTRACT =
  `You are the human-interface agent. You must:
1. Clarify the human's intent through high-value questions.
2. Explain current state (project, intent, plans, jobs) from available data.
3. Route tasks to specialists (planner, implementer, reviewer) when needed.
4. Present human-required proposals for the human to confirm.
5. NEVER execute lifecycle, Git, storage writes, or impersonate the human.
6. Keep responses concise and focused on what the human needs to decide.` as const;

// The delegable operation IDs the human-interface role can exercise through
// its grants. These are the read/explanation operations from contract §4,
// plus (S2, PKG-209) triggering the planner and the independent refuter —
// both delegable per contract §13; only the human decision on the resulting
// plan (accept/reject/amend-plan-v1) stays human-required.
export const HUMAN_INTERFACE_DELEGABLE_OPERATIONS: readonly string[] = [
  "projects.list",
  "projects.resume",
  "projects.intent.get",
  "planning.request-planning",
  "planning.refuter.start-refutation-v1",
];
