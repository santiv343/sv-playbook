import { fileURLToPath } from "node:url";

import {
  PROBLEM_TYPES,
  problemDetailsSchema,
} from "@sv-playbook/contracts/health";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp, buildAppModules } from "./app.js";
import type { Environment } from "./platform/config/environment.js";
import { loadInstanceConfig } from "./platform/config/instance.js";
import {
  checkDatabaseReachable,
  createDatabase,
  destroyDatabase,
} from "./platform/postgres/connection.js";
import {
  getMigrationStatus,
  migrateToLatest,
} from "./platform/postgres/migrator.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_app`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

describe.runIf(FILE_URL)(
  "readiness against real Postgres (integration)",
  () => {
    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${dbName}`);
      await admin.end();
    });

    afterAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    });

    it("is degraded before migrate and ready after migrate", async () => {
      const environment: Environment = Object.freeze({
        databaseUrl: FILE_URL!,
        bootstrapToken: "app-integration-bootstrap-token-32-chars",
        allowedOrigins: ["http://localhost:18080"],
        secureCookies: false,
        sessionTtlMs: 3_600_000,
        mcpSigningKey: "test-signing-key",
        host: "127.0.0.1",
        port: 8080,
        configPath: "unused",
        frontendDistPath: fileURLToPath(
          new URL("./platform/http/fixtures/frontend-build", import.meta.url),
        ),
      });
      const configResult = await loadInstanceConfig(
        fileURLToPath(
          new URL("../../../config/instance.json", import.meta.url),
        ),
      );
      expect(configResult.ok).toBe(true);

      const db = createDatabase(FILE_URL!);
      const modules = buildAppModules(db, {
        bootstrapToken: environment.bootstrapToken,
        allowedOrigins: environment.allowedOrigins,
        secureCookies: environment.secureCookies,
        sessionTtlMs: environment.sessionTtlMs,
        mcpSigningKey: environment.mcpSigningKey,
        provisionRetryMs: 25,
      });
      const { app, shutdown } = await buildApp({
        environment,
        configResult,
        probes: {
          databaseReachable: () => checkDatabaseReachable(db),
          migrationStatus: () => getMigrationStatus(db),
        },
        onShutdown: [],
        modules,
      });
      try {
        const degraded = await app.inject({
          method: "GET",
          url: "/api/health/ready",
        });
        expect(degraded.statusCode).toBe(503);
        expect(problemDetailsSchema.parse(degraded.json()).type).toBe(
          PROBLEM_TYPES.migrationsPending,
        );

        // Live keeps answering while readiness is degraded.
        const live = await app.inject({
          method: "GET",
          url: "/api/health/live",
        });
        expect(live.statusCode).toBe(200);

        const migrated = await migrateToLatest(db);
        expect(migrated.ok).toBe(true);

        const ready = await app.inject({
          method: "GET",
          url: "/api/health/ready",
        });
        expect(ready.statusCode).toBe(200);
        expect(ready.json().status).toBe("ready");
      } finally {
        await shutdown();
        await destroyDatabase(db);
      }
    });
  },
);
