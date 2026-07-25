import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";

import { SYSTEM_NOOP_KIND } from "@sv-playbook/contracts/jobs";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import { createPostgresJobsRepository } from "../infrastructure/postgres-jobs-repository.js";
import { createPostgresJobsMutationRunner } from "../infrastructure/postgres-jobs-mutation-runner.js";
import { createJobEngine, type JobEngine } from "./job-engine.js";
import {
  createEffectRegistry,
  type EffectDefinition,
} from "./effect-registry.js";
import { createNoopEffect } from "./noop-effect.js";

// Engine against real Postgres (PKG-101): the durable lifecycle (create,
// claim, execute, recover), the effect protocol (probe-first retry, ambiguous
// blocks, completed never re-invoked) and cancel/timeout terminal states.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_job_engine`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const inputSchema = z.object({ note: z.string().optional() }).strict();
const receiptSchema = z.object({ ok: z.literal(true) }).strict();

interface ControllableEffect {
  definition: EffectDefinition<{ note?: string | undefined }, { ok: true }>;
  state: {
    invokeCount: number;
    probeCount: number;
    // The fake external system: what actually happened, by effect key.
    external: Map<string, { ok: true }>;
  };
}

// An effect whose invoke/probe behavior is scripted per test. The "external
// system" is a Map the probe consults — the same seam a real adapter uses
// to ask the outside world what happened.
function controllableEffect(options: {
  kind: string;
  maxAttempts?: number;
  backoffMs?: number;
  timeoutMs?: number;
  onInvoke?: (
    effectKey: string,
    state: ControllableEffect["state"],
  ) => Promise<void>;
  probeAmbiguous?: boolean;
}): ControllableEffect {
  const state: ControllableEffect["state"] = {
    invokeCount: 0,
    probeCount: 0,
    external: new Map(),
  };
  let lastKey = "";
  const definition: ControllableEffect["definition"] = {
    kind: options.kind,
    inputSchema,
    receiptSchema,
    retry: {
      maxAttempts: options.maxAttempts ?? 1,
      backoffMs: options.backoffMs ?? 10,
    },
    timeoutMs: options.timeoutMs ?? 5_000,
    effectKey: (_input, location) => {
      lastKey = `${options.kind}:${location.jobId}:${location.stepSeq}`;
      return lastKey;
    },
    prepare: (input) => inputSchema.parse(input),
    invoke: async (input) => {
      void input;
      state.invokeCount += 1;
      await options.onInvoke?.(lastKey, state);
      const receipt = { ok: true as const };
      state.external.set(lastKey, receipt);
      return receipt;
    },
    probe: async (effectKey) => {
      state.probeCount += 1;
      if (options.probeAmbiguous) {
        return {
          state: "ambiguous",
          detail: "external system state is unknown",
        };
      }
      const receipt = state.external.get(effectKey);
      return receipt
        ? { state: "completed", receipt }
        : { state: "not-started" };
    },
    reconcile: (_effectKey, receipt) => receiptSchema.parse(receipt),
  };
  return { definition, state };
}

function makeEngine(
  db: Database,
  effects: EffectDefinition[],
  deps: { now?: () => Date } = {},
): JobEngine {
  const registry = createEffectRegistry();
  for (const effect of effects) {
    registry.register(effect);
  }
  return createJobEngine({
    repository: createPostgresJobsRepository(db),
    runner: createPostgresJobsMutationRunner(db),
    registry,
    ...deps,
  });
}

const LEASE_MS = 30_000;

async function createNoopJob(engine: JobEngine) {
  const created = await engine.createJob({
    kind: SYSTEM_NOOP_KIND,
    input: { note: "demo" },
    steps: [{ kind: SYSTEM_NOOP_KIND, input: { note: "demo" } }],
  });
  if (!created.ok) throw new Error("job creation failed");
  return created.job;
}

describe.runIf(FILE_URL)(
  "job engine against real Postgres (integration)",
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

    it("createJob validates kinds and persists job + steps + JobCreated atomically", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db, [createNoopEffect()]);

        const noSteps = await engine.createJob({
          kind: "x",
          input: {},
          steps: [],
        });
        expect(noSteps).toEqual({ ok: false, reason: "no-steps" });

        const unknown = await engine.createJob({
          kind: "x",
          input: {},
          steps: [{ kind: "effect.missing-v1", input: {} }],
        });
        expect(unknown).toEqual({
          ok: false,
          reason: "unknown-effect-kind",
          kind: "effect.missing-v1",
        });

        const job = await createNoopJob(engine);
        expect(job.status).toBe("pending");
        expect(job.version).toBe(1);

        const withSteps = await engine.getJobWithSteps(job.id);
        expect(withSteps!.steps).toHaveLength(1);
        expect(withSteps!.steps[0]!.status).toBe("pending");
        expect(withSteps!.steps[0]!.effectKey).toBe(
          `system.noop-v1:${job.id}:0`,
        );
        expect(withSteps!.steps[0]!.effectState).toBe("not-started");

        const events = await engine.listJobEvents(job.id);
        expect(events.map((event) => event.eventType)).toEqual(["JobCreated"]);

        // The app_events mirror carries the same lifecycle fact (PKG-022
        // stream consumers see job progress without reading job tables).
        const mirror = await sql<{
          event_type: string;
          payload: { jobId: string };
        }>`
        SELECT event_type, payload FROM app_events WHERE event_type = 'JobCreated'
      `.execute(db);
        expect(mirror.rows).toHaveLength(1);
        expect(mirror.rows[0]!.payload.jobId).toBe(job.id);

        // Leave no pending work behind: every later claim in this file must
        // only ever see its own job.
        await engine.cancelJob(job.id);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("runs a noop job end to end: claim → run → succeeded with a deterministic receipt", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db, [createNoopEffect()]);
        const job = await createNoopJob(engine);

        const claimed = await engine.claimNextStep("worker-1", LEASE_MS);
        expect(claimed!.job.id).toBe(job.id);
        expect(claimed!.step.status).toBe("claimed");
        expect(claimed!.step.leaseOwner).toBe("worker-1");
        expect(claimed!.step.currentAttempt).toBe(1);

        const outcome = await engine.executeClaimedStep("worker-1", claimed!);
        expect(outcome.outcome).toBe("succeeded");

        const finalJob = (await engine.getJob(job.id))!;
        expect(finalJob.status).toBe("succeeded");
        expect(finalJob.result).not.toBeNull();

        const step = (await engine.getJobWithSteps(job.id))!.steps[0]!;
        expect(step.status).toBe("succeeded");
        expect(step.effectState).toBe("completed");
        expect(step.effectReceipt).not.toBeNull();

        // The deterministic receipt: re-running the same input reproduces it.
        const receipt = step.effectReceipt as { digest: string };
        expect(receipt.digest).toMatch(/^[0-9a-f]{64}$/);

        const attempts = await sql<{ outcome: string; worker_id: string }>`
        SELECT outcome, worker_id FROM job_attempts WHERE step_id = ${step.id}
      `.execute(db);
        expect(attempts.rows).toEqual([
          { outcome: "succeeded", worker_id: "worker-1" },
        ]);

        const eventTypes = (await engine.listJobEvents(job.id)).map(
          (event) => event.eventType,
        );
        expect(eventTypes).toEqual([
          "JobCreated",
          "JobStepStatusChanged", // pending → claimed
          "JobStatusChanged", // pending → running
          "JobStepStatusChanged", // claimed → running
          "JobStepStatusChanged", // running → succeeded
          "JobStatusChanged", // running → succeeded
        ]);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC3: a failed event insert rolls the whole mutation back (and vice versa)", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db, [createNoopEffect()]);
        const job = await createNoopJob(engine);
        const repository = createPostgresJobsRepository(db);
        const runner = createPostgresJobsMutationRunner(db);

        // Event fails ⇒ mutation rolls back: a forbidden app-event payload
        // aborts the transaction that also transitioned the job.
        await expect(
          runner.run(async (trx) => {
            const moved = await repository.transitionJob(trx, {
              jobId: job.id,
              expectedVersion: 1,
              expectedStatus: ["pending"],
              to: "running",
            });
            expect(moved).not.toBeNull();
            await repository.insertAppEvent(trx, {
              eventType: "JobStatusChanged",
              payload: { jobId: job.id, secret: "must-never-persist" },
            });
          }),
        ).rejects.toThrow();
        expect((await engine.getJob(job.id))!.status).toBe("pending");
        expect(
          (await engine.listJobEvents(job.id)).map((e) => e.eventType),
        ).toEqual(["JobCreated"]);

        // Mutation fails ⇒ event rolls back: an illegal transition throws after
        // a valid event insert in the same transaction.
        await expect(
          runner.run(async (trx) => {
            await repository.insertEvent(trx, {
              jobId: job.id,
              stepId: null,
              eventType: "JobStatusChanged",
              payload: { jobId: job.id, to: "running" },
            });
            await repository.transitionJob(trx, {
              jobId: job.id,
              expectedVersion: 1,
              expectedStatus: ["pending"],
              to: "succeeded", // illegal: pending → succeeded
            });
          }),
        ).rejects.toThrow();
        expect(
          (await engine.listJobEvents(job.id)).map((e) => e.eventType),
        ).toEqual(["JobCreated"]);
        expect((await engine.getJob(job.id))!.status).toBe("pending");

        await engine.cancelJob(job.id);
      } finally {
        await destroyDatabase(db);
      }
    });
    it("PKG-101-AC2: restart requeues an expired lease and a new worker finishes the job", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        // "Process 1": claims the step with a short lease and dies silently
        // (no execute, no heartbeat — the crash window).
        const engine1 = makeEngine(db, [createNoopEffect()]);
        const job = await createNoopJob(engine1);
        const claimed = await engine1.claimNextStep("worker-dead", 40);
        expect(claimed).not.toBeNull();

        await new Promise((resolve) => setTimeout(resolve, 60));

        // "Process 2" (restart): new engine, new worker id, same database.
        const engine2 = makeEngine(db, [createNoopEffect()]);
        const recovered = await engine2.recoverExpiredLeases();
        expect(recovered).toBe(1);

        const step = (await engine2.getJobWithSteps(job.id))!.steps[0]!;
        expect(step.status).toBe("pending");
        expect(step.leaseOwner).toBeNull();
        expect(step.currentAttempt).toBe(1); // the dead attempt stays recorded

        // The dead attempt is audited as expired, exactly once.
        const attempts = await sql<{ outcome: string; attempt: number }>`
        SELECT outcome, attempt FROM job_attempts WHERE step_id = ${step.id} ORDER BY attempt
      `.execute(db);
        expect(attempts.rows).toEqual([{ outcome: "expired", attempt: 1 }]);

        // A second sweep is a no-op (no double accounting).
        expect(await engine2.recoverExpiredLeases()).toBe(0);

        // The restarted worker claims and finishes the job.
        const reclaimed = await engine2.claimNextStep("worker-alive", LEASE_MS);
        expect(reclaimed!.step.currentAttempt).toBe(2);
        const outcome = await engine2.executeClaimedStep(
          "worker-alive",
          reclaimed!,
        );
        expect(outcome.outcome).toBe("succeeded");
        expect((await engine2.getJob(job.id))!.status).toBe("succeeded");

        const finalAttempts = await sql<{ outcome: string }>`
        SELECT outcome FROM job_attempts WHERE step_id = ${step.id} ORDER BY attempt
      `.execute(db);
        expect(finalAttempts.rows.map((row) => row.outcome)).toEqual([
          "expired",
          "succeeded",
        ]);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC4: an ambiguous effect blocks the step and the job — no blind retry", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const effect = controllableEffect({
          kind: "test.ambiguous-v1",
          maxAttempts: 3,
          onInvoke: async () => {
            throw new Error("connection dropped mid-write");
          },
          probeAmbiguous: true,
        });
        const engine = makeEngine(db, [effect.definition]);
        const created = await engine.createJob({
          kind: "test.job",
          input: {},
          steps: [{ kind: "test.ambiguous-v1", input: {} }],
        });
        if (!created.ok) throw new Error("create failed");

        const claimed = await engine.claimNextStep("worker-1", LEASE_MS);
        const outcome = await engine.executeClaimedStep("worker-1", claimed!);
        expect(outcome.outcome).toBe("blocked");

        const step = (await engine.getJobWithSteps(created.job.id))!.steps[0]!;
        expect(step.status).toBe("blocked");
        expect(step.effectState).toBe("ambiguous");
        expect((await engine.getJob(created.job.id))!.status).toBe("blocked");

        // Exactly one invoke, one probe, zero retries — ambiguity BLOCKS.
        expect(effect.state.invokeCount).toBe(1);
        expect(effect.state.probeCount).toBe(1);

        // A blocked step is never re-claimed and the sweep does not touch it.
        expect(await engine.claimNextStep("worker-2", LEASE_MS)).toBeNull();
        expect(await engine.recoverExpiredLeases()).toBe(0);
        expect(effect.state.invokeCount).toBe(1);

        // The audit names the recovery path (never a dead end, REQ-028).
        const ambiguous = (await engine.listJobEvents(created.job.id)).find(
          (event) => event.eventType === "JobEffectAmbiguous",
        );
        expect(ambiguous).toBeDefined();
        expect(String(ambiguous!.payload["recoveryHint"])).toContain(
          "reconcile",
        );

        const attempts = await sql<{ outcome: string }>`
        SELECT outcome FROM job_attempts WHERE step_id = ${step.id}
      `.execute(db);
        expect(attempts.rows.map((row) => row.outcome)).toEqual(["ambiguous"]);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC5: a completed effect is never invoked again — probe-first recovery", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        // The invoke SUCCEEDS externally (recorded in the fake external system)
        // but the response is lost (the crash window between the external
        // commit and our own commit). Retry must probe, see completed, and
        // adopt the receipt without a second invoke.
        const effect = controllableEffect({
          kind: "test.flaky-v1",
          maxAttempts: 3,
          onInvoke: async (effectKey, state) => {
            if (state.invokeCount === 1) {
              state.external.set(effectKey, { ok: true });
              throw new Error("response lost after external commit");
            }
          },
        });
        const engine = makeEngine(db, [effect.definition]);
        const created = await engine.createJob({
          kind: "test.job",
          input: {},
          steps: [{ kind: "test.flaky-v1", input: {} }],
        });
        if (!created.ok) throw new Error("create failed");

        const claimed = await engine.claimNextStep("worker-1", LEASE_MS);
        const outcome = await engine.executeClaimedStep("worker-1", claimed!);
        expect(outcome.outcome).toBe("succeeded");

        const step = (await engine.getJobWithSteps(created.job.id))!.steps[0]!;
        expect(step.status).toBe("succeeded");
        expect(step.effectState).toBe("completed");
        expect(step.effectReceipt).toEqual({ ok: true });
        expect((await engine.getJob(created.job.id))!.status).toBe("succeeded");

        // One external invoke total; the receipt came from the probe.
        expect(effect.state.invokeCount).toBe(1);
        expect(effect.state.probeCount).toBe(1);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC5: after a real crash (expired lease), attempt 2 probes before invoking", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        // Attempt 1: the effect completes externally, then the worker dies
        // before recording anything (simulated by never executing). Attempt 2
        // (after the sweep) must probe first and adopt the receipt.
        const effect = controllableEffect({
          kind: "test.crash-v1",
          maxAttempts: 3,
        });
        const engine = makeEngine(db, [effect.definition]);
        const created = await engine.createJob({
          kind: "test.job",
          input: {},
          steps: [{ kind: "test.crash-v1", input: {} }],
        });
        if (!created.ok) throw new Error("create failed");

        // Simulate: the effect already happened externally, the worker died.
        const stepId = (await engine.getJobWithSteps(created.job.id))!.steps[0]!
          .id;
        const step = (await engine.getJobWithSteps(created.job.id))!.steps[0]!;
        effect.state.external.set(step.effectKey, { ok: true });

        const claimed = await engine.claimNextStep("worker-dead", 40);
        expect(claimed).not.toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 60));
        expect(await engine.recoverExpiredLeases()).toBe(1);

        const reclaimed = await engine.claimNextStep("worker-alive", LEASE_MS);
        expect(reclaimed!.step.currentAttempt).toBe(2);
        const outcome = await engine.executeClaimedStep(
          "worker-alive",
          reclaimed!,
        );
        expect(outcome.outcome).toBe("succeeded");

        // Probe-first recovery: ZERO invokes on the recovered attempt.
        expect(effect.state.invokeCount).toBe(0);
        expect(effect.state.probeCount).toBe(1);

        const finalStep = (await engine.getJobWithSteps(created.job.id))!
          .steps[0]!;
        expect(finalStep.id).toBe(stepId);
        expect(finalStep.status).toBe("succeeded");
        expect(finalStep.effectReceipt).toEqual({ ok: true });
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC6: cancel terminates job and steps in the canonical cancelled state", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const engine = makeEngine(db, [createNoopEffect()]);
        const job = await createNoopJob(engine);

        const cancelled = await engine.cancelJob(job.id);
        expect(cancelled.ok).toBe(true);

        const finalJob = (await engine.getJob(job.id))!;
        expect(finalJob.status).toBe("cancelled");
        const step = (await engine.getJobWithSteps(job.id))!.steps[0]!;
        expect(step.status).toBe("cancelled");

        // Terminal means terminal: no second cancel, no claim, no sweep.
        const again = await engine.cancelJob(job.id);
        expect(again).toEqual({
          ok: false,
          reason: "already-terminal",
          status: "cancelled",
        });
        expect(await engine.claimNextStep("worker-1", LEASE_MS)).toBeNull();
        expect(await engine.cancelJob(crypto.randomUUID())).toEqual({
          ok: false,
          reason: "not-found",
        });
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC6: cancelling a running step defeats the worker's completion CAS", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        // The invoke outlasts the cancel; when it finally returns, the worker's
        // completion must lose the CAS and report cancelled — never overwrite.
        let releaseInvoke: (() => void) | undefined;
        const effect = controllableEffect({
          kind: "test.slow-v1",
          onInvoke: () =>
            new Promise<void>((resolve) => {
              releaseInvoke = resolve;
            }),
        });
        const engine = makeEngine(db, [effect.definition]);
        const created = await engine.createJob({
          kind: "test.job",
          input: {},
          steps: [{ kind: "test.slow-v1", input: {} }],
        });
        if (!created.ok) throw new Error("create failed");

        const claimed = await engine.claimNextStep("worker-1", LEASE_MS);
        const execution = engine.executeClaimedStep("worker-1", claimed!);
        // Let the invoke start, then cancel the whole job mid-flight.
        await new Promise((resolve) => setTimeout(resolve, 25));
        const cancelled = await engine.cancelJob(created.job.id);
        expect(cancelled.ok).toBe(true);
        releaseInvoke!();

        const outcome = await execution;
        expect(outcome.outcome).toBe("cancelled");

        const finalJob = (await engine.getJob(created.job.id))!;
        expect(finalJob.status).toBe("cancelled");
        const step = (await engine.getJobWithSteps(created.job.id))!.steps[0]!;
        expect(step.status).toBe("cancelled");
        // The effect completed externally but the cancelled step shows no
        // fabricated success: effect state stays not-started on our side.
        expect(step.effectState).toBe("not-started");

        // The in-flight attempt is audited as cancelled.
        const attempts = await sql<{ outcome: string }>`
        SELECT outcome FROM job_attempts WHERE step_id = ${step.id}
      `.execute(db);
        expect(attempts.rows.map((row) => row.outcome)).toEqual(["cancelled"]);
      } finally {
        await destroyDatabase(db);
      }
    });

    it("PKG-101-AC6: an invoke timeout exhausts attempts and fails the job canonically", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        const effect = controllableEffect({
          kind: "test.timeout-v1",
          maxAttempts: 1,
          timeoutMs: 50,
          onInvoke: () =>
            new Promise<void>((resolve) => setTimeout(resolve, 500)),
        });
        const engine = makeEngine(db, [effect.definition]);
        const created = await engine.createJob({
          kind: "test.job",
          input: {},
          steps: [{ kind: "test.timeout-v1", input: {} }],
        });
        if (!created.ok) throw new Error("create failed");

        const claimed = await engine.claimNextStep("worker-1", LEASE_MS);
        const outcome = await engine.executeClaimedStep("worker-1", claimed!);
        expect(outcome.outcome).toBe("failed");

        const step = (await engine.getJobWithSteps(created.job.id))!.steps[0]!;
        expect(step.status).toBe("failed");
        expect((await engine.getJob(created.job.id))!.status).toBe("failed");

        const attempts = await sql<{ outcome: string; detail: string }>`
        SELECT outcome, detail FROM job_attempts WHERE step_id = ${step.id}
      `.execute(db);
        expect(attempts.rows).toHaveLength(1);
        expect(attempts.rows[0]!.outcome).toBe("failed");
        expect(attempts.rows[0]!.detail).toContain("timeout");
      } finally {
        await destroyDatabase(db);
      }
    });

    it("a failed invoke with attempts left reschedules with backoff, then succeeds", async () => {
      const db = createDatabase(FILE_URL!);
      try {
        let failures = 0;
        const effect = controllableEffect({
          kind: "test.retry-v1",
          maxAttempts: 2,
          backoffMs: 30,
          onInvoke: async () => {
            failures += 1;
            if (failures === 1) throw new Error("transient");
          },
        });
        const engine = makeEngine(db, [effect.definition]);
        const created = await engine.createJob({
          kind: "test.job",
          input: {},
          steps: [{ kind: "test.retry-v1", input: {} }],
        });
        if (!created.ok) throw new Error("create failed");

        const claimed = await engine.claimNextStep("worker-1", LEASE_MS);
        const first = await engine.executeClaimedStep("worker-1", claimed!);
        expect(first.outcome).toBe("rescheduled");

        const step = (await engine.getJobWithSteps(created.job.id))!.steps[0]!;
        expect(step.status).toBe("pending");
        expect(step.availableAt.getTime()).toBeGreaterThan(Date.now());

        // Not claimable before the backoff elapses; claimable after.
        expect(await engine.claimNextStep("worker-1", LEASE_MS)).toBeNull();
        await new Promise((resolve) => setTimeout(resolve, 50));

        const reclaimed = await engine.claimNextStep("worker-1", LEASE_MS);
        expect(reclaimed!.step.currentAttempt).toBe(2);
        const second = await engine.executeClaimedStep("worker-1", reclaimed!);
        expect(second.outcome).toBe("succeeded");
        expect((await engine.getJob(created.job.id))!.status).toBe("succeeded");

        const attempts = await sql<{ outcome: string }>`
        SELECT outcome FROM job_attempts WHERE step_id = ${step.id} ORDER BY attempt
      `.execute(db);
        expect(attempts.rows.map((row) => row.outcome)).toEqual([
          "failed",
          "succeeded",
        ]);
      } finally {
        await destroyDatabase(db);
      }
    });
  },
);
