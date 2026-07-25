import { describe, expect, it } from "vitest";

import {
  AMBIGUOUS_EFFECT_RECOVERY_HINT,
  EFFECT_STATES,
  effectStateSchema,
  getJobResponseSchema,
  JOB_ATTEMPT_OUTCOMES,
  JOB_EVENT_TYPES,
  JOB_STATUSES,
  JOB_STEP_STATUSES,
  jobAttemptOutcomeSchema,
  jobEventViewSchema,
  JOBS_PROBLEM_TYPES,
  JOBS_SIGNAL_SOURCE,
  jobStatusSchema,
  jobStepStatusSchema,
  jobStepViewSchema,
  jobSummarySchema,
  listJobEventsResponseSchema,
  listJobsResponseSchema,
  SYSTEM_NOOP_KIND,
} from "./index.js";

// Contracts for the durable job engine (PKG-101). The canonical lifecycle
// states are exactly the contract §7 sets — no synonyms, nothing missing.

describe("canonical lifecycle states (contract §7)", () => {
  it("Job states are exactly the contract §7 set", () => {
    expect([...JOB_STATUSES]).toEqual([
      "pending",
      "running",
      "waiting-human",
      "blocked",
      "succeeded",
      "failed",
      "cancelled",
    ]);
  });

  it("JobStep states are exactly the contract §7 set", () => {
    expect([...JOB_STEP_STATUSES]).toEqual([
      "pending",
      "claimed",
      "running",
      "blocked",
      "succeeded",
      "failed",
      "cancelled",
    ]);
  });

  it("effect states are exactly not-started | completed | ambiguous", () => {
    expect([...EFFECT_STATES]).toEqual([
      "not-started",
      "completed",
      "ambiguous",
    ]);
  });

  it("attempt outcomes are a closed catalog", () => {
    expect([...JOB_ATTEMPT_OUTCOMES]).toEqual([
      "succeeded",
      "failed",
      "ambiguous",
      "expired",
      "cancelled",
    ]);
  });

  it("status schemas reject synonyms", () => {
    expect(jobStatusSchema.safeParse("queued").success).toBe(false);
    expect(jobStatusSchema.safeParse("done").success).toBe(false);
    expect(jobStepStatusSchema.safeParse("leased").success).toBe(false);
    expect(effectStateSchema.safeParse("unknown").success).toBe(false);
    expect(jobAttemptOutcomeSchema.safeParse("crashed").success).toBe(false);
    expect(jobStatusSchema.safeParse("waiting-human").success).toBe(true);
  });
});

const JOB_ID = "11111111-1111-4111-8111-111111111111";
const STEP_ID = "22222222-2222-4222-8222-222222222222";
const EVENT_ID = "33333333-3333-4333-8333-333333333333";

const SUMMARY = {
  id: JOB_ID,
  kind: SYSTEM_NOOP_KIND,
  status: "running",
  version: 2,
  detail: null,
  createdAt: "2026-07-25T00:00:00.000Z",
  updatedAt: "2026-07-25T00:00:01.000Z",
};

const STEP = {
  id: STEP_ID,
  jobId: JOB_ID,
  seq: 0,
  kind: SYSTEM_NOOP_KIND,
  status: "claimed",
  version: 3,
  effectKey: "system.noop-v1:11111111-1111-4111-8111-111111111111:0",
  effectState: "not-started",
  effectReceipt: null,
  currentAttempt: 1,
  leaseOwner: "worker-1",
  leaseExpiresAt: "2026-07-25T00:01:00.000Z",
  availableAt: "2026-07-25T00:00:00.000Z",
  createdAt: "2026-07-25T00:00:00.000Z",
  updatedAt: "2026-07-25T00:00:01.000Z",
};

const EVENT = {
  sequence: 1,
  eventId: EVENT_ID,
  jobId: JOB_ID,
  stepId: null,
  eventType: JOB_EVENT_TYPES.jobCreated,
  occurredAt: "2026-07-25T00:00:00.000Z",
  payload: { jobId: JOB_ID },
};

describe("read-model schemas", () => {
  it("job summary parses and rejects unknown statuses", () => {
    expect(jobSummarySchema.parse(SUMMARY).kind).toBe(SYSTEM_NOOP_KIND);
    expect(
      jobSummarySchema.safeParse({ ...SUMMARY, status: "queued" }).success,
    ).toBe(false);
  });

  it("job step view carries the effect triple (key, state, receipt)", () => {
    const parsed = jobStepViewSchema.parse(STEP);
    expect(parsed.effectKey).toContain("system.noop-v1:");
    expect(parsed.effectState).toBe("not-started");
    expect(parsed.leaseOwner).toBe("worker-1");
  });

  it("job event view parses an append-only audit row", () => {
    expect(jobEventViewSchema.parse(EVENT).sequence).toBe(1);
  });

  it("every response declares source and observedAt (REQ-027)", () => {
    const list = listJobsResponseSchema.parse({
      source: JOBS_SIGNAL_SOURCE,
      observedAt: "2026-07-25T00:00:02.000Z",
      jobs: [SUMMARY],
    });
    expect(list.source).toBe(JOBS_SIGNAL_SOURCE);

    const detail = getJobResponseSchema.parse({
      source: JOBS_SIGNAL_SOURCE,
      observedAt: "2026-07-25T00:00:02.000Z",
      job: { ...SUMMARY, input: { note: "demo" }, result: null, steps: [STEP] },
    });
    expect(detail.job.steps).toHaveLength(1);

    const events = listJobEventsResponseSchema.parse({
      source: JOBS_SIGNAL_SOURCE,
      observedAt: "2026-07-25T00:00:02.000Z",
      events: [EVENT],
    });
    expect(events.events[0]!.eventType).toBe("JobCreated");

    // A response without source/observedAt is not a valid jobs signal.
    expect(listJobsResponseSchema.safeParse({ jobs: [] }).success).toBe(false);
  });
});

describe("problem types and recovery", () => {
  it("problem type URNs are stable", () => {
    expect(JOBS_PROBLEM_TYPES.jobNotFound).toBe(
      "urn:sv-playbook:problem:job-not-found",
    );
    expect(JOBS_PROBLEM_TYPES.invalidJobId).toBe(
      "urn:sv-playbook:problem:job-invalid-id",
    );
  });

  it("an ambiguous effect carries a typed, non-destructive recovery hint", () => {
    expect(AMBIGUOUS_EFFECT_RECOVERY_HINT).toContain("reconcile");
    expect(AMBIGUOUS_EFFECT_RECOVERY_HINT).not.toContain("force");
  });

  it("the event type catalog covers job, step and effect lifecycle", () => {
    expect(Object.values(JOB_EVENT_TYPES)).toEqual([
      "JobCreated",
      "JobStatusChanged",
      "JobStepStatusChanged",
      "JobEffectAmbiguous",
    ]);
  });
});
