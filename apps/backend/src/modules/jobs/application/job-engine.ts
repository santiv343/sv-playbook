import {
  AMBIGUOUS_EFFECT_RECOVERY_HINT,
  JOB_EVENT_TYPES,
  type EffectState,
  type JobStatus,
  type JobStepStatus,
  type JobAttemptOutcome,
  type JobEventType,
} from "@sv-playbook/contracts/jobs";

import { TERMINAL_JOB_STATUSES } from "../domain/job-lifecycle.js";
import type { EffectDefinition, EffectRegistry } from "./effect-registry.js";

// Job engine (PKG-101, contract §12): the single application service owning
// the durable job lifecycle — create, claim (CAS + lease), execute the
// effect protocol, heartbeat, expiry sweep and cancellation. It depends on
// the repository and mutation-runner ports only; Postgres, the effect
// adapters and HTTP are adapters on either side.
//
// The effect protocol (REQ-011):
// - a FIRST attempt invokes directly; a RETRIED attempt (attempt > 1)
//   probes first, because a previous attempt may have committed externally;
// - a failed/ timed-out invoke is always probed before any decision:
//   completed → adopt the receipt (never re-invoke, AC5); ambiguous → the
//   step and job BLOCK with a typed recovery hint (never retried, AC4);
//   not-started → retry with backoff while attempts remain, else fail;
// - a completed effect is never invoked again: the effect key is unique in
//   storage and the probe-first recovery adopts the stored/external receipt.

// Opaque at this layer: the Postgres adapter narrows it to its Kysely
// transaction (contract §3: no Kysely import in application).
export type JobsExecutor = unknown;

export interface JobRecord {
  readonly id: string;
  readonly kind: string;
  readonly status: JobStatus;
  readonly version: number;
  readonly input: unknown;
  readonly result: unknown;
  readonly detail: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface JobStepRecord {
  readonly id: string;
  readonly jobId: string;
  readonly seq: number;
  readonly kind: string;
  readonly status: JobStepStatus;
  readonly version: number;
  readonly input: unknown;
  readonly effectKey: string;
  readonly effectState: EffectState;
  readonly effectReceipt: unknown;
  readonly currentAttempt: number;
  readonly leaseOwner: string | null;
  readonly leaseExpiresAt: Date | null;
  readonly attemptStartedAt: Date | null;
  readonly availableAt: Date;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface JobEventRecord {
  readonly sequence: number;
  readonly eventId: string;
  readonly jobId: string;
  readonly stepId: string | null;
  readonly eventType: JobEventType;
  readonly occurredAt: Date;
  readonly payload: Record<string, unknown>;
}

export interface JobStepPatch {
  readonly leaseOwner?: string | null;
  readonly leaseExpiresAt?: Date | null;
  readonly attemptStartedAt?: Date | null;
  readonly availableAt?: Date;
  readonly effectState?: EffectState;
  readonly effectReceipt?: unknown;
  readonly incrementAttempt?: boolean;
}

export interface JobsRepository {
  insertJob(exec: JobsExecutor, job: JobRecord): Promise<void>;
  insertStep(exec: JobsExecutor, step: JobStepRecord): Promise<void>;
  insertEvent(
    exec: JobsExecutor,
    event: {
      jobId: string;
      stepId: string | null;
      eventType: JobEventType;
      payload: Record<string, unknown>;
    },
  ): Promise<JobEventRecord>;
  insertAttempt(
    exec: JobsExecutor,
    attempt: {
      stepId: string;
      attempt: number;
      workerId: string;
      startedAt: Date;
      finishedAt: Date;
      outcome: JobAttemptOutcome;
      detail: string | null;
    },
  ): Promise<void>;
  insertAppEvent(
    exec: JobsExecutor,
    event: { eventType: string; payload: Record<string, unknown> },
  ): Promise<void>;
  transitionJob(
    exec: JobsExecutor,
    input: {
      jobId: string;
      expectedVersion: number;
      expectedStatus: readonly JobStatus[];
      to: JobStatus;
      patch?: { result?: unknown; detail?: string | null } | undefined;
    },
  ): Promise<JobRecord | null>;
  transitionStep(
    exec: JobsExecutor,
    input: {
      stepId: string;
      expectedVersion: number;
      expectedStatus: readonly JobStepStatus[];
      to: JobStepStatus;
      patch?: JobStepPatch | undefined;
    },
  ): Promise<JobStepRecord | null>;
  heartbeat(
    exec: JobsExecutor,
    input: { stepId: string; workerId: string; leaseExpiresAt: Date },
  ): Promise<boolean>;
  lockNextClaimableStep(
    exec: JobsExecutor,
    now: Date,
  ): Promise<JobStepRecord | null>;
  lockExpiredLeasedSteps(
    exec: JobsExecutor,
    now: Date,
  ): Promise<JobStepRecord[]>;
  getJob(jobId: string, exec?: JobsExecutor): Promise<JobRecord | null>;
  getStep(stepId: string, exec?: JobsExecutor): Promise<JobStepRecord | null>;
  listStepsByJob(jobId: string, exec?: JobsExecutor): Promise<JobStepRecord[]>;
  listEventsByJob(
    jobId: string,
    limit: number,
    exec?: JobsExecutor,
  ): Promise<JobEventRecord[]>;
  listJobs(limit: number): Promise<JobRecord[]>;
}

export interface JobsMutationRunner {
  run<T>(mutate: (exec: JobsExecutor) => Promise<T>): Promise<T>;
}

export interface JobWithSteps {
  readonly job: JobRecord;
  readonly steps: JobStepRecord[];
}

export interface ClaimedStep {
  readonly job: JobRecord;
  readonly step: JobStepRecord;
  readonly leaseMs: number;
}

export type CreateJobResult =
  | { readonly ok: true; readonly job: JobRecord }
  | { readonly ok: false; readonly reason: "no-steps" }
  | {
      readonly ok: false;
      readonly reason: "unknown-effect-kind";
      readonly kind: string;
    }
  | {
      readonly ok: false;
      readonly reason: "invalid-input";
      readonly kind: string;
      readonly detail: string;
    };

export type CancelJobResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "not-found" }
  | {
      readonly ok: false;
      readonly reason: "already-terminal";
      readonly status: JobStatus;
    };

export type StepExecutionOutcome =
  | { readonly outcome: "succeeded" }
  | { readonly outcome: "failed"; readonly detail: string }
  | { readonly outcome: "blocked"; readonly detail: string }
  | { readonly outcome: "rescheduled" }
  | { readonly outcome: "cancelled" }
  | { readonly outcome: "expired" };

export interface JobEngine {
  createJob(input: {
    kind: string;
    input: unknown;
    steps: ReadonlyArray<{ kind: string; input: unknown }>;
  }): Promise<CreateJobResult>;
  getJob(jobId: string): Promise<JobRecord | null>;
  getJobWithSteps(jobId: string): Promise<JobWithSteps | null>;
  listJobs(limit?: number): Promise<JobRecord[]>;
  listJobEvents(jobId: string): Promise<JobEventRecord[]>;
  claimNextStep(workerId: string, leaseMs: number): Promise<ClaimedStep | null>;
  executeClaimedStep(
    workerId: string,
    claimed: ClaimedStep,
  ): Promise<StepExecutionOutcome>;
  heartbeatStep(
    workerId: string,
    stepId: string,
    leaseMs: number,
  ): Promise<boolean>;
  recoverExpiredLeases(): Promise<number>;
  cancelJob(jobId: string): Promise<CancelJobResult>;
}

export interface JobEngineDeps {
  readonly repository: JobsRepository;
  readonly runner: JobsMutationRunner;
  readonly registry: EffectRegistry;
  readonly now?: () => Date;
}

const LIST_EVENTS_LIMIT = 1_000;
const LIST_JOBS_LIMIT = 100;

type EffectResolution =
  | { readonly kind: "completed"; readonly receipt: unknown }
  | { readonly kind: "ambiguous"; readonly detail: string }
  | { readonly kind: "failed"; readonly detail: string };

function errorDetail(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.length > 500 ? `${message.slice(0, 500)}…` : message;
}

// Abandons the invoke promise safely on timeout: the loser keeps running in
// the background (its external effect is exactly what the retry probes for)
// but never rejects unhandled.
async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`effect invoke timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    timer.unref();
  });
  promise.catch(() => {});
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function createJobEngine(deps: JobEngineDeps): JobEngine {
  const { repository, runner, registry } = deps;
  const now = () => deps.now?.() ?? new Date();

  async function createJob(input: {
    kind: string;
    input: unknown;
    steps: ReadonlyArray<{ kind: string; input: unknown }>;
  }): Promise<CreateJobResult> {
    if (input.steps.length === 0) {
      return { ok: false, reason: "no-steps" };
    }
    const jobId = crypto.randomUUID();
    const timestamp = now();
    const prepared: Array<{ effect: EffectDefinition; input: unknown }> = [];
    for (const step of input.steps) {
      const effect = registry.get(step.kind);
      if (!effect) {
        return { ok: false, reason: "unknown-effect-kind", kind: step.kind };
      }
      try {
        prepared.push({ effect, input: effect.prepare(step.input) });
      } catch (error) {
        return {
          ok: false,
          reason: "invalid-input",
          kind: step.kind,
          detail: errorDetail(error),
        };
      }
    }

    const job: JobRecord = {
      id: jobId,
      kind: input.kind,
      status: "pending",
      version: 1,
      input: input.input,
      result: null,
      detail: null,
      createdAt: timestamp,
      updatedAt: timestamp,
    };

    await runner.run(async (trx) => {
      await repository.insertJob(trx, job);
      for (const [seq, step] of prepared.entries()) {
        const record: JobStepRecord = {
          id: crypto.randomUUID(),
          jobId,
          seq,
          kind: input.steps[seq]!.kind,
          status: "pending",
          version: 1,
          input: step.input,
          effectKey: step.effect.effectKey(step.input, {
            jobId,
            stepSeq: seq,
          }),
          effectState: "not-started",
          effectReceipt: null,
          currentAttempt: 0,
          leaseOwner: null,
          leaseExpiresAt: null,
          attemptStartedAt: null,
          availableAt: timestamp,
          createdAt: timestamp,
          updatedAt: timestamp,
        };
        await repository.insertStep(trx, record);
      }
      await repository.insertEvent(trx, {
        jobId,
        stepId: null,
        eventType: JOB_EVENT_TYPES.jobCreated,
        payload: { jobId, kind: input.kind },
      });
      await repository.insertAppEvent(trx, {
        eventType: JOB_EVENT_TYPES.jobCreated,
        payload: { jobId, kind: input.kind },
      });
    });
    return { ok: true, job };
  }

  async function getJob(jobId: string): Promise<JobRecord | null> {
    return repository.getJob(jobId);
  }

  async function getJobWithSteps(jobId: string): Promise<JobWithSteps | null> {
    const job = await repository.getJob(jobId);
    if (!job) return null;
    return { job, steps: await repository.listStepsByJob(jobId) };
  }

  async function listJobs(limit = LIST_JOBS_LIMIT): Promise<JobRecord[]> {
    return repository.listJobs(limit);
  }

  async function listJobEvents(jobId: string): Promise<JobEventRecord[]> {
    return repository.listEventsByJob(jobId, LIST_EVENTS_LIMIT);
  }

  async function transitionJobWithEvents(
    trx: JobsExecutor,
    input: {
      job: JobRecord;
      to: JobStatus;
      patch?: { result?: unknown; detail?: string | null };
      extraPayload?: Record<string, unknown>;
    },
  ): Promise<JobRecord | null> {
    const moved = await repository.transitionJob(trx, {
      jobId: input.job.id,
      expectedVersion: input.job.version,
      expectedStatus: [input.job.status],
      to: input.to,
      patch: input.patch,
    });
    if (!moved) return null;
    const payload: Record<string, unknown> = {
      jobId: input.job.id,
      from: input.job.status,
      to: input.to,
      ...input.extraPayload,
    };
    await repository.insertEvent(trx, {
      jobId: input.job.id,
      stepId: null,
      eventType: JOB_EVENT_TYPES.jobStatusChanged,
      payload,
    });
    await repository.insertAppEvent(trx, {
      eventType: JOB_EVENT_TYPES.jobStatusChanged,
      payload,
    });
    return moved;
  }

  async function claimNextStep(
    workerId: string,
    leaseMs: number,
  ): Promise<ClaimedStep | null> {
    return runner.run(async (trx) => {
      const claimedAt = now();
      const candidate = await repository.lockNextClaimableStep(trx, claimedAt);
      if (!candidate) return null;
      const step = await repository.transitionStep(trx, {
        stepId: candidate.id,
        expectedVersion: candidate.version,
        expectedStatus: ["pending"],
        to: "claimed",
        patch: {
          leaseOwner: workerId,
          leaseExpiresAt: new Date(claimedAt.getTime() + leaseMs),
          attemptStartedAt: claimedAt,
          incrementAttempt: true,
        },
      });
      // SKIP LOCKED makes this near-impossible; a lost race is typed, never
      // silently double-claimed.
      if (!step) return null;
      await repository.insertEvent(trx, {
        jobId: candidate.jobId,
        stepId: step.id,
        eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
        payload: {
          jobId: candidate.jobId,
          stepId: step.id,
          from: "pending",
          to: "claimed",
          workerId,
          attempt: step.currentAttempt,
        },
      });
      let job = (await repository.getJob(candidate.jobId, trx))!;
      if (job.status === "pending") {
        const moved = await transitionJobWithEvents(trx, {
          job,
          to: "running",
        });
        job = moved ?? (await repository.getJob(candidate.jobId, trx))!;
      }
      return { job, step, leaseMs };
    });
  }

  // The effect protocol, run OUTSIDE any transaction (external calls never
  // hold DB locks). Attempt > 1 probes first: a previous attempt may have
  // committed externally before crashing (AC5).
  async function runEffectProtocol(
    effect: EffectDefinition,
    step: JobStepRecord,
    input: unknown,
    invocation: {
      jobId: string;
      stepId: string;
      attempt: number;
      effectKey?: string;
    },
  ): Promise<EffectResolution> {
    if (invocation.attempt > 1) {
      const probe = await effect.probe(step.effectKey, input);
      if (probe.state === "completed") {
        return {
          kind: "completed",
          receipt: effect.reconcile(step.effectKey, probe.receipt),
        };
      }
      if (probe.state === "ambiguous") {
        return { kind: "ambiguous", detail: probe.detail };
      }
    }
    try {
      const receipt = await withTimeout(
        effect.invoke(input, invocation),
        effect.timeoutMs,
      );
      // The receipt is validated even on the happy path: an effect must
      // never persist a receipt its own schema rejects.
      return {
        kind: "completed",
        receipt: effect.reconcile(step.effectKey, receipt),
      };
    } catch (error) {
      // The failure boundary: never retry blind — ask the external system
      // what actually happened before deciding.
      const probe = await effect.probe(step.effectKey, input);
      if (probe.state === "completed") {
        return {
          kind: "completed",
          receipt: effect.reconcile(step.effectKey, probe.receipt),
        };
      }
      if (probe.state === "ambiguous") {
        return { kind: "ambiguous", detail: probe.detail };
      }
      return { kind: "failed", detail: errorDetail(error) };
    }
  }

  // The completion CAS lost: the step moved while the effect ran. A cancel
  // wins over any outcome (never fabricate success on a cancelled step); a
  // lease loss means another attempt owns the step now.
  async function resolveInterruptedExecution(
    step: JobStepRecord,
    workerId: string,
  ): Promise<StepExecutionOutcome> {
    const fresh = await repository.getStep(step.id);
    if (fresh?.status === "cancelled") {
      await runner.run(async (trx) => {
        await repository.insertAttempt(trx, {
          stepId: step.id,
          attempt: step.currentAttempt,
          workerId,
          startedAt: step.attemptStartedAt ?? step.updatedAt,
          finishedAt: now(),
          outcome: "cancelled",
          detail: "job cancelled while the attempt was in flight",
        });
      });
      return { outcome: "cancelled" };
    }
    return { outcome: "expired" };
  }

  async function finalizeSuccess(
    job: JobRecord,
    step: JobStepRecord,
    receipt: unknown,
    workerId: string,
  ): Promise<StepExecutionOutcome> {
    const finished = await runner.run(async (trx) => {
      const done = await repository.transitionStep(trx, {
        stepId: step.id,
        expectedVersion: step.version,
        expectedStatus: ["running"],
        to: "succeeded",
        patch: {
          effectState: "completed",
          effectReceipt: receipt,
          leaseOwner: null,
          leaseExpiresAt: null,
          attemptStartedAt: null,
        },
      });
      if (!done) return null;
      await repository.insertAttempt(trx, {
        stepId: step.id,
        attempt: step.currentAttempt,
        workerId,
        startedAt: step.attemptStartedAt ?? step.updatedAt,
        finishedAt: now(),
        outcome: "succeeded",
        detail: null,
      });
      await repository.insertEvent(trx, {
        jobId: job.id,
        stepId: step.id,
        eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
        payload: {
          jobId: job.id,
          stepId: step.id,
          from: "running",
          to: "succeeded",
        },
      });
      const steps = await repository.listStepsByJob(job.id, trx);
      if (steps.every((sibling) => sibling.status === "succeeded")) {
        const freshJob = (await repository.getJob(job.id, trx))!;
        await transitionJobWithEvents(trx, {
          job: freshJob,
          to: "succeeded",
          patch: {
            result: steps.map((sibling) => sibling.effectReceipt),
            detail: null,
          },
        });
      }
      return done;
    });
    if (!finished) {
      return resolveInterruptedExecution(step, workerId);
    }
    return { outcome: "succeeded" };
  }

  async function finalizeBlocked(
    job: JobRecord,
    step: JobStepRecord,
    detail: string,
    workerId: string,
  ): Promise<StepExecutionOutcome> {
    const blocked = await runner.run(async (trx) => {
      const moved = await repository.transitionStep(trx, {
        stepId: step.id,
        expectedVersion: step.version,
        expectedStatus: ["running"],
        to: "blocked",
        patch: {
          effectState: "ambiguous",
          leaseOwner: null,
          leaseExpiresAt: null,
          attemptStartedAt: null,
        },
      });
      if (!moved) return null;
      await repository.insertAttempt(trx, {
        stepId: step.id,
        attempt: step.currentAttempt,
        workerId,
        startedAt: step.attemptStartedAt ?? step.updatedAt,
        finishedAt: now(),
        outcome: "ambiguous",
        detail,
      });
      await repository.insertEvent(trx, {
        jobId: job.id,
        stepId: step.id,
        eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
        payload: {
          jobId: job.id,
          stepId: step.id,
          from: "running",
          to: "blocked",
        },
      });
      const ambiguousPayload = {
        jobId: job.id,
        stepId: step.id,
        effectKey: step.effectKey,
        detail,
        recoveryHint: AMBIGUOUS_EFFECT_RECOVERY_HINT,
      };
      await repository.insertEvent(trx, {
        jobId: job.id,
        stepId: step.id,
        eventType: JOB_EVENT_TYPES.jobEffectAmbiguous,
        payload: ambiguousPayload,
      });
      await repository.insertAppEvent(trx, {
        eventType: JOB_EVENT_TYPES.jobEffectAmbiguous,
        payload: ambiguousPayload,
      });
      const freshJob = (await repository.getJob(job.id, trx))!;
      await transitionJobWithEvents(trx, {
        job: freshJob,
        to: "blocked",
        patch: {
          detail: `effect ${step.effectKey} is ambiguous: ${detail}`,
        },
      });
      return moved;
    });
    if (!blocked) {
      return resolveInterruptedExecution(step, workerId);
    }
    return { outcome: "blocked", detail };
  }

  async function finalizeFailure(
    job: JobRecord,
    step: JobStepRecord,
    effect: EffectDefinition,
    detail: string,
    workerId: string,
  ): Promise<StepExecutionOutcome> {
    const attemptsLeft = step.currentAttempt < effect.retry.maxAttempts;
    const settled = await runner.run(async (trx) => {
      if (attemptsLeft) {
        const requeued = await repository.transitionStep(trx, {
          stepId: step.id,
          expectedVersion: step.version,
          expectedStatus: ["running"],
          to: "pending",
          patch: {
            availableAt: new Date(now().getTime() + effect.retry.backoffMs),
            leaseOwner: null,
            leaseExpiresAt: null,
            attemptStartedAt: null,
          },
        });
        if (!requeued) return null;
        await repository.insertAttempt(trx, {
          stepId: step.id,
          attempt: step.currentAttempt,
          workerId,
          startedAt: step.attemptStartedAt ?? step.updatedAt,
          finishedAt: now(),
          outcome: "failed",
          detail,
        });
        await repository.insertEvent(trx, {
          jobId: job.id,
          stepId: step.id,
          eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
          payload: {
            jobId: job.id,
            stepId: step.id,
            from: "running",
            to: "pending",
            reason: "retry",
            detail,
          },
        });
        return requeued;
      }
      const failed = await repository.transitionStep(trx, {
        stepId: step.id,
        expectedVersion: step.version,
        expectedStatus: ["running"],
        to: "failed",
        patch: {
          leaseOwner: null,
          leaseExpiresAt: null,
          attemptStartedAt: null,
        },
      });
      if (!failed) return null;
      await repository.insertAttempt(trx, {
        stepId: step.id,
        attempt: step.currentAttempt,
        workerId,
        startedAt: step.attemptStartedAt ?? step.updatedAt,
        finishedAt: now(),
        outcome: "failed",
        detail,
      });
      await repository.insertEvent(trx, {
        jobId: job.id,
        stepId: step.id,
        eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
        payload: {
          jobId: job.id,
          stepId: step.id,
          from: "running",
          to: "failed",
          detail,
        },
      });
      const freshJob = (await repository.getJob(job.id, trx))!;
      await transitionJobWithEvents(trx, {
        job: freshJob,
        to: "failed",
        patch: { detail: `step ${step.seq} failed: ${detail}` },
      });
      return failed;
    });
    if (!settled) {
      return resolveInterruptedExecution(step, workerId);
    }
    return attemptsLeft
      ? { outcome: "rescheduled" }
      : { outcome: "failed", detail };
  }

  async function executeClaimedStep(
    workerId: string,
    claimed: ClaimedStep,
  ): Promise<StepExecutionOutcome> {
    const { job, step } = claimed;
    const effect = registry.get(step.kind);
    if (!effect) {
      // Deployment inconsistency (the kind was registered at creation):
      // block with a typed recovery, never a dead end (PRINCIPLE-010).
      return finalizeBlocked(
        job,
        { ...step, status: "running" },
        `effect kind ${step.kind} is not registered in this deployment`,
        workerId,
      );
    }

    const started = await runner.run(async (trx) => {
      const running = await repository.transitionStep(trx, {
        stepId: step.id,
        expectedVersion: step.version,
        expectedStatus: ["claimed"],
        to: "running",
        patch: {},
      });
      if (!running) return null;
      await repository.insertEvent(trx, {
        jobId: job.id,
        stepId: step.id,
        eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
        payload: {
          jobId: job.id,
          stepId: step.id,
          from: "claimed",
          to: "running",
        },
      });
      return running;
    });
    if (!started) {
      return resolveInterruptedExecution(step, workerId);
    }

    let resolution: EffectResolution;
    try {
      const input = effect.prepare(started.input);
      resolution = await runEffectProtocol(effect, started, input, {
        jobId: job.id,
        stepId: step.id,
        attempt: started.currentAttempt,
        effectKey: started.effectKey,
      });
    } catch (error) {
      // prepare/probe/reconcile themselves failed: the safest honest state
      // is blocked (the effect's own protocol is broken — never retry).
      resolution = {
        kind: "ambiguous",
        detail: `effect protocol error: ${errorDetail(error)}`,
      };
    }

    if (resolution.kind === "completed") {
      return finalizeSuccess(job, started, resolution.receipt, workerId);
    }
    if (resolution.kind === "ambiguous") {
      return finalizeBlocked(job, started, resolution.detail, workerId);
    }
    return finalizeFailure(job, started, effect, resolution.detail, workerId);
  }

  async function heartbeatStep(
    workerId: string,
    stepId: string,
    leaseMs: number,
  ): Promise<boolean> {
    return runner.run(async (trx) =>
      repository.heartbeat(trx, {
        stepId,
        workerId,
        leaseExpiresAt: new Date(now().getTime() + leaseMs),
      }),
    );
  }

  async function recoverExpiredLeases(): Promise<number> {
    return runner.run(async (trx) => {
      const expired = await repository.lockExpiredLeasedSteps(trx, now());
      let recovered = 0;
      for (const step of expired) {
        const requeued = await repository.transitionStep(trx, {
          stepId: step.id,
          expectedVersion: step.version,
          expectedStatus: ["claimed", "running"],
          to: "pending",
          patch: {
            availableAt: now(),
            leaseOwner: null,
            leaseExpiresAt: null,
            attemptStartedAt: null,
          },
        });
        if (!requeued) continue;
        // The dead attempt is audited exactly once (append-only attempts;
        // the PK makes a second sweep of the same attempt impossible).
        await repository.insertAttempt(trx, {
          stepId: step.id,
          attempt: step.currentAttempt,
          workerId: step.leaseOwner ?? "unknown",
          startedAt: step.attemptStartedAt ?? step.updatedAt,
          finishedAt: now(),
          outcome: "expired",
          detail: "lease expired before the attempt finished",
        });
        await repository.insertEvent(trx, {
          jobId: step.jobId,
          stepId: step.id,
          eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
          payload: {
            jobId: step.jobId,
            stepId: step.id,
            from: step.status,
            to: "pending",
            reason: "lease-expired",
          },
        });
        recovered += 1;
      }
      return recovered;
    });
  }

  async function cancelJob(jobId: string): Promise<CancelJobResult> {
    return runner.run(async (trx) => {
      const job = await repository.getJob(jobId, trx);
      if (!job) {
        return { ok: false, reason: "not-found" } as const;
      }
      if ((TERMINAL_JOB_STATUSES as readonly string[]).includes(job.status)) {
        return {
          ok: false,
          reason: "already-terminal",
          status: job.status,
        } as const;
      }
      const steps = await repository.listStepsByJob(jobId, trx);
      for (const step of steps) {
        if (
          (["succeeded", "failed", "cancelled"] as const).includes(
            step.status as "succeeded" | "failed" | "cancelled",
          )
        ) {
          continue;
        }
        const cancelled = await repository.transitionStep(trx, {
          stepId: step.id,
          expectedVersion: step.version,
          expectedStatus: [step.status],
          to: "cancelled",
          patch: {
            leaseOwner: null,
            leaseExpiresAt: null,
            attemptStartedAt: null,
          },
        });
        if (cancelled) {
          await repository.insertEvent(trx, {
            jobId,
            stepId: step.id,
            eventType: JOB_EVENT_TYPES.jobStepStatusChanged,
            payload: {
              jobId,
              stepId: step.id,
              from: step.status,
              to: "cancelled",
            },
          });
        }
      }
      const moved = await transitionJobWithEvents(trx, {
        job,
        to: "cancelled",
      });
      if (!moved) {
        const fresh = await repository.getJob(jobId, trx);
        return {
          ok: false,
          reason: "already-terminal",
          status: fresh?.status ?? job.status,
        } as const;
      }
      return { ok: true } as const;
    });
  }

  return {
    createJob,
    getJob,
    getJobWithSteps,
    listJobs,
    listJobEvents,
    claimNextStep,
    executeClaimedStep,
    heartbeatStep,
    recoverExpiredLeases,
    cancelJob,
  };
}
