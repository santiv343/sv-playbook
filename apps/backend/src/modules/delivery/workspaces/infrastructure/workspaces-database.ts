import type { Kysely, Transaction } from "kysely";

// The workspaces-owned slice of the database schema (PKG-300): table #17
// of the schema manifest (contract §6), created by migration
// 080_workspaces. This module owns its own Kysely handle (same pattern as
// tasks-database.ts) — merging it into the central platform DatabaseSchema
// is the slice-integration package's job (PACKAGE-GUIDE), not this
// package's; app.ts / connection.ts are out of this package's write scope.
export interface WorkspacesTable {
  id: string;
  task_id: string;
  attempt_id: string;
  job_id: string;
  relative_ref: string;
  base_sha: string;
  target_sha: string | null;
  status: string;
  version: number;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  cleanup_evidence: unknown;
  created_at: Date;
  updated_at: Date;
}

export interface WorkspacesDatabaseSchema {
  workspaces: WorkspacesTable;
}

export type WorkspacesDatabase = Kysely<WorkspacesDatabaseSchema>;
export type WorkspacesExecutor =
  Kysely<WorkspacesDatabaseSchema> | Transaction<WorkspacesDatabaseSchema>;
