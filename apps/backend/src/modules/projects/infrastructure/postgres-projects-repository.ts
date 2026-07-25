import type { IntentPayload } from "@sv-playbook/contracts/projects";

import type { Database } from "../../../platform/postgres/connection.js";
import type {
  IntentVersionRecord,
  ProjectRecord,
  ProjectsRepository,
} from "../application/projects-service.js";
import type {
  IntentVersionsTable,
  ProjectsExecutor,
  ProjectsTable,
} from "./projects-database.js";

// Postgres adapter for the projects repository port (PKG-021). All writes
// that must be atomic with an event arrive on the caller's transaction
// (ProjectsExecutor); the CAS is a single conditional UPDATE whose row lock
// serializes concurrent amendments.

function toProject(row: ProjectsTable): ProjectRecord {
  return {
    id: row.id,
    name: row.name,
    createdAt: row.created_at,
    activeIntentVersion: row.active_intent_version,
  };
}

function toIntent(row: IntentVersionsTable): IntentVersionRecord {
  return {
    projectId: row.project_id,
    version: row.version,
    parentVersion: row.parent_version,
    authorSessionId: row.author_session_id,
    digest: row.digest,
    reason: row.reason,
    payload: row.payload as IntentPayload,
    createdAt: row.created_at,
  };
}

function toProjectRow(record: ProjectRecord): ProjectsTable {
  return {
    id: record.id,
    name: record.name,
    created_at: record.createdAt,
    active_intent_version: record.activeIntentVersion,
  };
}

function toIntentRow(record: IntentVersionRecord): IntentVersionsTable {
  return {
    project_id: record.projectId,
    version: record.version,
    parent_version: record.parentVersion,
    author_session_id: record.authorSessionId,
    digest: record.digest,
    reason: record.reason,
    payload: JSON.stringify(record.payload),
    created_at: record.createdAt,
  };
}

// The adapter is typed on the integrated DatabaseSchema (PKG-029) for
// reads; writes arrive on the caller's transaction (ProjectsExecutor). It
// queries only the projects-owned tables.
export function createPostgresProjectsRepository(
  db: Database,
): ProjectsRepository {
  return {
    async insertProjectWithInitialIntent(exec, project, intent) {
      const trx = exec as ProjectsExecutor;
      // active_intent_version references intent_versions via a DEFERRED
      // composite FK, so inserting the project (pointing at v1) before v1
      // itself is valid inside this transaction and enforced at commit.
      await trx.insertInto("projects").values(toProjectRow(project)).execute();
      await trx
        .insertInto("intent_versions")
        .values(toIntentRow(intent))
        .execute();
    },

    async listProjects() {
      const rows = await db
        .selectFrom("projects")
        .innerJoin("intent_versions", (join) =>
          join
            .onRef("intent_versions.project_id", "=", "projects.id")
            .onRef(
              "intent_versions.version",
              "=",
              "projects.active_intent_version",
            ),
        )
        .select([
          "projects.id",
          "projects.name",
          "projects.created_at",
          "projects.active_intent_version",
          "intent_versions.digest as active_intent_digest",
        ])
        .orderBy("projects.created_at", "asc")
        .execute();
      return rows.map((row) => ({
        id: row.id,
        name: row.name,
        createdAt: row.created_at,
        activeIntentVersion: row.active_intent_version,
        activeIntentDigest: row.active_intent_digest,
      }));
    },

    async findProject(projectId) {
      const row = await db
        .selectFrom("projects")
        .selectAll()
        .where("id", "=", projectId)
        .executeTakeFirst();
      return row ? toProject(row) : null;
    },

    async findActiveIntent(projectId) {
      const row = await db
        .selectFrom("projects")
        .innerJoin("intent_versions", (join) =>
          join
            .onRef("intent_versions.project_id", "=", "projects.id")
            .onRef(
              "intent_versions.version",
              "=",
              "projects.active_intent_version",
            ),
        )
        .selectAll("intent_versions")
        .where("projects.id", "=", projectId)
        .executeTakeFirst();
      return row ? toIntent(row) : null;
    },

    async activateIntentVersion(exec, input) {
      const trx = exec as ProjectsExecutor;
      // The CAS: one conditional UPDATE. The first concurrent transaction
      // row-locks the project; the second blocks, re-evaluates the WHERE
      // after the winner commits, matches zero rows and loses. Exactly one
      // winner, enforced by Postgres, not by application code.
      const result = await trx
        .updateTable("projects")
        .set({ active_intent_version: input.newVersion })
        .where("id", "=", input.projectId)
        .where("active_intent_version", "=", input.expectedVersion)
        .executeTakeFirst();
      return result.numUpdatedRows === 1n;
    },

    async insertIntentVersion(exec, intent) {
      const trx = exec as ProjectsExecutor;
      await trx
        .insertInto("intent_versions")
        .values(toIntentRow(intent))
        .execute();
    },

    async listIntentVersions(projectId) {
      const rows = await db
        .selectFrom("intent_versions")
        .selectAll()
        .where("project_id", "=", projectId)
        .orderBy("version", "asc")
        .execute();
      return rows.map(toIntent);
    },
  };
}
