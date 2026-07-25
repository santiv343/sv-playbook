import type { Kysely, Transaction } from "kysely";

// The projects-owned slice of the database schema (PKG-021): the single
// authored shape of the projects and intent_versions tables, created by
// migration 020_projects_intent (schema manifest #1 and #2, contract §6).
// The platform DatabaseSchema in platform/postgres/connection.ts is extended
// to include these tables by the slice integration package (PKG-029), which
// imports the table types from here — the shapes are never re-declared.
export interface ProjectsTable {
  id: string;
  name: string;
  created_at: Date;
  active_intent_version: number;
}

export interface IntentVersionsTable {
  project_id: string;
  version: number;
  parent_version: number | null;
  author_session_id: string;
  digest: string;
  reason: string;
  payload: unknown; // jsonb: the canonical intent payload document
  created_at: Date;
}

export interface ProjectsDatabaseSchema {
  projects: ProjectsTable;
  intent_versions: IntentVersionsTable;
}

export type ProjectsDatabase = Kysely<ProjectsDatabaseSchema>;
export type ProjectsExecutor =
  | Kysely<ProjectsDatabaseSchema>
  | Transaction<ProjectsDatabaseSchema>;

// Until the integration package extends DatabaseSchema with the projects
// tables, these casts are the documented seam (same pattern as PKG-020's
// asIdentityDb and PKG-022's asEventDatabase); then they become no-ops.
// Casting a transaction is sound: it is the same underlying pg transaction,
// only the compile-time table view changes.
export function asProjectsDatabase<DB>(db: Kysely<DB>): ProjectsDatabase {
  return db as unknown as ProjectsDatabase;
}

export function asProjectsTransaction<DB>(
  trx: Transaction<DB>,
): Transaction<ProjectsDatabaseSchema> {
  return trx as unknown as Transaction<ProjectsDatabaseSchema>;
}
