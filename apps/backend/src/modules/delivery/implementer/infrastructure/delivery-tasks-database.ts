import type { Kysely, Transaction } from "kysely";

// The READ (and narrowly-scoped ready->running CAS WRITE) view this
// package needs of the tasks/task_dependencies tables already owned by
// PKG-203 (contract §15 explicitly assigns the ready->running transition
// to delivery). This is NOT a redefinition of the tasks schema — it is the
// same physical tables, viewed through the minimal column subset this
// package's own Kysely handle needs (same pattern the platform uses for
// per-module schema slices; no ORM cast, no raw SQL outside migrations).
export interface DeliveryTasksTable {
  id: string;
  sprint_id: string;
  title: string;
  objective: string;
  requirements: unknown;
  acceptance: string;
  write_scope: unknown;
  position: number;
  status: string;
  version: number;
  project_id: string;
  intent_version: number;
  intent_digest: string;
  decided_artifact_id: string;
  created_at: Date;
}

export interface DeliveryTaskDependenciesTable {
  task_id: string;
  depends_on_task_id: string;
  sprint_id: string;
}

export interface DeliveryTasksDatabaseSchema {
  tasks: DeliveryTasksTable;
  task_dependencies: DeliveryTaskDependenciesTable;
}

export type DeliveryTasksDatabase = Kysely<DeliveryTasksDatabaseSchema>;
export type DeliveryTasksExecutor =
  | Kysely<DeliveryTasksDatabaseSchema>
  | Transaction<DeliveryTasksDatabaseSchema>;
