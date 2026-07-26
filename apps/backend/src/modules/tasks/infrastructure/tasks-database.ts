import type { Kysely, Transaction } from "kysely";

// The tasks-owned slice of the database schema (PKG-203): tables 15/16 of
// the schema manifest (contract §6) — `tasks`, `task_dependencies` — plus
// the sprint row (#14, `sprints`) this package also owns for materialization
// purposes. Created by migration 070_sprints_tasks. The central
// DatabaseSchema (platform/postgres/connection.ts) merges this shape when
// the slice-integration package wires the module in (PACKAGE-GUIDE: central
// composition roots are the integrator's job, not this package's).

export interface SprintsTable {
  id: string;
  project_id: string;
  decided_artifact_id: string;
  status: string;
  intent_version: number;
  intent_digest: string;
  created_at: Date;
}

export interface TasksTable {
  id: string;
  sprint_id: string;
  proposal_task_id: string;
  title: string;
  objective: string;
  requirements: unknown; // jsonb string[]
  acceptance: string;
  write_scope: unknown; // jsonb string[]
  position: number;
  status: string;
  version: number;
  project_id: string;
  intent_version: number;
  intent_digest: string;
  decided_artifact_id: string;
  created_at: Date;
}

export interface TaskDependenciesTable {
  task_id: string;
  depends_on_task_id: string;
  sprint_id: string;
}

export interface TasksDatabaseSchema {
  sprints: SprintsTable;
  tasks: TasksTable;
  task_dependencies: TaskDependenciesTable;
}

export type TasksDatabase = Kysely<TasksDatabaseSchema>;
export type TasksExecutor =
  Kysely<TasksDatabaseSchema> | Transaction<TasksDatabaseSchema>;
