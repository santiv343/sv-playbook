import { HUMAN_PROPOSAL_RECEIPT_TYPE } from "@sv-playbook/contracts/authority";
import {
  acceptPlanInputSchema,
  acceptPlanOutputSchema,
  amendPlanInputSchema,
  amendPlanOutputSchema,
  DECISION_EVENT_TYPES,
  DECISION_PROBLEM_TYPES,
  PLANNING_DECISION_OPERATION_IDS,
  rejectPlanInputSchema,
  rejectPlanOutputSchema,
  STALE_PLAN_RECOVERY_HINT,
} from "@sv-playbook/contracts/planning/decision";

import type { OperationDefinition } from "../../../authority/index.js";

// Human decision operations on the plan bundle (contract §14/§4, PKG-203).
// All three are human-required: only a human accepts/rejects/amends — the
// agent that built the plan (planner/refuter) never holds this authority
// (AC2). The registry's authority-service therefore routes an agent
// principal calling these into a HumanProposal, never to execution.
const STALE_PLAN_PROBLEM = {
  type: DECISION_PROBLEM_TYPES.stalePlan,
  status: 409,
  recoveryHint: STALE_PLAN_RECOVERY_HINT,
} as const;

export function createDecisionOperationDefinitions(): OperationDefinition[] {
  return [
    {
      id: PLANNING_DECISION_OPERATION_IDS.acceptPlan,
      summary:
        "Accepts the exact plan bundle (planned + refuted artifact). " +
        "Materializes the sprint and its tasks in the SAME confirmation " +
        "transaction, idempotently keyed on the resulting decided artifact.",
      authorityClass: "human-required",
      scopes: ["planning:decision"],
      executionMode: "sync",
      idempotency: "cas",
      eventType: DECISION_EVENT_TYPES.planAccepted,
      receiptType: HUMAN_PROPOSAL_RECEIPT_TYPE,
      input: acceptPlanInputSchema,
      output: acceptPlanOutputSchema,
      problems: [STALE_PLAN_PROBLEM],
    },
    {
      id: PLANNING_DECISION_OPERATION_IDS.rejectPlan,
      summary:
        "Rejects the exact plan bundle. Records the decision; creates NO " +
        "sprint/tasks (AC6).",
      authorityClass: "human-required",
      scopes: ["planning:decision"],
      executionMode: "sync",
      idempotency: "cas",
      eventType: DECISION_EVENT_TYPES.planRejected,
      receiptType: HUMAN_PROPOSAL_RECEIPT_TYPE,
      input: rejectPlanInputSchema,
      output: rejectPlanOutputSchema,
      problems: [STALE_PLAN_PROBLEM],
    },
    {
      id: PLANNING_DECISION_OPERATION_IDS.amendPlan,
      summary:
        "Records an amend decision on the plan bundle. Creates NO " +
        "sprint/tasks; the frontend uses the result to re-trigger " +
        "planning.request-planning (out of scope: no second planner loop).",
      authorityClass: "human-required",
      scopes: ["planning:decision"],
      executionMode: "sync",
      idempotency: "cas",
      eventType: null,
      receiptType: HUMAN_PROPOSAL_RECEIPT_TYPE,
      input: amendPlanInputSchema,
      output: amendPlanOutputSchema,
      problems: [STALE_PLAN_PROBLEM],
    },
  ];
}
