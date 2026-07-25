import Fastify from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SYSTEM_NOOP_KIND } from "@sv-playbook/contracts/jobs";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import {
  createIdentityService,
  createPostgresIdentityRepository,
  SESSION_COOKIE_NAME,
} from "../../identity/index.js";
import { createJobEngine, type JobEngine } from "../application/job-engine.js";
import { createEffectRegistry } from "../application/effect-registry.js";
import { createNoopEffect } from "../application/noop-effect.js";
import { createPostgresJobsMutationRunner } from "../infrastructure/postgres-jobs-mutation-runner.js";
import { createPostgresJobsRepository } from "../infrastructure/postgres-jobs-repository.js";
import { createJobsPlugin } from "./jobs-plugin.js";

// Jobs read API against real Postgres (PKG-101): job/steps/events reads are
// session-gated, honestly 404/422, and every response declares its signal
// source and observation time (REQ-027).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_jobs_plugin`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const TOKEN_LIST = "bootstrap-token-jobs-list-enough-entropy-0123456";
const TOKEN_PROBLEMS = "bootstrap-token-jobs-problems-enough-entropy-01";
const TOKEN_AUTH = "bootstrap-token-jobs-auth-enough-entropy-01234567";

function makeEngine(db: Database): JobEngine {
  const registry = createEffectRegistry();
  registry.register(createNoopEffect());
  return createJobEngine({
    repository: createPostgresJobsRepository(db),
    runner: createPostgresJobsMutationRunner(db),
    registry,
  });
}

async function createApp(db: Database, bootstrapToken: string) {
  const identity = createIdentityService({
    repository: createPostgresIdentityRepository(db),
    now: () => new Date(),
    sessionTtlMs: 3_600_000,
  });
  await identity.provisionBootstrapToken(bootstrapToken);
  const engine = makeEngine(db);
  const app = Fastify({ logger: false });
  await app.register(createJobsPlugin({ engine, authorizer: identity }));
  return { app, identity, engine };
}

async function redeemCookie(
  identity: ReturnType<typeof createIdentityService>,
  bootstrapToken: string,
): Promise<string> {
  const redeemed = await identity.redeemBootstrapToken(bootstrapToken);
  if (!redeemed.ok) throw new Error("bootstrap redemption failed");
  return `${SESSION_COOKIE_NAME}=${redeemed.sessionToken}`;
}

describe.runIf(FILE_URL)(
  "jobs plugin against real Postgres (integration)",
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

    it("serves job list, detail with steps, and events with signal metadata", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, identity, engine } = await createApp(db, TOKEN_LIST);
      try {
        const created = await engine.createJob({
          kind: SYSTEM_NOOP_KIND,
          input: { note: "api" },
          steps: [{ kind: SYSTEM_NOOP_KIND, input: { note: "api" } }],
        });
        if (!created.ok) throw new Error("create failed");
        const claimed = await engine.claimNextStep("worker-1", 30_000);
        await engine.executeClaimedStep("worker-1", claimed!);

        const cookie = await redeemCookie(identity, TOKEN_LIST);

        const list = await app.inject({
          method: "GET",
          url: "/api/jobs",
          headers: { cookie },
        });
        expect(list.statusCode).toBe(200);
        const listBody = list.json() as {
          source: string;
          observedAt: string;
          jobs: Array<{ id: string; status: string; kind: string }>;
        };
        expect(listBody.source).toBe("postgres:job-tables");
        expect(typeof listBody.observedAt).toBe("string");
        expect(listBody.jobs).toHaveLength(1);
        expect(listBody.jobs[0]!.kind).toBe(SYSTEM_NOOP_KIND);
        expect(listBody.jobs[0]!.status).toBe("succeeded");

        const detail = await app.inject({
          method: "GET",
          url: `/api/jobs/${created.job.id}`,
          headers: { cookie },
        });
        expect(detail.statusCode).toBe(200);
        const detailBody = detail.json() as {
          source: string;
          observedAt: string;
          job: {
            id: string;
            status: string;
            result: unknown;
            steps: Array<{
              status: string;
              effectKey: string;
              effectState: string;
              effectReceipt: unknown;
              currentAttempt: number;
            }>;
          };
        };
        expect(detailBody.job.status).toBe("succeeded");
        expect(detailBody.job.result).not.toBeNull();
        expect(detailBody.job.steps).toHaveLength(1);
        expect(detailBody.job.steps[0]!.effectState).toBe("completed");
        expect(detailBody.job.steps[0]!.effectKey).toContain("system.noop-v1:");
        expect(detailBody.job.steps[0]!.currentAttempt).toBe(1);

        const events = await app.inject({
          method: "GET",
          url: `/api/jobs/${created.job.id}/events`,
          headers: { cookie },
        });
        expect(events.statusCode).toBe(200);
        const eventsBody = events.json() as {
          source: string;
          observedAt: string;
          events: Array<{ sequence: number; eventType: string }>;
        };
        expect(eventsBody.events.map((event) => event.sequence)).toEqual([
          1, 2, 3, 4, 5, 6,
        ]);
        expect(eventsBody.events[0]!.eventType).toBe("JobCreated");
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("unknown and malformed job ids answer typed problems, never invented data", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, identity } = await createApp(db, TOKEN_PROBLEMS);
      try {
        const cookie = await redeemCookie(identity, TOKEN_PROBLEMS);

        const missing = await app.inject({
          method: "GET",
          url: `/api/jobs/${crypto.randomUUID()}`,
          headers: { cookie },
        });
        expect(missing.statusCode).toBe(404);
        expect(missing.headers["content-type"]).toContain(
          "application/problem+json",
        );
        expect((missing.json() as { type: string }).type).toBe(
          "urn:sv-playbook:problem:job-not-found",
        );

        const missingEvents = await app.inject({
          method: "GET",
          url: `/api/jobs/${crypto.randomUUID()}/events`,
          headers: { cookie },
        });
        expect(missingEvents.statusCode).toBe(404);

        const malformed = await app.inject({
          method: "GET",
          url: "/api/jobs/not-a-uuid",
          headers: { cookie },
        });
        expect(malformed.statusCode).toBe(422);
        expect((malformed.json() as { type: string }).type).toBe(
          "urn:sv-playbook:problem:job-invalid-id",
        );
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("every jobs route requires a live human session", async () => {
      const db = createDatabase(FILE_URL!);
      const { app } = await createApp(db, TOKEN_AUTH);
      try {
        const jobId = crypto.randomUUID();
        for (const url of [
          "/api/jobs",
          `/api/jobs/${jobId}`,
          `/api/jobs/${jobId}/events`,
        ]) {
          const anonymous = await app.inject({ method: "GET", url });
          expect(`GET ${url} -> ${anonymous.statusCode}`).toBe(
            `GET ${url} -> 401`,
          );
          expect(anonymous.headers["content-type"]).toContain(
            "application/problem+json",
          );

          const forged = await app.inject({
            method: "GET",
            url,
            headers: { cookie: `${SESSION_COOKIE_NAME}=forged` },
          });
          expect(forged.statusCode).toBe(401);
        }
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });
  },
);
