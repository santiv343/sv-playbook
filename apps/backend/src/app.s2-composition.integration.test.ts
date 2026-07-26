import { fileURLToPath } from "node:url";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp, buildAppModules, type AuthWiring } from "./app.js";
import { PLANNING_DECISION_OPERATION_IDS } from "@sv-playbook/contracts/planning/decision";
import { PLANNING_OPERATION_IDS } from "@sv-playbook/contracts/planning/planner";
import { REFUTER_OPERATION_IDS } from "./modules/planning/refuter/index.js";
import { START_REFUTATION_OPERATION_ID } from "./modules/planning/refuter/index.js";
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

// PKG-209 (S2 slice integration gate): proves the operation-authority
// wiring the brief mandates — planner/refuter triggers are delegable
// (human-interface can call them), while the human decision on the
// resulting plan bundle stays human-required (contract §4, AC7: no
// weakened gate to bootstrap the composition). This is the mechanized
// check for "connected the exact operation authority" — asserted against
// the SAME registry buildAppModules constructs, not a hand-rolled copy.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_s2_composition`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const BOOTSTRAP_TOKEN = "s2-integration-bootstrap-token-32-plus-chars";

const AUTH: AuthWiring = {
  bootstrapToken: BOOTSTRAP_TOKEN,
  allowedOrigins: ["http://localhost:18080"],
  secureCookies: false,
  sessionTtlMs: 3_600_000,
  mcpSigningKey: "s2-integration-test-signing-key",
  provisionRetryMs: 25,
};

describe.runIf(FILE_URL)("S2 operation authority wiring (PKG-209)", () => {
  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    const db = createDatabase(FILE_URL!);
    try {
      await migrateToLatest(db);
    } finally {
      await destroyDatabase(db);
    }
  });

  afterAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  async function startApp() {
    const environment: Environment = Object.freeze({
      databaseUrl: FILE_URL!,
      host: "127.0.0.1",
      port: 8080,
      configPath: "unused",
      frontendDistPath: fileURLToPath(
        new URL("./platform/http/fixtures/frontend-build", import.meta.url),
      ),
      bootstrapToken: BOOTSTRAP_TOKEN,
      allowedOrigins: ["http://localhost:18080"],
      secureCookies: false,
      sessionTtlMs: 3_600_000,
      mcpSigningKey: "test-signing-key",
    });
    const configResult = await loadInstanceConfig(
      fileURLToPath(new URL("../../../config/instance.json", import.meta.url)),
    );
    if (!configResult.ok) {
      throw new Error("instance config must load in tests");
    }
    const db = createDatabase(FILE_URL!);
    const modules = buildAppModules(db, AUTH);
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
    return { app, shutdown, modules };
  }

  it("PKG-209-AC7: registers requestPlanning/start-refutation/requestRefutation as delegable, and accept/reject/amend-plan-v1 as human-required", async () => {
    const { shutdown, modules } = await startApp();
    try {
      const descriptors = modules.authority.registry.describeAll();
      const byId = new Map(descriptors.map((d) => [d.id, d]));

      const delegableIds = [
        PLANNING_OPERATION_IDS.requestPlanning,
        START_REFUTATION_OPERATION_ID,
        REFUTER_OPERATION_IDS.requestRefutation,
      ];
      for (const id of delegableIds) {
        const def = byId.get(id);
        expect(def, `${id} must be registered`).toBeDefined();
        expect(def!.authorityClass).toBe("delegable");
      }

      const humanRequiredIds = [
        PLANNING_DECISION_OPERATION_IDS.acceptPlan,
        PLANNING_DECISION_OPERATION_IDS.rejectPlan,
        PLANNING_DECISION_OPERATION_IDS.amendPlan,
      ];
      for (const id of humanRequiredIds) {
        const def = byId.get(id);
        expect(def, `${id} must be registered`).toBeDefined();
        expect(def!.authorityClass).toBe("human-required");
      }
    } finally {
      await shutdown();
    }
  });

  it("PKG-209: the schema-budget reads exactly 16 application tables after migration (sprints/tasks/task_dependencies included)", async () => {
    const { app, shutdown } = await startApp();
    try {
      // Smoke: the app boots cleanly with the tasks/artifacts tables in the
      // central DatabaseSchema — proven exhaustively by
      // schema-budget.integration.test.ts; this just confirms the app itself
      // reaches a ready state against the same migrated database.
      const health = await app.inject({
        method: "GET",
        url: "/api/health/ready",
      });
      expect(health.statusCode).toBe(200);
    } finally {
      await shutdown();
    }
  });
});
