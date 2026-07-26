import { z } from "zod";
import { taskStatusSchema } from "../../tasks/index.js";
import { jobStatusSchema } from "../../jobs/index.js";

// PKG-304: Delivery read models and UI contracts
// Represents the full pipeline: task → job/attempt → workspace → implementer progress
// → candidate → verify → review → integration → completion
//
// Reuse existing enums (AC5: single source). Defines canonical integration outcome enum
// (contract §7 line 280) for representing fast-forward-only integration results.
// Read-model views layer the delivery lifecycle onto existing job/task/candidate state.

// --- Integration outcome (canonical, contract §7) ---
// Represents the result of fast-forward-only candidate integration.
// PRINCIPLE-011: single source for every fact.

export const INTEGRATION_OUTCOMES = [
  "integrated", // code successfully merged to target
  "already-integrated", // candidate is ancestor of target; idempotent
  "target-moved", // target advanced past candidate; candidate/verify/review needed
  "rejected", // integration rejected; candidate/verify/review needed
  "ambiguous", // effect is ambiguous; human reconciliation required
] as const;
export type IntegrationOutcome = (typeof INTEGRATION_OUTCOMES)[number];
export const integrationOutcomeSchema = z.enum(INTEGRATION_OUTCOMES);

// --- Workspace view ---

export const workspaceViewSchema = z.object({
  id: z.string().min(1),
  taskId: z.uuid(),
  path: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type WorkspaceView = z.infer<typeof workspaceViewSchema>;

// --- Job/Attempt view (implementer running the task) ---

export const jobAttemptViewSchema = z.object({
  jobId: z.uuid(),
  attemptNumber: z.number().int().positive(),
  jobStatus: jobStatusSchema,
  currentAttempt: z.number().int().nonnegative(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime().nullable(),
});
export type JobAttemptView = z.infer<typeof jobAttemptViewSchema>;

// --- Candidate view (snapshot of implementer's work) ---

export const candidateViewSchema = z.object({
  candidateId: z.uuid(),
  taskId: z.uuid(),
  baseSha: z.string().regex(/^[0-9a-f]{40}$/),
  expectedTargetSha: z.string().regex(/^[0-9a-f]{40}$/),
  candidateSha: z.string().regex(/^[0-9a-f]{40}$/),
  diffDigest: z.string().min(1),
  createdAt: z.iso.datetime(),
});
export type CandidateView = z.infer<typeof candidateViewSchema>;

// --- Verification view (candidate verify job) ---

export const verifyViewSchema = z.object({
  verifyJobId: z.uuid().nullable(), // null if not started
  verifyStatus: jobStatusSchema.nullable(),
  verifyStartedAt: z.iso.datetime().nullable(),
  verifyCompletedAt: z.iso.datetime().nullable(),
  verifyOutput: z.unknown().nullable(), // raw provider output (unverified)
  verifyOutputIsAgent: z.boolean(), // true if raw agent assertion vs mechanical receipt
});
export type VerifyView = z.infer<typeof verifyViewSchema>;

// --- Review view (reviewer's judgment) ---

export const reviewViewSchema = z.object({
  reviewId: z.uuid().nullable(), // null if not started
  reviewerRole: z.string().min(1).nullable(), // e.g., "reviewer" (human role)
  reviewVerdict: z
    .enum(["approved", "changes-requested", "rejected"])
    .nullable(), // null if not decided
  reviewReason: z.string().nullable(),
  reviewStartedAt: z.iso.datetime().nullable(),
  reviewCompletedAt: z.iso.datetime().nullable(),
});
export type ReviewView = z.infer<typeof reviewViewSchema>;

// --- Integration view (candidate integration job + outcome) ---

export const integrationViewSchema = z.object({
  integrationJobId: z.uuid().nullable(), // null if not started
  integrationStatus: jobStatusSchema.nullable(), // job execution status
  integrationStartedAt: z.iso.datetime().nullable(),
  integrationCompletedAt: z.iso.datetime().nullable(),
  integrationReceipt: z.unknown().nullable(), // proof of successful FF-only commit
  integrationOutcome: integrationOutcomeSchema.nullable(), // canonical outcome (contract §7)
});
export type IntegrationView = z.infer<typeof integrationViewSchema>;

// --- Completion view (task marked complete) ---

export const completionViewSchema = z.object({
  taskCompletionReceiptId: z.uuid().nullable(), // null if not completed
  taskStatus: taskStatusSchema,
  completedAt: z.iso.datetime().nullable(),
});
export type CompletionView = z.infer<typeof completionViewSchema>;

// --- Full delivery timeline view ---

export const deliveryTimelineSchema = z.object({
  taskId: z.uuid(),
  projectId: z.uuid(),
  taskTitle: z.string().min(1),
  taskStatus: taskStatusSchema,
  workspace: workspaceViewSchema.nullable(),
  currentAttempt: jobAttemptViewSchema.nullable(),
  candidate: candidateViewSchema.nullable(),
  verify: verifyViewSchema,
  review: reviewViewSchema,
  integration: integrationViewSchema,
  completion: completionViewSchema,
  observedAt: z.iso.datetime(),
});
export type DeliveryTimeline = z.infer<typeof deliveryTimelineSchema>;

// --- API response shape (with signal metadata per REQ-027) ---

export const DELIVERY_SIGNAL_SOURCE = "postgres:delivery-tables" as const;

const signalMetaSchema = z.object({
  source: z.literal(DELIVERY_SIGNAL_SOURCE),
  observedAt: z.iso.datetime(),
});

export const getDeliveryTimelineResponseSchema = signalMetaSchema.extend({
  timeline: deliveryTimelineSchema.nullable(), // null if task not in delivery
});
export type GetDeliveryTimelineResponse = z.infer<
  typeof getDeliveryTimelineResponseSchema
>;
