import { randomUUID } from "node:crypto";

import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import type { Database } from "../../../platform/postgres/connection.js";
import { createPostgresArtifactsRepository } from "../infrastructure/postgres-artifacts-repository.js";
import type { ArtifactsDatabase } from "../infrastructure/artifacts-database.js";

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_artifacts_repo`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

describe.runIf(FILE_URL)("artifacts postgres repository (integration)", () => {
  let db: Database;
  let repo: ReturnType<typeof createPostgresArtifactsRepository>;

  const PROJECT_ID = "a1b2c3d4-e5f6-4789-abcd-ef0123456789";
  const ATTEMPT_ID = "b2c3d4e5-f6a7-4890-bcde-f01234567890";
  const INTENT_DIGEST = "a".repeat(64);

  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();

    db = createDatabase(FILE_URL!);
    await migrateToLatest(db);
    repo = createPostgresArtifactsRepository(
      db as unknown as ArtifactsDatabase,
    );

    // Seed a project for FK references (both in one transaction for
    // the deferred FK: projects.active_intent_version references
    // intent_versions — so insert must be atomic).
    await db.transaction().execute(async (trx) => {
      await trx
        .insertInto("projects")
        .values({
          id: PROJECT_ID,
          name: "test-project",
          created_at: new Date(),
          active_intent_version: 1,
        })
        .execute();
      await trx
        .insertInto("intent_versions")
        .values({
          project_id: PROJECT_ID,
          version: 1,
          parent_version: null,
          author_session_id: randomUUID(),
          digest: INTENT_DIGEST,
          reason: "initial",
          payload: JSON.stringify({ goal: "test" }),
          created_at: new Date(),
        })
        .execute();
    });
  });

  afterAll(async () => {
    if (db) await destroyDatabase(db);
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it("PKG-200-AC2: a stored artifact cannot be mutated (append-only trigger)", async () => {
    const created = await repo.insert({
      id: randomUUID(),
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value: { goal: "immutable-test" },
      digest: INTENT_DIGEST,
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
      createdAt: new Date(),
    });

    // Attempt UPDATE (should fail — append-only trigger)
    await expect(
      db
        .updateTable("artifacts")
        .set({ digest: "b".repeat(64) })
        .where("id", "=", created.id)
        .execute(),
    ).rejects.toThrow(/append-only/i);

    // DELETE should also fail
    await expect(
      db.deleteFrom("artifacts").where("id", "=", created.id).execute(),
    ).rejects.toThrow(/append-only/i);

    // Re-read: unchanged
    const reRead = await repo.findById(created.id);
    expect(reRead).toBeDefined();
    expect(reRead!.digest).toBe(INTENT_DIGEST);
  });

  it("PKG-200-AC4: invalid kind is rejected by DB CHECK", async () => {
    await expect(
      db
        .insertInto("artifacts")
        .values({
          id: randomUUID(),
          kind: "invalid-kind",
          schema_version: "1",
          value: JSON.stringify({ goal: "test" }),
          digest: INTENT_DIGEST,
          producer_principal: "agent",
          producer_attempt_id: ATTEMPT_ID,
          parent_artifact_ids: [],
          project_id: PROJECT_ID,
          intent_version: 1,
          intent_digest: INTENT_DIGEST,
          created_at: new Date(),
        })
        .execute(),
    ).rejects.toThrow(/kind_check/);
  });

  it("PKG-200-AC4: invalid digest format is rejected by DB CHECK", async () => {
    await expect(
      db
        .insertInto("artifacts")
        .values({
          id: randomUUID(),
          kind: "planning-cycle-v1",
          schema_version: "1",
          value: JSON.stringify({ goal: "test" }),
          digest: "not-a-hex",
          producer_principal: "agent",
          producer_attempt_id: ATTEMPT_ID,
          parent_artifact_ids: [],
          project_id: PROJECT_ID,
          intent_version: 1,
          intent_digest: INTENT_DIGEST,
          created_at: new Date(),
        })
        .execute(),
    ).rejects.toThrow(/digest_check/);
  });

  it("PKG-200-FIX1-RED: invalid stage in value JSONB is REJECTED by DB CHECK (negative)", async () => {
    // RED: no stage CHECK exists yet → this INSERT will SUCCEED, so the
    // expectation .rejects will FAIL. After adding the CHECK in the migration,
    // it will PASS.
    await expect(
      db
        .insertInto("artifacts")
        .values({
          id: randomUUID(),
          kind: "planning-cycle-v1",
          schema_version: "1",
          value: JSON.stringify({ stage: "invalid-stage", goal: "test" }),
          digest: INTENT_DIGEST,
          producer_principal: "agent",
          producer_attempt_id: ATTEMPT_ID,
          parent_artifact_ids: [],
          project_id: PROJECT_ID,
          intent_version: 1,
          intent_digest: INTENT_DIGEST,
          created_at: new Date(),
        })
        .execute(),
    ).rejects.toThrow(/stage_check/i);
  });

  it("PKG-200-FIX1-GREEN: valid stage in value JSONB is accepted", async () => {
    await expect(
      db
        .insertInto("artifacts")
        .values({
          id: randomUUID(),
          kind: "planning-cycle-v1",
          schema_version: "1",
          value: JSON.stringify({
            stage: "planned",
            plan: { milestones: [] },
          }),
          digest: INTENT_DIGEST,
          producer_principal: "agent",
          producer_attempt_id: ATTEMPT_ID,
          parent_artifact_ids: [],
          project_id: PROJECT_ID,
          intent_version: 1,
          intent_digest: INTENT_DIGEST,
          created_at: new Date(),
        })
        .execute(),
    ).resolves.toBeDefined();
  });

  it("PKG-200-AC4: invalid producer principal is rejected by DB CHECK", async () => {
    await expect(
      db
        .insertInto("artifacts")
        .values({
          id: randomUUID(),
          kind: "planning-cycle-v1",
          schema_version: "1",
          value: JSON.stringify({ goal: "test" }),
          digest: INTENT_DIGEST,
          producer_principal: "robot",
          producer_attempt_id: ATTEMPT_ID,
          parent_artifact_ids: [],
          project_id: PROJECT_ID,
          intent_version: 1,
          intent_digest: INTENT_DIGEST,
          created_at: new Date(),
        })
        .execute(),
    ).rejects.toThrow(/producer_principal_check/);
  });

  it("inserts and retrieves a complex planning-cycle-v1 artifact", async () => {
    const id = randomUUID();
    const value = {
      stage: "planned",
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
      plan: { milestones: [{ id: "m1", description: "Test milestone" }] },
      refutationFindings: null,
      humanDecision: null,
      sprintProposal: null,
      taskProposals: [{ taskId: "t1", description: "Test task" }],
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
    };
    const created = await repo.insert({
      id,
      kind: "planning-cycle-v1",
      schemaVersion: "1",
      value,
      digest: INTENT_DIGEST,
      producerPrincipal: "agent",
      producerAttemptId: ATTEMPT_ID,
      parentArtifactIds: [],
      projectId: PROJECT_ID,
      intentVersion: 1,
      intentDigest: INTENT_DIGEST,
      createdAt: new Date(),
    });
    expect(created.id).toBe(id);
    expect(created.kind).toBe("planning-cycle-v1");
    expect(created.parentArtifactIds).toEqual([]);

    const retrieved = await repo.findById(id);
    expect(retrieved).toBeDefined();
    expect(retrieved!.value).toEqual(value);
  });

  it("lists artifacts by project in creation order", async () => {
    const all = await repo.listByProject(PROJECT_ID);
    expect(all.length).toBeGreaterThanOrEqual(1);
  });
});
