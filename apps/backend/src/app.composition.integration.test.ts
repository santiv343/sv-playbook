import { fileURLToPath } from "node:url";

import { appEventSchema, type AppEvent } from "@sv-playbook/contracts/events";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { buildApp, buildAppModules, type AuthWiring } from "./app.js";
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

// Composition-root integration tests (PKG-029): the REAL wiring
// (buildAppModules) against a real Postgres — identity, projects and the
// event stream composed exactly as main.ts composes them. Proves the slice
// journey bootstrap -> create project -> amend -> conflict -> SSE without
// any schema cast and without any fake.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_composition`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const BOOTSTRAP_TOKEN = "integration-bootstrap-token-with-32-plus-chars";

const AUTH: AuthWiring = {
  bootstrapToken: BOOTSTRAP_TOKEN,
  allowedOrigins: ["http://localhost:18080"],
  secureCookies: false,
  sessionTtlMs: 3_600_000,
  mcpSigningKey: "integration-test-signing-key",
  provisionRetryMs: 25,
};

describe.runIf(FILE_URL)(
  "S0 composition against real Postgres (PKG-029)",
  () => {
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
        fileURLToPath(
          new URL("../../../config/instance.json", import.meta.url),
        ),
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
      return { app, shutdown, db };
    }

    async function waitForBootstrapCookie(
      inject: (opts: Record<string, unknown>) => Promise<{
        statusCode: number;
        headers: Record<string, unknown>;
      }>,
    ): Promise<string> {
      // The bootstrap credential is provisioned by a background retry loop so
      // the app composes even while Postgres or migrations lag; wait on the
      // CONDITION (redemption succeeds), never on a fixed sleep.
      const deadline = Date.now() + 10_000;
      for (;;) {
        const res = await inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          payload: { token: BOOTSTRAP_TOKEN },
        });
        if (res.statusCode === 201) {
          const setCookie = String(res.headers["set-cookie"]);
          return setCookie.split(";")[0]!;
        }
        if (Date.now() > deadline) {
          throw new Error("bootstrap provisioning did not converge in 10s");
        }
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    }

    it("PKG-029: bootstrap -> create -> amend -> concurrent 409 -> SSE, all wired", async () => {
      const { app, shutdown, db } = await startApp();
      try {
        const cookie = await waitForBootstrapCookie(app.inject.bind(app));

        // Replay of the one-use token fails (PKG-020 behavior, through wiring).
        const replay = await app.inject({
          method: "POST",
          url: "/api/auth/bootstrap",
          payload: { token: BOOTSTRAP_TOKEN },
        });
        expect(replay.statusCode).toBe(401);

        const created = await app.inject({
          method: "POST",
          url: "/api/projects",
          headers: { cookie },
          payload: {
            name: "s0-composition",
            intent: { goal: "prove the slice" },
          },
        });
        expect(created.statusCode).toBe(201);
        const projectId = created.json().project.id as string;
        expect(created.json().project.activeIntentVersion).toBe(1);

        const amended = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/intent/amendments`,
          headers: { cookie },
          payload: {
            expectedVersion: 1,
            payload: { goal: "prove the slice, harder" },
            reason: "second take",
          },
        });
        expect(amended.statusCode).toBe(201);
        expect(amended.json().current.version).toBe(2);

        // A stale expectation is a typed 409 with usable recovery (AC3 at
        // API level; the concurrent UI flow is the Playwright evidence).
        const conflict = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/intent/amendments`,
          headers: { cookie },
          payload: {
            expectedVersion: 1,
            payload: { goal: "stale edit" },
            reason: "stale",
          },
        });
        expect(conflict.statusCode).toBe(409);
        expect(conflict.json().type).toBe(
          "urn:sv-playbook:problem:intent-version-conflict",
        );
        expect(conflict.json().currentVersion).toBe(2);
        expect(conflict.json().recoveryHint).toContain("expectedVersion");

        // Recovery is usable: retrying against the winning version succeeds.
        const retried = await app.inject({
          method: "POST",
          url: `/api/projects/${projectId}/intent/amendments`,
          headers: { cookie },
          payload: {
            expectedVersion: conflict.json().currentVersion,
            payload: { goal: "stale edit, retried" },
            reason: "stale, retried",
          },
        });
        expect(retried.statusCode).toBe(201);
        expect(retried.json().current.version).toBe(3);

        // SSE with the real session authorizer: stream opens and replays the
        // ProjectCreated and IntentAmended events committed above, in order.
        await app.listen({ host: "127.0.0.1", port: 0 });
        const address = app.server.address();
        const port = typeof address === "object" && address ? address.port : 0;

        const unauthorized = await fetch(`http://127.0.0.1:${port}/api/events`);
        expect(unauthorized.status).toBe(401);

        const controller = new AbortController();
        const response = await fetch(`http://127.0.0.1:${port}/api/events`, {
          headers: { cookie, "last-event-id": "0" },
          signal: controller.signal,
        });
        expect(response.status).toBe(200);
        expect(response.headers.get("content-type")).toContain(
          "text/event-stream",
        );

        const events: AppEvent[] = [];
        const reader = response.body!.getReader();
        const decoder = new TextDecoder();
        let buffer = "";
        const deadline = Date.now() + 10_000;
        while (events.length < 3 && Date.now() < deadline) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split("\n\n");
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const dataLine = frame
              .split("\n")
              .find((line) => line.startsWith("data: "));
            if (dataLine) {
              events.push(appEventSchema.parse(JSON.parse(dataLine.slice(6))));
            }
          }
        }
        controller.abort();

        const types = events.map((event) => event.eventType);
        expect(types).toEqual([
          "ProjectCreated",
          "IntentAmended",
          "IntentAmended",
        ]);
        const sequences = events.map((event) => event.sequence);
        expect(sequences).toEqual([...sequences].sort((a, b) => a - b));
        expect(new Set(sequences).size).toBe(sequences.length);
      } finally {
        await shutdown();
        await destroyDatabase(db);
      }
    });
  },
);
