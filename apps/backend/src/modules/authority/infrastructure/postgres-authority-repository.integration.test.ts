import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import type { DelegationGrantRecord } from "../application/authority-service.js";
import { createPostgresAuthorityRepository } from "./postgres-authority-repository.js";
import { createPostgresAuthorityRunner } from "./postgres-authority-runner.js";

// Postgres adapter integration tests (PKG-100): real migration 030 + real
// database. Proves the schema invariants (FKs, checks, CAS) and the
// repository port behavior — no fakes anywhere.

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_authority`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

const PROJECT_ID = "33333333-3333-4333-8333-333333333333";
const INTENT_DIGEST = "a".repeat(64);

const GRANT: DelegationGrantRecord = {
  id: "11111111-1111-4111-8111-111111111111",
  humanSessionId: "22222222-2222-4222-8222-222222222222",
  projectId: PROJECT_ID,
  conversationId: "44444444-4444-4444-8444-444444444444",
  role: "planner",
  operationIds: ["projects.intent.amend", "projects.list"],
  version: 1,
  createdAt: new Date("2026-07-25T12:00:00.000Z"),
  expiresAt: new Date("2026-07-26T12:00:00.000Z"),
  revokedAt: null,
};

describe.runIf(FILE_URL)("authority postgres adapter (integration)", () => {
  let db: Database;

  beforeAll(async () => {
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    db = createDatabase(FILE_URL!);
    await migrateToLatest(db);
    // Seed a project + active intent (the grant/proposal FK target), through
    // the real projects schema — in one transaction, because the
    // projects_active_intent_fk is DEFERRED and validates at commit.
    await db.transaction().execute(async (trx) => {
      await trx
        .insertInto("projects")
        .values({
          id: PROJECT_ID,
          name: "authority-it",
          created_at: new Date("2026-07-25T11:00:00.000Z"),
          active_intent_version: 1,
        })
        .execute();
      await trx
        .insertInto("intent_versions")
        .values({
          project_id: PROJECT_ID,
          version: 1,
          parent_version: null,
          author_session_id: GRANT.humanSessionId,
          digest: INTENT_DIGEST,
          reason: "Project created",
          payload: JSON.stringify({ goal: "seed" }),
          created_at: new Date("2026-07-25T11:00:00.000Z"),
        })
        .execute();
    });
  });

  afterAll(async () => {
    await destroyDatabase(db);
    const admin = new pg.Client(adminUrl(FILE_URL!));
    await admin.connect();
    const dbName = new URL(FILE_URL!).pathname.slice(1);
    await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
    await admin.end();
  });

  it("round-trips a delegation grant and enforces the project FK", async () => {
    const repository = createPostgresAuthorityRepository(db);
    const runner = createPostgresAuthorityRunner(db);

    await runner.run(async ({ exec }) => {
      await repository.insertGrant(exec, GRANT);
    });
    const found = await repository.findGrant(GRANT.id);
    expect(found).toEqual(GRANT);

    await expect(
      runner.run(async ({ exec }) => {
        await repository.insertGrant(exec, {
          ...GRANT,
          id: "11111111-1111-4111-8111-111111111112",
          projectId: "99999999-9999-4999-8999-999999999999",
        });
      }),
    ).rejects.toThrow(/delegation_grants_project_id_fkey|foreign key/i);
  });

  it("CAS revoke: exactly one winner, version bumps, double revoke loses", async () => {
    const repository = createPostgresAuthorityRepository(db);
    const runner = createPostgresAuthorityRunner(db);
    const revokedAt = new Date("2026-07-25T12:30:00.000Z");

    const won = await runner.run(({ exec }) =>
      repository.revokeGrant(exec, {
        id: GRANT.id,
        expectedVersion: 1,
        newVersion: 2,
        revokedAt,
      }),
    );
    expect(won).toBe(true);
    const after = await repository.findGrant(GRANT.id);
    expect(after!.version).toBe(2);
    expect(after!.revokedAt).toEqual(revokedAt);

    const lost = await runner.run(({ exec }) =>
      repository.revokeGrant(exec, {
        id: GRANT.id,
        expectedVersion: 1,
        newVersion: 2,
        revokedAt,
      }),
    );
    expect(lost).toBe(false);
  });

  it("proposals: insert, lock, decide, list — with status/digest checks at the storage layer", async () => {
    const repository = createPostgresAuthorityRepository(db);
    const runner = createPostgresAuthorityRunner(db);

    // A second live grant for the proposal rows below.
    await runner.run(async ({ exec }) => {
      await repository.insertGrant(exec, {
        ...GRANT,
        id: "11111111-1111-4111-8111-111111111113",
      });
    });

    const proposal = {
      id: "55555555-5555-4555-8555-555555555555",
      operationId: "projects.intent.amend",
      projectId: PROJECT_ID,
      conversationId: GRANT.conversationId,
      grantId: "11111111-1111-4111-8111-111111111113",
      grantVersion: 1,
      proposerRole: "planner" as const,
      payload: { expectedVersion: 1, payload: { goal: "x" }, reason: "r" },
      digest: "c".repeat(64),
      expectedVersion: 1,
      status: "pending" as const,
      createdAt: new Date("2026-07-25T12:00:00.000Z"),
      expiresAt: new Date("2026-07-26T12:00:00.000Z"),
      decidedAt: null,
      decidedBySessionId: null,
      decisionReason: null,
    };
    await runner.run(async ({ exec }) => {
      await repository.insertProposal(exec, proposal);
    });
    expect(await repository.findProposal(proposal.id)).toEqual(proposal);

    // lockProposal returns the row inside the transaction.
    const locked = await runner.run(({ exec }) =>
      repository.lockProposal(exec, proposal.id),
    );
    expect(locked!.status).toBe("pending");

    // The storage layer rejects an invalid status and a bad digest.
    await expect(
      db
        .insertInto("human_proposals")
        .values({
          id: "55555555-5555-4555-8555-555555555556",
          operation_id: "projects.intent.amend",
          project_id: PROJECT_ID,
          conversation_id: GRANT.conversationId,
          grant_id: "11111111-1111-4111-8111-111111111113",
          grant_version: 1,
          proposer_role: "planner",
          payload: JSON.stringify({}),
          digest: "c".repeat(64),
          expected_version: 1,
          status: "approved",
          created_at: new Date(),
          expires_at: new Date(Date.now() + 1000),
          // decided fields set so ONLY the status check can fire.
          decided_at: new Date(),
        })
        .execute(),
    ).rejects.toThrow(/human_proposals_status_check/);
    await expect(
      db
        .insertInto("human_proposals")
        .values({
          id: "55555555-5555-4555-8555-555555555557",
          operation_id: "projects.intent.amend",
          project_id: PROJECT_ID,
          conversation_id: GRANT.conversationId,
          grant_id: "11111111-1111-4111-8111-111111111113",
          grant_version: 1,
          proposer_role: "planner",
          payload: JSON.stringify({}),
          digest: "not-a-digest",
          expected_version: 1,
          status: "pending",
          created_at: new Date(),
          expires_at: new Date(Date.now() + 1000),
        })
        .execute(),
    ).rejects.toThrow(/human_proposals_digest_check/);

    // Decide: pending -> confirmed carries decider + timestamp.
    const decidedAt = new Date("2026-07-25T12:45:00.000Z");
    await runner.run(async ({ exec }) => {
      await repository.updateProposalDecision(exec, {
        id: proposal.id,
        status: "confirmed",
        decidedAt,
        decidedBySessionId: GRANT.humanSessionId,
        decisionReason: null,
      });
    });
    const decided = await repository.findProposal(proposal.id);
    expect(decided!.status).toBe("confirmed");
    expect(decided!.decidedBySessionId).toBe(GRANT.humanSessionId);

    // The pending/decided consistency check holds at the storage layer.
    await expect(
      db
        .updateTable("human_proposals")
        .set({ status: "pending" })
        .where("id", "=", proposal.id)
        .execute(),
    ).rejects.toThrow(/human_proposals_pending_consistency_check/);

    // Filters.
    expect(await repository.listProposals({ status: "confirmed" })).toHaveLength(
      1,
    );
    expect(await repository.listProposals({ status: "pending" })).toHaveLength(
      0,
    );
    expect(
      await repository.listProposals({ projectId: PROJECT_ID }),
    ).toHaveLength(1);
  });

  it("the runner emits safe events in the same transaction", async () => {
    const runner = createPostgresAuthorityRunner(db);
    await runner.run(async ({ emit }) => {
      await emit({
        eventType: "DelegationGrantCreated",
        payload: {
          grantId: GRANT.id,
          projectId: PROJECT_ID,
          conversationId: GRANT.conversationId,
          role: "planner",
          operationIds: ["projects.list"],
          expiresAt: GRANT.expiresAt.toISOString(),
        },
      });
    });
    const rows = await db
      .selectFrom("app_events")
      .selectAll()
      .where("event_type", "=", "DelegationGrantCreated")
      .execute();
    expect(rows).toHaveLength(1);
  });
});
