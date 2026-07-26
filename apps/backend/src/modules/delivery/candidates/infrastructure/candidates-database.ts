import type { Kysely, Transaction } from "kysely";

import type {
  DeliveryTaskDependenciesTable,
  DeliveryTasksTable,
} from "../../implementer/infrastructure/delivery-tasks-database.js";

// This package's own typed Kysely slice (PKG-301), same physical-table
// pattern PKG-300 established in delivery-tasks-database.ts: a module owns
// a narrow typed view over tables it needs, never a second definition of
// someone else's schema. `candidates` is owned here; `tasks` is owned by
// PKG-203/PKG-300 and is only ever read or CAS-updated on its
// `running -> review`/`running -> ready`/`running -> blocked` transitions
// (contract §15 assigns those transitions to this package). Both views
// point at the SAME physical database, which is what lets
// `createCandidateAndAdvanceTask` run the insert and the task transition
// inside ONE Postgres transaction (AC7).
export interface CandidatesTable {
  id: string;
  task_id: string;
  attempt_id: string;
  task_version: number;
  intent_version: number;
  intent_digest: string;
  plan_artifact_id: string;
  base_sha: string;
  expected_target_sha: string | null;
  candidate_sha: string;
  diff_digest: string;
  workspace_relative_ref: string;
  producer_attempt_id: string;
  producer_session_id: string;
  status: string;
  verify_command: string;
  verify_config_digest: string;
  verify_exit_code: number;
  verify_started_at: Date;
  verify_finished_at: Date;
  verify_output_ref: string;
  verify_output_truncated: boolean;
  created_at: Date;
}

export interface CandidatesDatabaseSchema {
  candidates: CandidatesTable;
  tasks: DeliveryTasksTable;
  task_dependencies: DeliveryTaskDependenciesTable;
}

export type CandidatesDatabase = Kysely<CandidatesDatabaseSchema>;
export type CandidatesExecutor =
  Kysely<CandidatesDatabaseSchema> | Transaction<CandidatesDatabaseSchema>;
