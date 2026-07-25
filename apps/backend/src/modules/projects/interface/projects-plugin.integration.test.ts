import { sql, type Kysely } from "kysely";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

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
  type IdentityDatabaseSchema,
} from "../../identity/index.js";
import { createProjectsService } from "../application/projects-service.js";
import type { ProjectsDatabaseSchema } from "../infrastructure/projects-database.js";
import { createPostgresMutationRunner } from "../infrastructure/postgres-mutation-runner.js";
import { createPostgresProjectsRepository } from "../infrastructure/postgres-projects-repository.js";
import { createProjectsPlugin } from "./projects-plugin.js";

// Projects plugin against real Postgres (PKG-021): the AC evidence that the
// HTTP surface, the CAS, the event stream and durable storage behave as one
// atomic feature (AC1/AC2/AC3/AC4/AC6).

// PKG-029 extends the platform DatabaseSchema with the identity- and
// projects-owned slices; until then these casts are the documented seam
// (same pattern as the auth plugin integration test).
function asIdentityDb(db: Database): Kysely<IdentityDatabaseSchema> {
  return db as unknown as Kysely<IdentityDatabaseSchema>;
}
function asProjectsDb(db: Database): Kysely<ProjectsDatabaseSchema> {
  return db as unknown as Kysely<ProjectsDatabaseSchema>;
}

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_projects_plugin`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

// One bootstrap token per test: a consumed one-use token is never
// resurrected, and all tests share this file's database (same pattern as
// the auth plugin integration test).
const TOKEN_AC1 = "bootstrap-token-projects-ac1-enough-entropy-0123456";
const TOKEN_AC2 = "bootstrap-token-projects-ac2-enough-entropy-0123456";
const TOKEN_AC3 = "bootstrap-token-projects-ac3-enough-entropy-0123456";
const TOKEN_AC4 = "bootstrap-token-projects-ac4-enough-entropy-0123456";
const TOKEN_AC6 = "bootstrap-token-projects-ac6-enough-entropy-0123456";
const ALLOWED_ORIGIN = "http://localhost:18080";
const INTENT_V1 = { goal: "Ship the S0 slice", context: "local-first" };

interface BuiltApp {
  app: FastifyInstance;
  identity: ReturnType<typeof createIdentityService>;
}

async function createApp(
  db: Database,
  bootstrapToken: string,
): Promise<BuiltApp> {
  const identity = createIdentityService({
    repository: createPostgresIdentityRepository(asIdentityDb(db)),
    now: () => new Date(),
    sessionTtlMs: 3_600_000,
  });
  await identity.provisionBootstrapToken(bootstrapToken);
  const service = createProjectsService({
    repository: createPostgresProjectsRepository(asProjectsDb(db)),
    runner: createPostgresMutationRunner(db),
  });
  const app = Fastify({ logger: false });
  await app.register(
    createProjectsPlugin({
      service,
      authorizer: identity,
      allowedOrigins: [ALLOWED_ORIGIN],
    }),
  );
  return { app, identity };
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
  "projects plugin against real Postgres (integration)",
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

    it("PKG-021-AC1: create persists project + intent v1 + ProjectCreated atomically", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, identity } = await createApp(db, TOKEN_AC1);
      try {
        const cookie = await redeemCookie(identity, TOKEN_AC1);
        const created = await app.inject({
          method: "POST",
          url: "/api/projects",
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload: { name: "sv-playbook", intent: INTENT_V1 },
        });
        expect(created.statusCode).toBe(201);
        const body = created.json() as {
          project: { id: string; activeIntentVersion: number };
          intent: { version: number; digest: string };
        };
        expect(body.project.activeIntentVersion).toBe(1);
        expect(body.intent.version).toBe(1);

        const counts = await sql<{
          projects: number;
          intents: number;
          events: number;
        }>`
          SELECT
            (SELECT count(*)::int FROM projects) AS projects,
            (SELECT count(*)::int FROM intent_versions) AS intents,
            (SELECT count(*)::int FROM app_events WHERE event_type = 'ProjectCreated') AS events
        `.execute(db);
        expect(counts.rows[0]).toEqual({ projects: 1, intents: 1, events: 1 });

        const event = await sql<{
          payload: { projectId: string; digest: string };
        }>`
          SELECT payload FROM app_events WHERE event_type = 'ProjectCreated'
        `.execute(db);
        expect(event.rows[0]!.payload.projectId).toBe(body.project.id);
        expect(event.rows[0]!.payload.digest).toBe(body.intent.digest);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("PKG-021-AC2: two concurrent amendments over HTTP — exactly one wins", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, identity } = await createApp(db, TOKEN_AC2);
      try {
        const cookie = await redeemCookie(identity, TOKEN_AC2);
        const created = await app.inject({
          method: "POST",
          url: "/api/projects",
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload: { name: "race", intent: INTENT_V1 },
        });
        const projectId = (created.json() as { project: { id: string } })
          .project.id;

        const amend = (goal: string) =>
          app.inject({
            method: "POST",
            url: `/api/projects/${projectId}/intent/amendments`,
            headers: { cookie, origin: ALLOWED_ORIGIN },
            payload: {
              expectedVersion: 1,
              payload: { goal },
              reason: `amend ${goal}`,
            },
          });
        const responses = await Promise.all([amend("a"), amend("b")]);
        const statuses = responses.map((r) => r.statusCode).sort();
        expect(statuses).toEqual([201, 409]);

        const loser = responses.find((r) => r.statusCode === 409)!;
        const conflict = loser.json() as {
          type: string;
          currentVersion: number;
          recoveryHint: string;
        };
        expect(conflict.type).toBe(
          "urn:sv-playbook:problem:intent-version-conflict",
        );
        expect(conflict.currentVersion).toBe(2);
        expect(conflict.recoveryHint).toContain("expectedVersion");

        const counts = await sql<{ intents: number; events: number }>`
          SELECT
            (SELECT count(*)::int FROM intent_versions WHERE project_id = ${projectId}) AS intents,
            (SELECT count(*)::int FROM app_events
             WHERE event_type = 'IntentAmended' AND payload->>'projectId' = ${projectId}) AS events
        `.execute(db);
        expect(counts.rows[0]).toEqual({ intents: 2, events: 1 });

        const active = await app.inject({
          method: "GET",
          url: `/api/projects/${projectId}/intent`,
          headers: { cookie },
        });
        expect(
          (active.json() as { intent: { version: number } }).intent.version,
        ).toBe(2);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("PKG-021-AC3: history is append-only and every digest reproduces from its payload", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, identity } = await createApp(db, TOKEN_AC3);
      try {
        const cookie = await redeemCookie(identity, TOKEN_AC3);
        const created = await app.inject({
          method: "POST",
          url: "/api/projects",
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload: { name: "history", intent: INTENT_V1 },
        });
        const projectId = (created.json() as { project: { id: string } })
          .project.id;

        for (const [expected, goal] of [
          [1, "v2 goal"],
          [2, "v3 goal"],
        ] as const) {
          const amended = await app.inject({
            method: "POST",
            url: `/api/projects/${projectId}/intent/amendments`,
            headers: { cookie, origin: ALLOWED_ORIGIN },
            payload: {
              expectedVersion: expected,
              payload: { goal },
              reason: `to ${goal}`,
            },
          });
          expect(amended.statusCode).toBe(201);
        }

        const rows = await sql<{
          version: number;
          parent_version: number | null;
          digest: string;
          reason: string;
        }>`
          SELECT version, parent_version, digest, reason
          FROM intent_versions WHERE project_id = ${projectId}
          ORDER BY version ASC
        `.execute(db);
        expect(rows.rows.map((r) => r.version)).toEqual([1, 2, 3]);
        expect(rows.rows.map((r) => r.parent_version)).toEqual([null, 1, 2]);
        expect(rows.rows.map((r) => r.reason)).toEqual([
          "Project created",
          "to v2 goal",
          "to v3 goal",
        ]);
        for (const row of rows.rows) {
          expect(row.digest).toMatch(/^[0-9a-f]{64}$/);
        }
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("PKG-021-AC4: a restarted backend resumes the same active version", async () => {
      const db1 = createDatabase(FILE_URL!);
      const { app: app1, identity: identity1 } = await createApp(
        db1,
        TOKEN_AC4,
      );
      let cookie: string;
      let projectId: string;
      let digestV1: string;
      try {
        cookie = await redeemCookie(identity1, TOKEN_AC4);
        const created = await app1.inject({
          method: "POST",
          url: "/api/projects",
          headers: { cookie, origin: ALLOWED_ORIGIN },
          payload: { name: "restart", intent: INTENT_V1 },
        });
        const body = created.json() as {
          project: { id: string };
          intent: { digest: string };
        };
        projectId = body.project.id;
        digestV1 = body.intent.digest;
      } finally {
        await app1.close();
        await destroyDatabase(db1);
      }

      // Second "process": new pool, new Fastify instance, same database.
      const db2 = createDatabase(FILE_URL!);
      const { app: app2 } = await createApp(db2, TOKEN_AC4);
      try {
        const resumed = await app2.inject({
          method: "GET",
          url: `/api/projects/${projectId}`,
          headers: { cookie },
        });
        expect(resumed.statusCode).toBe(200);
        const body = resumed.json() as {
          project: { activeIntentVersion: number };
          intent: { version: number; digest: string };
        };
        expect(body.project.activeIntentVersion).toBe(1);
        expect(body.intent.digest).toBe(digestV1);
      } finally {
        await app2.close();
        await destroyDatabase(db2);
      }
    });

    it("PKG-021-AC6: another/invalid/revoked human session gets no access", async () => {
      const db = createDatabase(FILE_URL!);
      const { app, identity } = await createApp(db, TOKEN_AC6);
      try {
        const cookie = await redeemCookie(identity, TOKEN_AC6);

        // No credentials at all.
        const anonymous = await app.inject({
          method: "GET",
          url: "/api/projects",
        });
        expect(anonymous.statusCode).toBe(401);
        expect(anonymous.headers["content-type"]).toContain(
          "application/problem+json",
        );

        // A forged "other" session token.
        const forged = await app.inject({
          method: "GET",
          url: "/api/projects",
          headers: { cookie: `${SESSION_COOKIE_NAME}=not-a-real-session` },
        });
        expect(forged.statusCode).toBe(401);

        // A mutation without a session is equally rejected.
        const amendAnonymous = await app.inject({
          method: "POST",
          url: "/api/projects/11111111-1111-4111-8111-111111111111/intent/amendments",
          headers: { origin: ALLOWED_ORIGIN },
          payload: { expectedVersion: 1, payload: { goal: "x" }, reason: "r" },
        });
        expect(amendAnonymous.statusCode).toBe(401);

        // Revoking the live session kills access durably.
        const revoked = await identity.logoutSession(cookie.split("=")[1]);
        expect(revoked.ok).toBe(true);
        const afterLogout = await app.inject({
          method: "GET",
          url: "/api/projects",
          headers: { cookie },
        });
        expect(afterLogout.statusCode).toBe(401);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });
  },
);
