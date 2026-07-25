import { z } from "zod";

// Durable job engine contracts (PKG-101). Single authored source for the
// canonical lifecycle states (contract §7 — no synonyms, nothing missing),
// the effect protocol vocabulary (§12), the /api/jobs/* read models with
// their signal metadata (REQ-027), and the problem types the feature emits.

// --- Canonical states (contract §7) ---

export const JOB_STATUSES = [
  "pending",
  "running",
  "waiting-human",
  "blocked",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];
export const jobStatusSchema = z.enum(JOB_STATUSES);

export const JOB_STEP_STATUSES = [
  "pending",
  "claimed",
  "running",
  "blocked",
  "succeeded",
  "failed",
  "cancelled",
] as const;
export type JobStepStatus = (typeof JOB_STEP_STATUSES)[number];
export const jobStepStatusSchema = z.enum(JOB_STEP_STATUSES);

// --- Effect protocol (contract §12) ---

export const EFFECT_STATES = ["not-started", "completed", "ambiguous"] as const;
export type EffectState = (typeof EFFECT_STATES)[number];
export const effectStateSchema = z.enum(EFFECT_STATES);

// Append-only attempt audit outcomes. `ambiguous` is an outcome, never a
// retry signal; `expired` records a lease lost to a crash.
export const JOB_ATTEMPT_OUTCOMES = [
  "succeeded",
  "failed",
  "ambiguous",
  "expired",
  "cancelled",
] as const;
export type JobAttemptOutcome = (typeof JOB_ATTEMPT_OUTCOMES)[number];
export const jobAttemptOutcomeSchema = z.enum(JOB_ATTEMPT_OUTCOMES);

// The demo job kind that proves lifecycle and restart end to end.
export const SYSTEM_NOOP_KIND = "system.noop-v1";

// The typed, non-destructive recovery for an ambiguous effect (REQ-028):
// a human inspects and reconciles; the engine never retries blind.
export const AMBIGUOUS_EFFECT_RECOVERY_HINT =
  "Inspect the external system and reconcile the effect by its effect key; only requeue the step after reconcile proves the outcome.";

// --- Audit event types ---

export const JOB_EVENT_TYPES = {
  jobCreated: "JobCreated",
  jobStatusChanged: "JobStatusChanged",
  jobStepStatusChanged: "JobStepStatusChanged",
  jobEffectAmbiguous: "JobEffectAmbiguous",
} as const;
export type JobEventType =
  (typeof JOB_EVENT_TYPES)[keyof typeof JOB_EVENT_TYPES];
export const jobEventTypeSchema = z.enum(Object.values(JOB_EVENT_TYPES));

// --- Read models (REQ-027: source + observedAt on every response) ---

// The single honest source label for every jobs signal.
export const JOBS_SIGNAL_SOURCE = "postgres:job-tables";

export const jobSummarySchema = z.object({
  id: z.uuid(),
  kind: z.string().min(1),
  status: jobStatusSchema,
  version: z.number().int().positive(),
  detail: z.string().nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type JobSummary = z.infer<typeof jobSummarySchema>;

export const jobStepViewSchema = z.object({
  id: z.uuid(),
  jobId: z.uuid(),
  seq: z.number().int().nonnegative(),
  kind: z.string().min(1),
  status: jobStepStatusSchema,
  version: z.number().int().positive(),
  effectKey: z.string().min(1),
  effectState: effectStateSchema,
  effectReceipt: z.unknown().nullable(),
  currentAttempt: z.number().int().nonnegative(),
  leaseOwner: z.string().nullable(),
  leaseExpiresAt: z.iso.datetime().nullable(),
  availableAt: z.iso.datetime(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type JobStepView = z.infer<typeof jobStepViewSchema>;

export const jobEventViewSchema = z.object({
  sequence: z.number().int().positive(),
  eventId: z.uuid(),
  jobId: z.uuid(),
  stepId: z.uuid().nullable(),
  eventType: jobEventTypeSchema,
  occurredAt: z.iso.datetime(),
  payload: z.record(z.string(), z.unknown()),
});
export type JobEventView = z.infer<typeof jobEventViewSchema>;

export const jobDetailSchema = jobSummarySchema.extend({
  input: z.unknown(),
  result: z.unknown().nullable(),
  steps: z.array(jobStepViewSchema),
});
export type JobDetail = z.infer<typeof jobDetailSchema>;

const signalMetaSchema = z.object({
  source: z.literal(JOBS_SIGNAL_SOURCE),
  observedAt: z.iso.datetime(),
});

export const listJobsResponseSchema = signalMetaSchema.extend({
  jobs: z.array(jobSummarySchema),
});
export type ListJobsResponse = z.infer<typeof listJobsResponseSchema>;

export const getJobResponseSchema = signalMetaSchema.extend({
  job: jobDetailSchema,
});
export type GetJobResponse = z.infer<typeof getJobResponseSchema>;

export const listJobEventsResponseSchema = signalMetaSchema.extend({
  events: z.array(jobEventViewSchema),
});
export type ListJobEventsResponse = z.infer<typeof listJobEventsResponseSchema>;

// --- Problem types ---

export const JOBS_PROBLEM_TYPES = {
  jobNotFound: "urn:sv-playbook:problem:job-not-found",
  invalidJobId: "urn:sv-playbook:problem:job-invalid-id",
} as const;
export type JobsProblemType =
  (typeof JOBS_PROBLEM_TYPES)[keyof typeof JOBS_PROBLEM_TYPES];
