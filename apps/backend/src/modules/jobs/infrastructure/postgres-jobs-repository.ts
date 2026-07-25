import { sql, type Kysely, type Transaction } from "kysely";

import type {
  EffectState,
  JobAttemptOutcome,
  JobEventType,
  JobStatus,
  JobStepStatus,
} from "@sv-playbook/contracts/jobs";

import { insertAppEvent } from "../../../platform/events/event-store.js";
import type {
  Database,
  DatabaseSchema,
} from "../../../platform/postgres/connection.js";
import type {
  JobEventRecord,
  JobRecord,
  JobStepPatch,
  JobStepRecord,
  JobsRepository,
} from "../application/job-engine.js";
import {
  assertLegalJobStepTransition,
  assertLegalJobTransition,
} from "../domain/job-lifecycle.js";
import type {
  JobAttemptsTable,
  JobsTable,
  JobStepsTable,
} from "./jobs-database.js";

// Postgres adapter for the jobs repository port (PKG-101). All writes that
// must be atomic with their audit events arrive on the caller's transaction
// (the engine's mutation runner); every transition is a single conditional
// UPDATE validating expected version AND expected status (contract §7), and
// the transition tables in domain/job-lifecycle re-check legality before
// any statement runs.
//
// The claim and the lease sweep are raw SQL because they need
// FOR UPDATE ... SKIP LOCKED with a join/semi-join shape Kysely does not
// express. They are the ONLY two lock queries in the system (AC7).

type JobsExecutor = Kysely<DatabaseSchema> | Transaction<DatabaseSchema>;

function toJsonb(value: unknown): string | null {
  return value === null || value === undefined ? null : JSON.stringify(value);
}

function toJob(row: JobsTable): JobRecord {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status as JobStatus,
    version: row.version,
    input: row.input,
    result: row.result ?? null,
    detail: row.detail,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toJobStep(row: JobStepsTable): JobStepRecord {
  return {
    id: row.id,
    jobId: row.job_id,
    seq: row.seq,
    kind: row.kind,
    status: row.status as JobStepStatus,
    version: row.version,
    input: row.input,
    effectKey: row.effect_key,
    effectState: row.effect_state as EffectState,
    effectReceipt: row.effect_receipt ?? null,
    currentAttempt: row.current_attempt,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    attemptStartedAt: row.attempt_started_at,
    availableAt: row.available_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

// Structural row shape at the select boundary: GeneratedAlways columns come
// back as plain values (sequence as string — pg int8; occurred_at as Date).
interface JobEventRow {
  sequence: string;
  event_id: string;
  job_id: string;
  step_id: string | null;
  event_type: string;
  occurred_at: Date;
  payload: unknown;
}

function toJobEvent(row: JobEventRow): JobEventRecord {
  return {
    // pg returns int8 as string (same boundary conversion as app_events).
    sequence: Number(row.sequence),
    eventId: row.event_id,
    jobId: row.job_id,
    stepId: row.step_id,
    eventType: row.event_type as JobEventType,
    occurredAt: row.occurred_at,
    payload: row.payload as Record<string, unknown>,
  };
}

export function createPostgresJobsRepository(db: Database): JobsRepository {
  async function insertJob(exec: JobsExecutor, job: JobRecord): Promise<void> {
    await exec
      .insertInto("jobs")
      .values({
        id: job.id,
        kind: job.kind,
        status: job.status,
        version: job.version,
        input: JSON.stringify(job.input),
        result: toJsonb(job.result),
        detail: job.detail,
        created_at: job.createdAt,
        updated_at: job.updatedAt,
      })
      .execute();
  }

  async function insertStep(
    exec: JobsExecutor,
    step: JobStepRecord,
  ): Promise<void> {
    await exec
      .insertInto("job_steps")
      .values({
        id: step.id,
        job_id: step.jobId,
        seq: step.seq,
        kind: step.kind,
        status: step.status,
        version: step.version,
        input: JSON.stringify(step.input),
        effect_key: step.effectKey,
        effect_state: step.effectState,
        effect_receipt: toJsonb(step.effectReceipt),
        current_attempt: step.currentAttempt,
        lease_owner: step.leaseOwner,
        lease_expires_at: step.leaseExpiresAt,
        attempt_started_at: step.attemptStartedAt,
        available_at: step.availableAt,
        created_at: step.createdAt,
        updated_at: step.updatedAt,
      })
      .execute();
  }

  async function insertEvent(
    exec: JobsExecutor,
    event: {
      jobId: string;
      stepId: string | null;
      eventType: JobEventType;
      payload: Record<string, unknown>;
    },
  ): Promise<JobEventRecord> {
    const row = await exec
      .insertInto("job_events")
      .values({
        event_id: crypto.randomUUID(),
        job_id: event.jobId,
        step_id: event.stepId,
        event_type: event.eventType,
        payload: JSON.stringify(event.payload),
      })
      .returningAll()
      .executeTakeFirstOrThrow();
    return toJobEvent(row);
  }

  async function insertAttempt(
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
  ): Promise<void> {
    const row: JobAttemptsTable = {
      step_id: attempt.stepId,
      attempt: attempt.attempt,
      worker_id: attempt.workerId,
      started_at: attempt.startedAt,
      finished_at: attempt.finishedAt,
      outcome: attempt.outcome,
      detail: attempt.detail,
    };
    await exec.insertInto("job_attempts").values(row).execute();
  }

  async function transitionJob(
    exec: JobsExecutor,
    input: {
      jobId: string;
      expectedVersion: number;
      expectedStatus: readonly JobStatus[];
      to: JobStatus;
      patch?: { result?: unknown; detail?: string | null } | undefined;
    },
  ): Promise<JobRecord | null> {
    // Legality is validated for every expected source state before storage
    // is touched; the row's actual state is constrained to the expected set
    // by the WHERE clause, so the applied move is always legal.
    for (const from of input.expectedStatus) {
      assertLegalJobTransition(from, input.to);
    }
    let query = exec.updateTable("jobs").set({
      status: input.to,
      version: input.expectedVersion + 1,
      updated_at: new Date(),
    });
    if (input.patch && "result" in input.patch) {
      query = query.set({ result: toJsonb(input.patch.result) });
    }
    if (input.patch && "detail" in input.patch) {
      query = query.set({ detail: input.patch.detail ?? null });
    }
    const row = await query
      .where("id", "=", input.jobId)
      .where("version", "=", input.expectedVersion)
      .where("status", "in", [...input.expectedStatus])
      .returningAll()
      .executeTakeFirst();
    return row ? toJob(row) : null;
  }

  async function transitionStep(
    exec: JobsExecutor,
    input: {
      stepId: string;
      expectedVersion: number;
      expectedStatus: readonly JobStepStatus[];
      to: JobStepStatus;
      patch?: JobStepPatch | undefined;
    },
  ): Promise<JobStepRecord | null> {
    for (const from of input.expectedStatus) {
      assertLegalJobStepTransition(from, input.to);
    }
    let query = exec.updateTable("job_steps").set({
      status: input.to,
      version: input.expectedVersion + 1,
      updated_at: new Date(),
    });
    const patch = input.patch ?? {};
    if ("leaseOwner" in patch) {
      query = query.set({ lease_owner: patch.leaseOwner ?? null });
    }
    if ("leaseExpiresAt" in patch) {
      query = query.set({ lease_expires_at: patch.leaseExpiresAt ?? null });
    }
    if ("attemptStartedAt" in patch) {
      query = query.set({ attempt_started_at: patch.attemptStartedAt ?? null });
    }
    if ("availableAt" in patch && patch.availableAt) {
      query = query.set({ available_at: patch.availableAt });
    }
    if ("effectState" in patch && patch.effectState) {
      query = query.set({ effect_state: patch.effectState });
    }
    if ("effectReceipt" in patch) {
      query = query.set({ effect_receipt: toJsonb(patch.effectReceipt) });
    }
    if (patch.incrementAttempt) {
      query = query.set({ current_attempt: sql`current_attempt + 1` });
    }
    const row = await query
      .where("id", "=", input.stepId)
      .where("version", "=", input.expectedVersion)
      .where("status", "in", [...input.expectedStatus])
      .returningAll()
      .executeTakeFirst();
    return row ? toJobStep(row) : null;
  }

  return {
    insertJob,
    insertStep,
    insertEvent,
    insertAttempt,

    async insertAppEvent(exec, event) {
      // The app_events mirror goes through the platform event store (PKG-022
      // writer lock + payload allowlist) inside the SAME transaction, so the
      // mirror commits or rolls back with the job mutation (AC3).
      await insertAppEvent(exec as Transaction<DatabaseSchema>, event);
    },

    transitionJob,
    transitionStep,

    async heartbeat(exec, input) {
      const result = await (exec as JobsExecutor)
        .updateTable("job_steps")
        .set({ lease_expires_at: input.leaseExpiresAt })
        .where("id", "=", input.stepId)
        .where("lease_owner", "=", input.workerId)
        .where("status", "in", ["claimed", "running"])
        .executeTakeFirst();
      return result.numUpdatedRows === 1n;
    },

    // THE claim query (AC1). A step is claimable when it is pending, due
    // (available_at <= now), its job is active, and every earlier step of
    // the job already succeeded (sequential steps). FOR UPDATE OF s
    // SKIP LOCKED makes two concurrent workers take different rows; the
    // follow-up CAS transition (expected version + expected status) is the
    // second line of defence. Exactly one worker ever wins a step.
    async lockNextClaimableStep(exec, now) {
      const result = await sql<JobStepsTable>`
        SELECT s.* FROM job_steps AS s
        JOIN jobs AS j ON j.id = s.job_id
        WHERE s.status = 'pending'
          AND s.available_at <= ${now}
          AND j.status IN ('pending', 'running')
          AND NOT EXISTS (
            SELECT 1 FROM job_steps AS earlier
            WHERE earlier.job_id = s.job_id
              AND earlier.seq < s.seq
              AND earlier.status <> 'succeeded'
          )
        ORDER BY s.available_at ASC, s.created_at ASC, s.seq ASC
        LIMIT 1
        FOR UPDATE OF s SKIP LOCKED
      `.execute(exec as JobsExecutor);
      const row = result.rows[0];
      return row ? toJobStep(row) : null;
    },

    // The restart-recovery sweep: leased steps (claimed/running) whose
    // lease expired. Locked SKIP LOCKED so two sweeps never requeue the
    // same step twice.
    async lockExpiredLeasedSteps(exec, now) {
      const result = await sql<JobStepsTable>`
        SELECT * FROM job_steps
        WHERE status IN ('claimed', 'running')
          AND lease_expires_at < ${now}
        ORDER BY lease_expires_at ASC
        FOR UPDATE SKIP LOCKED
      `.execute(exec as JobsExecutor);
      return result.rows.map(toJobStep);
    },

    async getJob(jobId, exec) {
      const row = await ((exec as JobsExecutor | undefined) ?? db)
        .selectFrom("jobs")
        .selectAll()
        .where("id", "=", jobId)
        .executeTakeFirst();
      return row ? toJob(row) : null;
    },

    async getStep(stepId, exec) {
      const row = await ((exec as JobsExecutor | undefined) ?? db)
        .selectFrom("job_steps")
        .selectAll()
        .where("id", "=", stepId)
        .executeTakeFirst();
      return row ? toJobStep(row) : null;
    },

    async listStepsByJob(jobId, exec) {
      const rows = await ((exec as JobsExecutor | undefined) ?? db)
        .selectFrom("job_steps")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("seq", "asc")
        .execute();
      return rows.map(toJobStep);
    },

    async listEventsByJob(jobId, limit, exec) {
      const rows = await ((exec as JobsExecutor | undefined) ?? db)
        .selectFrom("job_events")
        .selectAll()
        .where("job_id", "=", jobId)
        .orderBy("sequence", "asc")
        .limit(limit)
        .execute();
      return rows.map((row) => toJobEvent(row));
    },

    async listJobs(limit) {
      const rows = await db
        .selectFrom("jobs")
        .selectAll()
        .orderBy("created_at", "desc")
        .limit(limit)
        .execute();
      return rows.map(toJob);
    },
  };
}
