import type { GeneratedAlways } from "kysely";

// The jobs-owned slice of the database schema (PKG-101): the single
// authored shape of the jobs, job_steps, job_attempts and job_events
// tables, created by migration 040_jobs (schema manifest #8–#11, contract
// §6). The platform DatabaseSchema in platform/postgres/connection.ts
// references these shapes (same pattern as identity/projects — no casts).
export interface JobsTable {
  id: string;
  kind: string;
  status: string;
  version: number;
  input: unknown;
  result: unknown;
  detail: string | null;
  created_at: Date;
  updated_at: Date;
}

export interface JobStepsTable {
  id: string;
  job_id: string;
  seq: number;
  kind: string;
  status: string;
  version: number;
  input: unknown;
  effect_key: string;
  effect_state: string;
  effect_receipt: unknown;
  current_attempt: number;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  attempt_started_at: Date | null;
  available_at: Date;
  created_at: Date;
  updated_at: Date;
}

export interface JobAttemptsTable {
  step_id: string;
  attempt: number;
  worker_id: string;
  started_at: Date;
  finished_at: Date;
  outcome: string;
  detail: string | null;
}

export interface JobEventsTable {
  // pg returns int8 as string; the repository converts to number at the
  // boundary (same pattern as app_events).
  sequence: GeneratedAlways<string>;
  event_id: string;
  job_id: string;
  step_id: string | null;
  event_type: string;
  occurred_at: GeneratedAlways<Date>;
  payload: unknown;
}

export interface JobsDatabaseSchema {
  jobs: JobsTable;
  job_steps: JobStepsTable;
  job_attempts: JobAttemptsTable;
  job_events: JobEventsTable;
}
