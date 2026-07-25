import { sql } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDatabase, destroyDatabase } from "./connection.js";
import {
  createMigrator,
  getMigrationStatus,
  migrateToLatest,
  migrationsPath,
} from "./migrator.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_migrator`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

describe.runIf(FILE_URL)("postgres migrator (integration)", () => {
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

  it("reports the foundation migration pending before migrate, executed after", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      const before = await getMigrationStatus(db);
      expect(before.pending).toContain("0001_foundation");
      expect(before.executed).not.toContain("0001_foundation");

      const result = await migrateToLatest(db);
      expect(result.ok).toBe(true);

      const after = await getMigrationStatus(db);
      expect(after.executed).toContain("0001_foundation");
      expect(after.pending).toEqual([]);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("creates migrator metadata plus the application tables of integrated packages", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      await migrateToLatest(db);
      const result = await sql<{ table_name: string }>`
        SELECT table_name FROM information_schema.tables
        WHERE table_schema = 'public' ORDER BY table_name
      `.execute(db);
      const names = result.rows.map((r) => r.table_name);
      // app_events: PKG-022 (migration 012). human_sessions: PKG-020
      // (identity, migration 010). intent_versions + projects: PKG-021
      // (migration 020). kysely_*: migrator metadata, reported separately
      // from the schema budget (contract §6).
      expect(names).toEqual([
        "app_events",
        "human_sessions",
        "intent_versions",
        "kysely_migration",
        "kysely_migration_lock",
        "projects",
      ]);
    } finally {
      await destroyDatabase(db);
    }
  });

  it("migrator resolves its migrations folder", () => {
    const migrator = createMigrator(createDatabase(FILE_URL!));
    expect(migrator).toBeDefined();
    expect(migrationsPath()).toMatch(/migrations\/?$/);
  });
});
