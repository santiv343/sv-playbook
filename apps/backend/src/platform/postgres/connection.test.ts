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

  it("destroys the pool on shutdown", async () => {
    const db = createDatabase(maintenanceUrl(TEST_DATABASE_URL!));
    expect(await checkDatabaseReachable(db)).toBe(true);
    await destroyDatabase(db);
    expect(await checkDatabaseReachable(db)).toBe(false);
  });
});
