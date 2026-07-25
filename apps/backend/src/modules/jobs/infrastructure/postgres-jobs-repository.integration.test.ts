import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import { IllegalJobTransitionError } from "../domain/job-lifecycle.js";
import type { JobRecord, JobStepRecord } from "../application/job-engine.js";
import { createPostgresJobsRepository } from "./postgres-jobs-repository.js";

// Repository against real Postgres (PKG-101): the claim race (AC1), the CAS
// transitions, lease predicates and the storage-level invariants of
// migration 040 (canonical checks, unique effect key, append-only attempts
// and events).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_jobs_repository`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function jobRecord(overrides: Partial<JobRecord> = {}): JobRecord {
  return {
    id: crypto.randomUUID(),
    kind: "system.noop-v1",
    status: "pending",
    version: 1,
    input: { note: "repo-test" },
    result: null,
    detail: null,
    createdAt: new Date("2026-07-25T00:00:00.000Z"),
    updatedAt: new Date("2026-07-25T00:00:00.000Z"),
    ...overrides,
  };
}

function stepRecord(
  job: JobRecord,
  overrides: Partial<JobStepRecord> = {},
): JobStepRecord {
  return {
    id: crypto.randomUUID(),
    jobId: job.id,
    seq: 0,
    kind: "system.noop-v1",
    status: "pending",
    version: 1,
    input: { note: "repo-test" },
    effectKey: `system.noop-v1:${job.id}:0`,
    effectState: "not-started",
    effectReceipt: null,
    currentAttempt: 0,
    leaseOwner: null,
    leaseExpiresAt: null,
    attemptStartedAt: null,
    availableAt: new Date("2026-07-25T00:00:00.000Z"),
    createdAt: new Date("2026-07-25T00:00:00.000Z"),
    updatedAt: new Date("2026-07-25T00:00:00.000Z"),
    ...overrides,
  };
}

async function insertJobWithStep(db: Database) {
  const repository = createPostgresJobsRepository(db);
  const job = jobRecord();
  const step = stepRecord(job);
  await db.transaction().execute(async (trx) => {
    await repository.insertJob(trx, job);
    await repository.insertStep(trx, step);
  });
  return { repository, job, step };
}

describe.runIf(FILE_URL)("jobs repository (integration)", () => {
  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();

    const db = createDatabase(FILE_URL!);
    const result = await migrateToLatest(db);
    await destroyDatabase(db);
    expect(result.ok).toBe(true);
  });

  afterAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  // Per-test isolation: every test starts from empty jobs tables (the file
  // shares one database, and a leftover claimable/expired step would leak
  // into the next test's claim or sweep). TRUNCATE is test infrastructure
  // resetting a throwaway database; the append-only triggers guard the
  // application write path, which never truncates.
  beforeEach(async () => {
    const db = createDatabase(FILE_URL!);
    try {
      await sql`
        TRUNCATE jobs, job_steps, job_attempts, job_events
        RESTART IDENTITY CASCADE
      `.execute(db);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("migration 040 enforces canonical statuses, unique effect keys and append-only audit", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const { job, step } = await insertJobWithStep(db);

      // A non-canonical status is rejected by the CHECK constraint (no
      // synonyms, contract §7).
      await expect(
        sql`INSERT INTO jobs (id, kind, status, version, input)
            VALUES (${crypto.randomUUID()}, 'k', 'queued', 1, '{}'::jsonb)`.execute(
          db,
        ),
      ).rejects.toThrow(/jobs_status_check/);
      await expect(
        sql`INSERT INTO job_steps (id, job_id, seq, kind, status, version, input, effect_key, effect_state)
            VALUES (${crypto.randomUUID()}, ${job.id}, 9, 'k', 'leased', 1, '{}'::jsonb, 'ek-bad', 'not-started')`.execute(
          db,
        ),
      ).rejects.toThrow(/job_steps_status_check/);
      // A non-canonical effect state is equally rejected.
      await expect(
        sql`INSERT INTO job_steps (id, job_id, seq, kind, status, version, input, effect_key, effect_state)
            VALUES (${crypto.randomUUID()}, ${job.id}, 9, 'k', 'pending', 1, '{}'::jsonb, 'ek-bad-2', 'unknown')`.execute(
          db,
        ),
      ).rejects.toThrow(/job_steps_effect_state_check/);

      // The effect key is globally unique: a second step row with the same
      // key cannot exist, so a completed effect is never represented twice.
      await expect(
        db.transaction().execute(async (trx) => {
          const repository = createPostgresJobsRepository(db);
          await repository.insertStep(
            trx,
            stepRecord(job, {
              id: crypto.randomUUID(),
              seq: 1,
              effectKey: step.effectKey,
            }),
          );
        }),
      ).rejects.toThrow(/job_steps_effect_key_key/);

      // Attempts and events are append-only (contract §12): write one row of
      // each, then prove UPDATE and DELETE are both rejected.
      const repository = createPostgresJobsRepository(db);
      await db.transaction().execute(async (trx) => {
        await repository.insertEvent(trx, {
          jobId: job.id,
          stepId: null,
          eventType: "JobCreated",
          payload: { jobId: job.id },
        });
        await repository.insertEvent(trx, {
          jobId: job.id,
          stepId: step.id,
          eventType: "JobStepStatusChanged",
          payload: { jobId: job.id, stepId: step.id },
        });
        await repository.insertAttempt(trx, {
          stepId: step.id,
          attempt: 1,
          workerId: "worker-a",
          startedAt: new Date("2026-07-25T00:00:00.000Z"),
          finishedAt: new Date("2026-07-25T00:00:01.000Z"),
          outcome: "succeeded",
          detail: null,
        });
      });
      await expect(
        sql`UPDATE job_events SET payload = '{}'::jsonb WHERE job_id = ${job.id}`.execute(
          db,
        ),
      ).rejects.toThrow(/append-only/);
      await expect(
        sql`DELETE FROM job_events WHERE job_id = ${job.id}`.execute(db),
      ).rejects.toThrow(/append-only/);
      await expect(
        sql`UPDATE job_attempts SET outcome = 'failed' WHERE step_id = ${step.id}`.execute(
          db,
        ),
      ).rejects.toThrow(/append-only/);
      await expect(
        sql`DELETE FROM job_attempts WHERE step_id = ${step.id}`.execute(db),
      ).rejects.toThrow(/append-only/);

      // Event sequences are identity-assigned and strictly increasing.
      const events = await repository.listEventsByJob(job.id, 10);
      expect(events.map((event) => event.sequence)).toEqual([1, 2]);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("PKG-101-AC1: two concurrent claims — exactly one worker wins the step", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const { job } = await insertJobWithStep(db);
      const repository = createPostgresJobsRepository(db);

      const claim = (workerId: string) =>
        db.transaction().execute(async (trx) => {
          const candidate = await repository.lockNextClaimableStep(
            trx,
            new Date(),
          );
          if (!candidate) return null;
          return repository.transitionStep(trx, {
            stepId: candidate.id,
            expectedVersion: candidate.version,
            expectedStatus: ["pending"],
            to: "claimed",
            patch: {
              leaseOwner: workerId,
              leaseExpiresAt: new Date(Date.now() + 30_000),
              attemptStartedAt: new Date(),
              incrementAttempt: true,
            },
          });
        });

      const [a, b] = await Promise.all([claim("worker-a"), claim("worker-b")]);
      const winners = [a, b].filter((claimed) => claimed !== null);
      expect(winners).toHaveLength(1);
      const winner = winners[0]!;
      expect(winner.status).toBe("claimed");
      expect(winner.currentAttempt).toBe(1);
      expect([winner.leaseOwner]).toMatchObject([
        expect.stringMatching(/^worker-(a|b)$/),
      ]);

      // The loser sees the row as claimed; no second claim is possible.
      const steps = await repository.listStepsByJob(job.id);
      expect(steps).toHaveLength(1);
      expect(steps[0]!.status).toBe("claimed");
      expect(steps[0]!.currentAttempt).toBe(1);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("claim skips leased steps and only surfaces expired leases to the sweep", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const { job } = await insertJobWithStep(db);
      const repository = createPostgresJobsRepository(db);
      const future = new Date(Date.now() + 60_000);
      const past = new Date(Date.now() - 1_000);

      await db.transaction().execute(async (trx) => {
        await repository.transitionStep(trx, {
          stepId: (await repository.listStepsByJob(job.id))[0]!.id,
          expectedVersion: 1,
          expectedStatus: ["pending"],
          to: "claimed",
          patch: {
            leaseOwner: "worker-a",
            leaseExpiresAt: future,
            attemptStartedAt: new Date(),
            incrementAttempt: true,
          },
        });
      });

      await db.transaction().execute(async (trx) => {
        expect(
          await repository.lockNextClaimableStep(trx, new Date()),
        ).toBeNull();
        expect(
          await repository.lockExpiredLeasedSteps(trx, new Date()),
        ).toEqual([]);
      });

      // Backdate the lease: now the sweep sees it, the claim path does not.
      await sql`UPDATE job_steps SET lease_expires_at = ${past}`.execute(db);
      await db.transaction().execute(async (trx) => {
        expect(
          await repository.lockNextClaimableStep(trx, new Date()),
        ).toBeNull();
        const expired = await repository.lockExpiredLeasedSteps(
          trx,
          new Date(),
        );
        expect(expired).toHaveLength(1);
        expect(expired[0]!.leaseOwner).toBe("worker-a");
      });
    } finally {
      await destroyDatabase(db);
    }
  });

  it("CAS transitions validate expected version and status; illegal moves throw", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const { job, step } = await insertJobWithStep(db);
      const repository = createPostgresJobsRepository(db);

      await db.transaction().execute(async (trx) => {
        // Stale version: no row updated, typed null (conflict), never silent.
        expect(
          await repository.transitionJob(trx, {
            jobId: job.id,
            expectedVersion: 99,
            expectedStatus: ["pending"],
            to: "running",
          }),
        ).toBeNull();
        // Status not in the expected set: same typed conflict.
        expect(
          await repository.transitionJob(trx, {
            jobId: job.id,
            expectedVersion: 1,
            expectedStatus: ["running"],
            to: "succeeded",
          }),
        ).toBeNull();
        // Illegal transition is rejected before touching storage.
        await expect(
          repository.transitionJob(trx, {
            jobId: job.id,
            expectedVersion: 1,
            expectedStatus: ["pending"],
            to: "succeeded",
          }),
        ).rejects.toThrow(IllegalJobTransitionError);
        await expect(
          repository.transitionStep(trx, {
            stepId: step.id,
            expectedVersion: 1,
            expectedStatus: ["pending"],
            to: "succeeded",
          }),
        ).rejects.toThrow(IllegalJobTransitionError);

        const moved = await repository.transitionJob(trx, {
          jobId: job.id,
          expectedVersion: 1,
          expectedStatus: ["pending"],
          to: "running",
        });
        expect(moved!.status).toBe("running");
        expect(moved!.version).toBe(2);
      });
    } finally {
      await destroyDatabase(db);
    }
  });

  it("heartbeat extends the lease only for the current owner", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const { job } = await insertJobWithStep(db);
      const repository = createPostgresJobsRepository(db);
      const stepId = (await repository.listStepsByJob(job.id))[0]!.id;
      const firstExpiry = new Date(Date.now() + 5_000);

      await db.transaction().execute(async (trx) => {
        await repository.transitionStep(trx, {
          stepId,
          expectedVersion: 1,
          expectedStatus: ["pending"],
          to: "claimed",
          patch: {
            leaseOwner: "worker-a",
            leaseExpiresAt: firstExpiry,
            attemptStartedAt: new Date(),
            incrementAttempt: true,
          },
        });
      });

      const extended = new Date(Date.now() + 60_000);
      const wrongWorker = await db.transaction().execute((trx) =>
        repository.heartbeat(trx, {
          stepId,
          workerId: "worker-b",
          leaseExpiresAt: extended,
        }),
      );
      expect(wrongWorker).toBe(false);

      const owner = await db.transaction().execute((trx) =>
        repository.heartbeat(trx, {
          stepId,
          workerId: "worker-a",
          leaseExpiresAt: extended,
        }),
      );
      expect(owner).toBe(true);

      const step = (await repository.listStepsByJob(job.id))[0]!;
      expect(step.leaseExpiresAt!.getTime()).toBeGreaterThan(
        firstExpiry.getTime(),
      );
      // A heartbeat is not a lifecycle transition: version and status stay.
      expect(step.version).toBe(2);
      expect(step.status).toBe("claimed");
    } finally {
      await destroyDatabase(db);
    }
  });
});
