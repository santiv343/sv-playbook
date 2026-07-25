import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";

import { SYSTEM_NOOP_KIND } from "@sv-playbook/contracts/jobs";

import {
  createJobEngine,
  type JobEngine,
} from "../../modules/jobs/application/job-engine.js";
import {
  createEffectRegistry,
  type EffectDefinition,
} from "../../modules/jobs/application/effect-registry.js";
import { createNoopEffect } from "../../modules/jobs/application/noop-effect.js";
import { createPostgresJobsMutationRunner } from "../../modules/jobs/infrastructure/postgres-jobs-mutation-runner.js";
import { createPostgresJobsRepository } from "../../modules/jobs/infrastructure/postgres-jobs-repository.js";
import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../postgres/connection.js";
import { migrateToLatest } from "../postgres/migrator.js";
import { createWorkerLoop, DEFAULT_WORKER_TIMINGS } from "./worker-loop.js";

// The single worker loop against real Postgres (PKG-101): two racing workers
// never claim the same step (AC1), a restarted worker recovers an expired
// lease (AC2), and the demo noop job runs end to end through the loop.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_worker_loop`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function makeEngine(
  db: Database,
  effects: EffectDefinition[] = [createNoopEffect()],
): JobEngine {
  const registry = createEffectRegistry();
  for (const effect of effects) {
    registry.register(effect);
  }
  return createJobEngine({
    repository: createPostgresJobsRepository(db),
    runner: createPostgresJobsMutationRunner(db),
    registry,
  });
}

async function createNoopJob(engine: JobEngine, note: string) {
  const created = await engine.createJob({
    kind: SYSTEM_NOOP_KIND,
    input: { note },
    steps: [{ kind: SYSTEM_NOOP_KIND, input: { note } }],
  });
  if (!created.ok) throw new Error("job creation failed");
  return created.job;
}

const FAST_TIMINGS = { pollIntervalMs: 25, leaseMs: 5_000, heartbeatMs: 500 };

describe.runIf(FILE_URL)(
  "worker loop against real Postgres (integration)",
  () => {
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

    // Per-test isolation: the file shares one database; attempt rows from a
    // previous test would leak into the next test's counts. TRUNCATE is
    // test infrastructure resetting a throwaway database; the append-only
    // triggers guard the application write path, which never truncates.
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

    it("declares one authored set of default timings", () => {
      expect(DEFAULT_WORKER_TIMINGS.pollIntervalMs).toBeGreaterThan(0);
      expect(DEFAULT_WORKER_TIMINGS.leaseMs).toBeGreaterThan(
        DEFAULT_WORKER_TIMINGS.heartbeatMs,
      );
    });

    it("runs a noop job end to end through the loop", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db);
        const job = await createNoopJob(engine, "worker-e2e");
        const worker = createWorkerLoop({ engine, timings: FAST_TIMINGS });

        const didWork = await worker.tickOnce();
        expect(didWork).toBe(true);
        expect((await engine.getJob(job.id))!.status).toBe("succeeded");

        // Nothing left: the loop reports no work and stops cleanly.
        expect(await worker.tickOnce()).toBe(false);
        await worker.stop();
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC1: two racing workers never execute the same step twice", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db);
        const JOB_COUNT = 6;
        const jobs = [];
        for (let index = 0; index < JOB_COUNT; index += 1) {
          jobs.push(await createNoopJob(engine, `race-${index}`));
        }

        const workerA = createWorkerLoop({
          engine,
          timings: FAST_TIMINGS,
          workerId: "worker-a",
        });
        const workerB = createWorkerLoop({
          engine,
          timings: FAST_TIMINGS,
          workerId: "worker-b",
        });

        // Drain the queue with both loops racing until no work remains.
        for (let round = 0; round < JOB_COUNT * 4; round += 1) {
          const [a, b] = await Promise.all([
            workerA.tickOnce(),
            workerB.tickOnce(),
          ]);
          if (!a && !b) break;
        }

        for (const job of jobs) {
          expect((await engine.getJob(job.id))!.status).toBe("succeeded");
        }

        // Exactly one attempt per step, each owned by exactly one worker.
        const attempts = await sql<{
          step_id: string;
          outcome: string;
          worker_id: string;
        }>`
        SELECT step_id, outcome, worker_id FROM job_attempts ORDER BY step_id
      `.execute(db);
        expect(attempts.rows).toHaveLength(JOB_COUNT);
        for (const row of attempts.rows) {
          expect(row.outcome).toBe("succeeded");
          expect(["worker-a", "worker-b"]).toContain(row.worker_id);
        }

        await Promise.all([workerA.stop(), workerB.stop()]);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC2: a restarted worker loop sweeps the expired lease and finishes the job", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db);
        const job = await createNoopJob(engine, "restart");

        // A worker that dies right after claiming (short lease, no execution).
        const dead = await engine.claimNextStep("worker-dead", 40);
        expect(dead).not.toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 60));

        // The restarted loop: the first tick sweeps, claims and executes.
        const worker = createWorkerLoop({
          engine,
          timings: FAST_TIMINGS,
          workerId: "worker-alive",
        });
        const didWork = await worker.tickOnce();
        expect(didWork).toBe(true);
        expect((await engine.getJob(job.id))!.status).toBe("succeeded");

        const step = (await engine.getJobWithSteps(job.id))!.steps[0]!;
        const attempts = await sql<{ outcome: string; worker_id: string }>`
        SELECT outcome, worker_id FROM job_attempts WHERE step_id = ${step.id} ORDER BY attempt
      `.execute(db);
        expect(attempts.rows).toEqual([
          { outcome: "expired", worker_id: "worker-dead" },
          { outcome: "succeeded", worker_id: "worker-alive" },
        ]);

        await worker.stop();
      } finally {
        await destroyDatabase(db);
      }
    });

    it("start/stop lifecycle: the loop polls on its own and stops gracefully", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db);
        const job = await createNoopJob(engine, "lifecycle");
        const worker = createWorkerLoop({ engine, timings: FAST_TIMINGS });

        worker.start();
        // Wait by condition: the job reaches a terminal state.
        const deadline = Date.now() + 10_000;
        let status = (await engine.getJob(job.id))!.status;
        while (status !== "succeeded" && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 25));
          status = (await engine.getJob(job.id))!.status;
        }
        expect(status).toBe("succeeded");

        await worker.stop();
        // After stop, no further work happens even if a job appears.
        const second = await createNoopJob(engine, "after-stop");
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect((await engine.getJob(second.id))!.status).toBe("pending");
        await engine.cancelJob(second.id);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC5: the recovered attempt probes first and never re-invokes a completed effect", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        // External system (fake): the effect completed there; the worker died
        // before committing anything locally (short lease, no execution).
        const external = new Map<string, { ok: true }>();
        let invokeCount = 0;
        let probeCount = 0;
        const effect: EffectDefinition<
          { note?: string | undefined },
          { ok: true }
        > = {
          kind: "test.crash-v1",
          inputSchema: z.object({ note: z.string().optional() }).strict(),
          receiptSchema: z.object({ ok: z.literal(true) }).strict(),
          retry: { maxAttempts: 3, backoffMs: 10 },
          timeoutMs: 5_000,
          effectKey: (_input, location) =>
            `test.crash-v1:${location.jobId}:${location.stepSeq}`,
          prepare: (input) =>
            z.object({ note: z.string().optional() }).strict().parse(input),
          invoke: async () => {
            invokeCount += 1;
            return { ok: true };
          },
          probe: async (effectKey) => {
            probeCount += 1;
            const receipt = external.get(effectKey);
            return receipt
              ? { state: "completed", receipt }
              : { state: "not-started" };
          },
          reconcile: (_key, receipt) =>
            z
              .object({ ok: z.literal(true) })
              .strict()
              .parse(receipt),
        };
        const engine = makeEngine(db, [effect]);
        const created = await engine.createJob({
          kind: "test.job",
          input: {},
          steps: [{ kind: "test.crash-v1", input: {} }],
        });
        if (!created.ok) throw new Error("create failed");
        const step = (await engine.getJobWithSteps(created.job.id))!.steps[0]!;

        // The crash window: external commit happened, local state did not.
        external.set(step.effectKey, { ok: true });
        const dead = await engine.claimNextStep("worker-dead", 40);
        expect(dead).not.toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 60));

        const worker = createWorkerLoop({
          engine,
          timings: FAST_TIMINGS,
          workerId: "worker-alive",
        });
        expect(await worker.tickOnce()).toBe(true);

        expect((await engine.getJob(created.job.id))!.status).toBe("succeeded");
        expect(invokeCount).toBe(0); // probe-first: no blind re-invoke
        expect(probeCount).toBe(1);

        await worker.stop();
      } finally {
        await destroyDatabase(db);
      }
    });
  },
);
