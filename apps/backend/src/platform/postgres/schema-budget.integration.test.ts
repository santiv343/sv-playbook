import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { createDatabase, destroyDatabase } from "./connection.js";
import { migrateToLatest } from "./migrator.js";
import {
  listPublicTables,
  MIGRATOR_METADATA_TABLES,
  partitionTables,
  readAuthorizedApplicationTables,
} from "./schema-budget.js";

// Schema budget gate (PKG-029, contract §6 + §21): every application table
// in the integrated schema must be authorized by the §6 manifest, migrator
// metadata is reported separately, and the integrated table set matches the
// declared slice budget exactly. Adding a table without updating the
// manifest (or the budget declaration) fails this test.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_schema_budget`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

describe.runIf(FILE_URL)("schema budget (integration)", () => {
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

  it("the §6 manifest authorizes exactly the expected 20 tables", async () => {
    const authorized = await readAuthorizedApplicationTables();
    expect(authorized.size).toBe(20);
    for (const table of [
      "projects",
      "intent_versions",
      "human_sessions",
      "app_events",
    ]) {
      expect(authorized.has(table)).toBe(true);
    }
  });

  it("integrated tables match the slice budget; metadata is reported apart", async () => {
    const db = createDatabase(FILE_URL!);
    try {
      await migrateToLatest(db);
      const { application, metadata } = partitionTables(
        await listPublicTables(db),
      );

      expect(metadata).toEqual([...MIGRATOR_METADATA_TABLES].sort());

      // Every application table must be authorized by contract §6; an
      // unknown table fails here and demands a manifest update first.
      const authorized = await readAuthorizedApplicationTables();
      const unauthorized = application.filter((t) => !authorized.has(t));
      expect(unauthorized).toEqual([]);

      // The slice budget: exactly the tables of the packages integrated so
      // far (PKG-101 added the jobs manifest rows #8–#11). A package that
      // legitimately adds a manifest table updates the budget declaration
      // in schema-budget.ts in the same change.
      expect(application).toEqual([
        "app_events",
        "artifacts",
        "candidates",
        "conversation_messages",
        "conversations",
        "delegation_grants",
        "human_proposals",
        "human_sessions",
        "intent_versions",
        "job_attempts",
        "job_events",
        "job_steps",
        "jobs",
        "projects",
        "sprints",
        "task_dependencies",
        "tasks",
        "workspaces",
      ]);
    } finally {
      await destroyDatabase(db);
    }
  });
});
