import { PROJECT_EVENT_TYPES } from "@sv-playbook/contracts/projects";
import { UnsafeEventPayloadError } from "@sv-playbook/contracts/events";
import { sql, type Kysely } from "kysely";
import pg from "pg";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import {
  createDatabase,
  destroyDatabase,
  type Database,
} from "../../../platform/postgres/connection.js";
import { migrateToLatest } from "../../../platform/postgres/migrator.js";
import {
  asEventDatabase,
  withMutationAndEvent,
} from "../../../platform/events/event-store.js";
import { digestIntentPayload } from "../domain/intent.js";
import {
  asProjectsTransaction,
  type ProjectsDatabaseSchema,
} from "./projects-database.js";
import { createPostgresProjectsRepository } from "./postgres-projects-repository.js";

// Repository integration tests against real Postgres (PKG-021). This file
// owns the storage-level AC evidence: atomic create (AC1), the concurrent
// CAS race (AC2), append-only + reproducible digest (AC3) and durability
// across connections (AC4).

const TEST_DATABASE_URL = process.env.SVP_TEST_DATABASE_URL;

// Own database per test file: parallel vitest files must never share a
// database they drop and recreate.
const FILE_URL = TEST_DATABASE_URL
  ? (() => {
      const url = new URL(TEST_DATABASE_URL);
      url.pathname = `${url.pathname}_projects_repo`;
      return url.toString();
    })()
  : undefined;

function adminUrl(serverUrl: string): string {
  const url = new URL(serverUrl);
  url.pathname = "/postgres";
  return url.toString();
}

function asProjectsDb(db: Database): Kysely<ProjectsDatabaseSchema> {
  return db as unknown as Kysely<ProjectsDatabaseSchema>;
}

const SESSION = "22222222-2222-4222-8222-222222222222";
const INTENT_V1 = { goal: "Ship the S0 slice", context: "local-first" };

function projectRow(id: string) {
  return {
    id,
    name: "sv-playbook",
    created_at: new Date(Date.UTC(2026, 6, 25, 12)),
    active_intent_version: 1,
  };
}

function intentRow(
  projectId: string,
  overrides?: Partial<{ version: number; parent: number | null }>,
) {
  const version = overrides?.version ?? 1;
  return {
    project_id: projectId,
    version,
    parent_version: overrides?.parent ?? (version === 1 ? null : version - 1),
    author_session_id: SESSION,
    digest: digestIntentPayload(INTENT_V1),
    reason: "Project created",
    payload: JSON.stringify(INTENT_V1),
    created_at: new Date(Date.UTC(2026, 6, 25, 12)),
  };
}

describe.runIf(FILE_URL)(
  "projects repository (integration, real Postgres)",
  () => {
    let db: Database;
    const PROJECT_ID = "11111111-1111-4111-8111-111111111111";

    beforeAll(async () => {
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.query(`CREATE DATABASE ${dbName}`);
      await admin.end();

      db = createDatabase(FILE_URL!);
      const migrated = await migrateToLatest(db);
      expect(migrated.ok).toBe(true);
    });

    afterAll(async () => {
      await destroyDatabase(db);
      const admin = new pg.Client(adminUrl(FILE_URL!));
      await admin.connect();
      const dbName = new URL(FILE_URL!).pathname.slice(1);
      await admin.query(`DROP DATABASE IF EXISTS ${dbName} WITH (FORCE)`);
      await admin.end();
    });

    beforeEach(async () => {
      // TRUNCATE does not fire the append-only row trigger (it is not an
      // application write path); it is the test-only cleanup.
      await sql`TRUNCATE projects, intent_versions, app_events`.execute(db);
    });

    it("migration 020 creates projects and intent_versions with their constraints", async () => {
      const tables = await sql<{ table_name: string }>`
      SELECT table_name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name IN ('projects', 'intent_versions')
      ORDER BY table_name
    `.execute(db);
      expect(tables.rows.map((r) => r.table_name)).toEqual([
        "intent_versions",
        "projects",
      ]);
    });

    it("creates project + intent v1 and reads back the active intent", async () => {
      const pdb = asProjectsDb(db);
      await pdb.transaction().execute(async (trx) => {
        await trx
          .insertInto("projects")
          .values(projectRow(PROJECT_ID))
          .execute();
        await trx
          .insertInto("intent_versions")
          .values(intentRow(PROJECT_ID))
          .execute();
      });

      const repo = createPostgresProjectsRepository(pdb);
      const project = await repo.findProject(PROJECT_ID);
      expect(project?.name).toBe("sv-playbook");
      expect(project?.activeIntentVersion).toBe(1);

      const active = await repo.findActiveIntent(PROJECT_ID);
      expect(active?.version).toBe(1);
      expect(active?.parentVersion).toBeNull();
      expect(active?.payload).toEqual(INTENT_V1);
      // AC3: the stored digest reproduces from the stored payload.
      expect(active?.digest).toBe(digestIntentPayload(active!.payload));
    });

    it("PKG-021-AC1: project + intent + event roll back together when the event fails", async () => {
      const repo = createPostgresProjectsRepository(asProjectsDb(db));
      const eventDb = asEventDatabase(db);
      await expect(
        withMutationAndEvent(
          eventDb,
          {
            eventType: PROJECT_EVENT_TYPES.projectCreated,
            // Forbidden field: the write-path gate rejects the event inside the
            // transaction, so the whole create must roll back.
            payload: { projectId: PROJECT_ID, rawTranscript: "nope" },
          },
          async (trx) => {
            await repo.insertProjectWithInitialIntent(
              asProjectsTransaction(trx),
              {
                id: PROJECT_ID,
                name: "sv-playbook",
                createdAt: new Date(),
                activeIntentVersion: 1,
              },
              {
                projectId: PROJECT_ID,
                version: 1,
                parentVersion: null,
                authorSessionId: SESSION,
                digest: digestIntentPayload(INTENT_V1),
                reason: "Project created",
                payload: INTENT_V1,
                createdAt: new Date(),
              },
            );
          },
        ),
      ).rejects.toBeInstanceOf(UnsafeEventPayloadError);

      const projects = await sql<{ c: number }>`
      SELECT count(*)::int AS c FROM projects
    `.execute(db);
      const intents = await sql<{ c: number }>`
      SELECT count(*)::int AS c FROM intent_versions
    `.execute(db);
      expect(projects.rows[0]!.c).toBe(0);
      expect(intents.rows[0]!.c).toBe(0);
    });

    it("enforces append-only intent_versions at the storage layer (AC3)", async () => {
      const pdb = asProjectsDb(db);
      await pdb.transaction().execute(async (trx) => {
        await trx
          .insertInto("projects")
          .values(projectRow(PROJECT_ID))
          .execute();
        await trx
          .insertInto("intent_versions")
          .values(intentRow(PROJECT_ID))
          .execute();
      });

      await expect(
        sql`UPDATE intent_versions SET reason = 'rewrite history' WHERE project_id = ${PROJECT_ID}`.execute(
          db,
        ),
      ).rejects.toThrow(/append-only/i);
      await expect(
        sql`DELETE FROM intent_versions WHERE project_id = ${PROJECT_ID}`.execute(
          db,
        ),
      ).rejects.toThrow(/append-only/i);

      const repo = createPostgresProjectsRepository(pdb);
      expect(await repo.listIntentVersions(PROJECT_ID)).toHaveLength(1);
    });

    it("rejects a broken parent chain and an unknown active version (constraints)", async () => {
      const pdb = asProjectsDb(db);
      await pdb.transaction().execute(async (trx) => {
        await trx
          .insertInto("projects")
          .values(projectRow(PROJECT_ID))
          .execute();
        await trx
          .insertInto("intent_versions")
          .values(intentRow(PROJECT_ID))
          .execute();
      });

      // version 3 with parent 1 breaks the chain (parent must be version - 1).
      await expect(
        pdb
          .insertInto("intent_versions")
          .values(intentRow(PROJECT_ID, { version: 3, parent: 1 }))
          .execute(),
      ).rejects.toThrow();

      // Pointing the active version at a version that does not exist fails
      // the deferred composite foreign key.
      await expect(
        pdb
          .updateTable("projects")
          .set({ active_intent_version: 99 })
          .where("id", "=", PROJECT_ID)
          .execute(),
      ).rejects.toThrow();
    });

    it("PKG-021-AC2: two concurrent CAS activations — exactly one wins", async () => {
      const pdb = asProjectsDb(db);
      await pdb.transaction().execute(async (trx) => {
        await trx
          .insertInto("projects")
          .values(projectRow(PROJECT_ID))
          .execute();
        await trx
          .insertInto("intent_versions")
          .values(intentRow(PROJECT_ID))
          .execute();
      });

      // Two independent pools, two independent transactions, same expected
      // version: a real Postgres row-lock race, not a mocked one. Each racer
      // mirrors the production flow: CAS the activation, then append its
      // version row in the same transaction (the deferred FK requires it).
      const db2 = createDatabase(FILE_URL!);
      try {
        const repo = createPostgresProjectsRepository(asProjectsDb(db));
        const race = async (handle: Database, marker: string) =>
          handle.transaction().execute(async (trx) => {
            const exec = asProjectsTransaction(trx);
            const won = await repo.activateIntentVersion(exec, {
              projectId: PROJECT_ID,
              expectedVersion: 1,
              newVersion: 2,
            });
            if (!won) {
              return false;
            }
            await repo.insertIntentVersion(exec, {
              projectId: PROJECT_ID,
              version: 2,
              parentVersion: 1,
              authorSessionId: SESSION,
              digest: digestIntentPayload({ goal: marker }),
              reason: `amend ${marker}`,
              payload: { goal: marker },
              createdAt: new Date(),
            });
            return true;
          });
        const results = await Promise.all([race(db, "a"), race(db2, "b")]);
        // Exactly one winner.
        expect(results.sort()).toEqual([false, true]);
      } finally {
        await destroyDatabase(db2);
      }

      const repo = createPostgresProjectsRepository(asProjectsDb(db));
      expect((await repo.findProject(PROJECT_ID))?.activeIntentVersion).toBe(2);
      expect(await repo.listIntentVersions(PROJECT_ID)).toHaveLength(2);
    });

    it("PKG-021-AC4: a new connection reads the same active version (durability)", async () => {
      const pdb = asProjectsDb(db);
      await pdb.transaction().execute(async (trx) => {
        await trx
          .insertInto("projects")
          .values(projectRow(PROJECT_ID))
          .execute();
        await trx
          .insertInto("intent_versions")
          .values(intentRow(PROJECT_ID))
          .execute();
      });

      const db2 = createDatabase(FILE_URL!);
      try {
        const repo = createPostgresProjectsRepository(asProjectsDb(db2));
        const active = await repo.findActiveIntent(PROJECT_ID);
        expect(active?.version).toBe(1);
        expect(active?.digest).toBe(digestIntentPayload(INTENT_V1));
      } finally {
        await destroyDatabase(db2);
      }
    });
  },
);
