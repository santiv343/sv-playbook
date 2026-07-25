import pg from "pg";
import { describe, expect, it } from "vitest";

import {
  checkDatabaseReachable,
  createDatabase,
  destroyDatabase,
} from "./connection.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Reachability is checked against the maintenance database, which always
// exists regardless of the test database's lifecycle.
function maintenanceUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

describe.runIf(TEST_DATABASE_URL)("postgres connection (integration)", () => {
  it("reports reachable against a live Postgres", async () => {
    const db = createDatabase(maintenanceUrl(TEST_DATABASE_URL!));
    try {
      expect(await checkDatabaseReachable(db)).toBe(true);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("reports unreachable against a closed port without throwing", async () => {
    const db = createDatabase("postgres://svp:svp@127.0.0.1:54999/svp");
    try {
      expect(await checkDatabaseReachable(db)).toBe(false);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("survives the server terminating idle pool connections", async () => {
    const url = new URL(maintenanceUrl(TEST_DATABASE_URL!));
    url.searchParams.set("application_name", "svp-conn-test");
    const db = createDatabase(url.toString());
    try {
      expect(await checkDatabaseReachable(db)).toBe(true);
      // Simulate postgres going away: terminate this pool's connections
      // server-side (scoped by application_name so parallel test files are
      // unaffected). Without an idle-client error listener this kills the
      // process; with it, the pool reconnects on the next query.
      const admin = new pg.Client(maintenanceUrl(TEST_DATABASE_URL!));
      await admin.connect();
      await admin.query(
        "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'svp-conn-test'",
      );
      await admin.end();
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(await checkDatabaseReachable(db)).toBe(true);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("destroys the pool on shutdown", async () => {
    const db = createDatabase(maintenanceUrl(TEST_DATABASE_URL!));
    expect(await checkDatabaseReachable(db)).toBe(true);
    await destroyDatabase(db);
    expect(await checkDatabaseReachable(db)).toBe(false);
  });
});
