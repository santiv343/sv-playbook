import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDatabase, destroyDatabase } from "./connection.js";
import {
  createMigrator,
  getMigrationStatus,
  migrateToLatest,
  migrationsPath,
} from "./migrator.js";
import {
  listPublicTables,
  MIGRATOR_METADATA_TABLES,
  partitionTables,
  readAuthorizedApplicationTables,
} from "./schema-budget.js";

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

  it("creates only migrator metadata and manifest-authorized tables", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      await migrateToLatest(db);
      // Derived from contract §6 via schema-budget.ts (PKG-029): no
      // hand-maintained table list here. The exact integrated-table budget
      // for the slice is asserted in schema-budget.integration.test.ts.
      const { application, metadata } = partitionTables(
        await listPublicTables(db),
      );
      expect(metadata).toEqual([...MIGRATOR_METADATA_TABLES].sort());
      const authorized = await readAuthorizedApplicationTables();
      expect(application.every((table) => authorized.has(table))).toBe(true);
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
