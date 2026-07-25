import { sql } from "kysely";
import type { Kysely } from "kysely";
import Fastify, { type FastifyInstance } from "fastify";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import { createIdentityService } from "../application/identity-service.js";
import type { IdentityDatabaseSchema } from "../infrastructure/identity-database.js";
import { createPostgresIdentityRepository } from "../infrastructure/postgres-identity-repository.js";
import { createAuthPlugin } from "./auth-plugin.js";

// PKG-029 extends the platform DatabaseSchema with HumanSessionsTable (the
// identity-owned slice); until then this cast is the documented seam.
function asIdentityDb(db: Database): Kysely<IdentityDatabaseSchema> {
  return db as unknown as Kysely<IdentityDatabaseSchema>;
}

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_identity_plugin`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

// One bootstrap token per test: a consumed one-use token is never// resurrected, and all three tests share this file's database.
const TOKEN_AC1 = "bootstrap-token-ac1-with-enough-entropy-012345678";
const TOKEN_RESTART = "bootstrap-token-restart-enough-entropy-0123456";
const TOKEN_LOGOUT = "bootstrap-token-logout-enough-entropy-01234567";
const ALLOWED_ORIGIN = "http://localhost:18080";

// Builds the app the way the composition root will (PKG-029 wires this):
// Postgres repository + identity service + auth plugin.
async function createApp(
  db: Database,
  bootstrapToken: string,
): Promise<FastifyInstance> {
  const service = createIdentityService({
    repository: createPostgresIdentityRepository(asIdentityDb(db)),
    now: () => new Date(),
    sessionTtlMs: 3_600_000,
  });
  await service.provisionBootstrapToken(bootstrapToken);
  const app = Fastify({ logger: false });
  await app.register(
    createAuthPlugin({
      service,
      allowedOrigins: [ALLOWED_ORIGIN],
      secureCookies: false,
    }),
  );
  return app;
}

function sessionCookieFrom(setCookie: string | string[] | undefined): string {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  expect(header).toBeDefined();
  return header!;
}

describe.runIf(FILE_URL)(
  "auth plugin against real Postgres (integration)",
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

    it("AC1/AC2: one session per token, durable in Postgres; replay fails", async () => {
      const db = createDatabase(FILE_URL!);
      const token = TOKEN_AC1;
      const app = await createApp(db, token);
      try {
        const redeemed = await app.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          headers: { origin: ALLOWED_ORIGIN },
          payload: { token },
        });
        expect(redeemed.statusCode).toBe(201);

        const count = await sql<{ count: string }>`
        SELECT count(*)::text AS count FROM human_sessions WHERE kind = 'session'
      `.execute(db);
        expect(count.rows[0]!.count).toBe("1");

        const replay = await app.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          headers: { origin: ALLOWED_ORIGIN },
          payload: { token },
        });
        expect(replay.statusCode).toBe(401);
      } finally {
        await app.close();
        await destroyDatabase(db);
      }
    });

    it("AC6: a restarted backend keeps the live session (durability)", async () => {
      // First "process": redeem and hold the cookie.
      const db1 = createDatabase(FILE_URL!);
      const token = TOKEN_RESTART;
      const app1 = await createApp(db1, token);
      let cookie: string;
      try {
        const redeemed = await app1.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          headers: { origin: ALLOWED_ORIGIN },
          payload: { token },
        });
        expect(redeemed.statusCode).toBe(201);
        cookie = sessionCookieFrom(redeemed.headers["set-cookie"]);
      } finally {
        await app1.close();
        await destroyDatabase(db1);
      }

      // Second "process": new connection pool, new Fastify instance, same DB.
      const db2 = createDatabase(FILE_URL!);
      const app2 = await createApp(db2, token);
      try {
        const session = await app2.inject({
          method: "GET",
          url: "/api/auth/session",
          headers: { cookie },
        });
        expect(session.statusCode).toBe(200);

        // Provisioning the same token on restart must not resurrect redemption.
        const replay = await app2.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          headers: { origin: ALLOWED_ORIGIN },
          payload: { token },
        });
        expect(replay.statusCode).toBe(401);
      } finally {
        await app2.close();
        await destroyDatabase(db2);
      }
    });

    it("AC5: logout revokes durably across connections", async () => {
      const db1 = createDatabase(FILE_URL!);
      const token = TOKEN_LOGOUT;
      const app1 = await createApp(db1, token);
      let cookie: string;
      try {
        const redeemed = await app1.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          headers: { origin: ALLOWED_ORIGIN },
          payload: { token },
        });
        cookie = sessionCookieFrom(redeemed.headers["set-cookie"]);
        const logout = await app1.inject({
          method: "POST",
          url: "/api/auth/logout",
          headers: { origin: ALLOWED_ORIGIN, cookie },
        });
        expect(logout.statusCode).toBe(200);
      } finally {
        await app1.close();
        await destroyDatabase(db1);
      }

      const db2 = createDatabase(FILE_URL!);
      const app2 = await createApp(db2, token);
      try {
        const session = await app2.inject({
          method: "GET",
          url: "/api/auth/session",
          headers: { cookie },
        });
        expect(session.statusCode).toBe(401);
      } finally {
        await app2.close();
        await destroyDatabase(db2);
      }
    });
  },
);
