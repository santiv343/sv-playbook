import pg from "pg";
import { Kysely, PostgresDialect } from "kysely";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
} from "../../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../../platform/postgres/migrator.js";
import type { WorkspaceRecord } from "../application/workspaces-repository.js";
import { createPostgresWorkspacesRepository } from "./postgres-workspaces-repository.js";
import type { WorkspacesDatabaseSchema } from "./workspaces-database.js";

// Repository against real Postgres (PKG-300). AC1/AC10: two concurrent
// callers racing to move the SAME workspace/task must never both win — the
// CAS UPDATE ... WHERE version = expected is the mechanism, proven here
// first against a naive (vulnerable) read-then-write to show the actual
// race, then against the real CAS transition.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_workspaces_repository`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function workspaceRecord(
  overrides: Partial<WorkspaceRecord> = {},
): WorkspaceRecord {
  const now = new Date("2026-07-25T00:00:00.000Z");
  return {
    id: crypto.randomUUID(),
    taskId: crypto.randomUUID(),
    attemptId: crypto.randomUUID(),
    jobId: crypto.randomUUID(),
    relativeRef: ".worktrees/task-x/attempt-1",
    baseSha: "a".repeat(40),
    targetSha: null,
    status: "provisioning",
    version: 1,
    leaseOwner: null,
    leaseExpiresAt: null,
    cleanupEvidence: null,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

describe.runIf(FILE_URL)("postgres workspaces repository (integration)", () => {
  let workspacesDb: Kysely<WorkspacesDatabaseSchema>;

  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();

    const migrationDb = createDatabase(FILE_URL!);
    await migrateToLatest(migrationDb);
    await destroyDatabase(migrationDb);

    workspacesDb = new Kysely<WorkspacesDatabaseSchema>({
      dialect: new PostgresDialect({
        pool: new pg.Pool({ connectionString: FILE_URL }),
      }),
    });
  });

  afterAll(async () => {
    await workspacesDb.destroy();
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  beforeEach(async () => {
    await workspacesDb.deleteFrom("workspaces").execute();
  });

  it("inserts and reads back a workspace record", async () => {
    const repo = createPostgresWorkspacesRepository(workspacesDb);
    const record = workspaceRecord();
    await repo.insert(undefined, record);

    const found = await repo.getById(record.id);
    expect(found?.relativeRef).toBe(record.relativeRef);
    expect(found?.status).toBe("provisioning");
    expect(found?.version).toBe(1);
  });

  it("transitionStatus succeeds only when the expected version matches (CAS)", async () => {
    const repo = createPostgresWorkspacesRepository(workspacesDb);
    const record = workspaceRecord();
    await repo.insert(undefined, record);

    const moved = await repo.transitionStatus(undefined, {
      id: record.id,
      expectedVersion: 1,
      to: "active",
    });
    expect(moved?.status).toBe("active");
    expect(moved?.version).toBe(2);

    // Stale version now fails (CAS rejects it, returns null).
    const stale = await repo.transitionStatus(undefined, {
      id: record.id,
      expectedVersion: 1,
      to: "cleaning",
    });
    expect(stale).toBeNull();
  });

  // ── RED: the vulnerable read-then-write race ────────────────────────
  it("RED: a naive read-then-write transition lets two concurrent callers both win", async () => {
    const record = workspaceRecord();
    await workspacesDb
      .insertInto("workspaces")
      .values({
        id: record.id,
        task_id: record.taskId,
        attempt_id: record.attemptId,
        job_id: record.jobId,
        relative_ref: record.relativeRef,
        base_sha: record.baseSha,
        target_sha: record.targetSha,
        status: record.status,
        version: record.version,
        lease_owner: record.leaseOwner,
        lease_expires_at: record.leaseExpiresAt,
        cleanup_evidence: null,
        created_at: record.createdAt,
        updated_at: record.updatedAt,
      })
      .execute();

    // Naive claim: SELECT current status, sleep (simulating real work
    // between read and write), then UPDATE unconditionally — no CAS. This
    // is the exact vulnerable pattern the package spec forbids.
    async function naiveClaim(): Promise<boolean> {
      const row = await workspacesDb
        .selectFrom("workspaces")
        .selectAll()
        .where("id", "=", record.id)
        .where("status", "=", "provisioning")
        .executeTakeFirst();
      if (!row) return false;
      await new Promise((resolve) => setTimeout(resolve, 25));
      await workspacesDb
        .updateTable("workspaces")
        .set({ status: "active", updated_at: new Date() })
        .where("id", "=", record.id)
        .execute();
      return true;
    }

    const [a, b] = await Promise.all([naiveClaim(), naiveClaim()]);
    // BOTH callers observe "provisioning" before either writes, so BOTH
    // report success — this is the actual racy/vulnerable behavior.
    expect(a && b).toBe(true);
  });

  // ── GREEN: the real CAS prevents the same race ──────────────────────
  it("GREEN: two concurrent CAS transitions on the same workspace — exactly one wins", async () => {
    const repo = createPostgresWorkspacesRepository(workspacesDb);
    const record = workspaceRecord();
    await repo.insert(undefined, record);

    const [a, b] = await Promise.all([
      repo.transitionStatus(undefined, {
        id: record.id,
        expectedVersion: 1,
        to: "active",
      }),
      repo.transitionStatus(undefined, {
        id: record.id,
        expectedVersion: 1,
        to: "active",
      }),
    ]);

    const winners = [a, b].filter((r) => r !== null);
    expect(winners).toHaveLength(1);

    const final = await repo.getById(record.id);
    expect(final?.version).toBe(2);
  });
});
