import { z } from "zod";

// ─── Plan decision contracts (PKG-203, contract §14/§4) ─────────────────
// Human decision on the plan bundle (planned + refuted artifact, still
// fresh against the CURRENT active intent — AC1). Three HumanProposal
// kinds, all human-required: accept-plan-v1, reject-plan-v1, amend-plan-v1.

const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);

// expectedVersion/expectedDigest are the CAS anchor (contract §4/§10): the
// human confirms the EXACT current intent version/digest the refuted
// artifact was built against. A stale intent blocks confirmation (AC1).
const decisionBaseInputSchema = z.object({
  projectId: z.uuid(),
  refutedArtifactId: z.uuid(),
  expectedVersion: z.number().int().positive(),
  expectedDigest: digestSchema,
});

export const acceptPlanInputSchema = decisionBaseInputSchema.strict();
export type AcceptPlanInput = z.infer<typeof acceptPlanInputSchema>;

export const rejectPlanInputSchema = decisionBaseInputSchema
  .extend({ reason: z.string().min(1) })
  .strict();
export type RejectPlanInput = z.infer<typeof rejectPlanInputSchema>;

export const amendPlanInputSchema = decisionBaseInputSchema
  .extend({ amendmentReason: z.string().min(1) })
  .strict();
export type AmendPlanInput = z.infer<typeof amendPlanInputSchema>;

export const acceptPlanOutputSchema = z
  .object({
    decidedArtifactId: z.uuid(),
    sprintId: z.uuid(),
    taskIds: z.array(z.uuid()),
  })
  .strict();
export type AcceptPlanOutput = z.infer<typeof acceptPlanOutputSchema>;

export const rejectPlanOutputSchema = z
  .object({ decidedArtifactId: z.uuid() })
  .strict();
export type RejectPlanOutput = z.infer<typeof rejectPlanOutputSchema>;

export const amendPlanOutputSchema = z
  .object({
    decidedArtifactId: z.uuid(),
    // Signals the frontend it may re-trigger requestPlanning (PKG-201) —
    // this package does not implement a second planner loop (out of scope).
    canRetriggerPlanning: z.literal(true),
  })
  .strict();
export type AmendPlanOutput = z.infer<typeof amendPlanOutputSchema>;

export const PLANNING_DECISION_OPERATION_IDS = {
  acceptPlan: "planning.decision.accept-plan-v1",
  rejectPlan: "planning.decision.reject-plan-v1",
  amendPlan: "planning.decision.amend-plan-v1",
} as const;

export const DECISION_EVENT_TYPES = {
  planAccepted: "planning.decision.plan-accepted",
  planRejected: "planning.decision.plan-rejected",
} as const;

export const DECISION_PROBLEM_TYPES = {
  stalePlan: "urn:sv-playbook:problem:plan-decision-stale",
  dependencyGraphInvalid:
    "urn:sv-playbook:problem:plan-decision-dependency-graph-invalid",
} as const;

export const STALE_PLAN_RECOVERY_HINT =
  "Intent changed since this plan bundle was produced. Request a new " +
  "planning cycle against the current intent version/digest.";
