import type { Kysely, Transaction } from "kysely";

// The projects-owned slice of the database schema (PKG-021): the single
// authored shape of the projects and intent_versions tables, created by
// migration 020_projects_intent (schema manifest #1 and #2, contract §6).
// The platform DatabaseSchema in platform/postgres/connection.ts references
// these shapes (merged by PKG-029 — the former asProjectsDatabase /
// asProjectsTransaction casts are gone).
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
