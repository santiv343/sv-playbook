import {
  JOB_STATUSES,
  JOB_STEP_STATUSES,
  type JobStatus,
  type JobStepStatus,
} from "@sv-playbook/contracts/jobs";

// Jobs domain (PKG-101): the single authored transition tables for the
// canonical lifecycles (contract §7). No Fastify, Kysely, pg, MCP, Git or
// OpenCode imports here (contract §3). The engine validates every
// transition against these tables and Postgres re-checks the canonical
// status sets (migration 040 CHECK constraints).

export const TERMINAL_JOB_STATUSES = [
  "succeeded",
  "failed",
  "cancelled",
] as const satisfies readonly JobStatus[];
export const TERMINAL_JOB_STEP_STATUSES = [
  "succeeded",
  "failed",
  "cancelled",
] as const satisfies readonly JobStepStatus[];

// Job: pending starts running on the first claim; running resolves to a
// terminal state, to blocked (ambiguous effect / exhausted attempts) or to
// waiting-human (a step raised a typed human decision — S1+; the reverse
// edge exists so the resolution path is already canonical). blocked
// requeues only through a typed reconciliation (blocked → pending), never
// by blind retry. cancel is reachable from every non-terminal state.
export const JOB_TRANSITIONS: Readonly<
  Record<JobStatus, readonly JobStatus[]>
> = {
  pending: ["running", "cancelled"],
  running: ["succeeded", "failed", "blocked", "waiting-human", "cancelled"],
  "waiting-human": ["running", "cancelled"],
  blocked: ["pending", "cancelled"],
  succeeded: [],
  failed: [],
  cancelled: [],
};

// JobStep: pending → claimed (CAS claim under lease) → running → outcome.
// claimed/running → pending is the lease-expiry requeue (restart recovery).
// blocked → pending is the typed reconciliation requeue after an ambiguous
// effect is resolved (REQ-028). cancel from any non-terminal state.
export const JOB_STEP_TRANSITIONS: Readonly<
  Record<JobStepStatus, readonly JobStepStatus[]>
> = {
  pending: ["claimed", "cancelled"],
  claimed: ["running", "pending", "cancelled"],
  running: ["pending", "succeeded", "failed", "blocked", "cancelled"],
  blocked: ["pending", "cancelled"],
  succeeded: [],
  failed: [],
  cancelled: [],
};

for (const status of JOB_STATUSES) {
  if (!Object.hasOwn(JOB_TRANSITIONS, status)) {
    throw new Error(`JOB_TRANSITIONS is missing an entry for ${status}`);
  }
}
for (const status of JOB_STEP_STATUSES) {
  if (!Object.hasOwn(JOB_STEP_TRANSITIONS, status)) {
    throw new Error(`JOB_STEP_TRANSITIONS is missing an entry for ${status}`);
  }
}

export class IllegalJobTransitionError extends Error {
  readonly from: string;
  readonly to: string;

  constructor(from: string, to: string) {
    super(`illegal lifecycle transition: ${from} -> ${to}`);
    this.name = "IllegalJobTransitionError";
    this.from = from;
    this.to = to;
  }
}

export function isLegalJobTransition(from: JobStatus, to: JobStatus): boolean {
  return JOB_TRANSITIONS[from].includes(to);
}

export function isLegalJobStepTransition(
  from: JobStepStatus,
  to: JobStepStatus,
): boolean {
  return JOB_STEP_TRANSITIONS[from].includes(to);
}

export function assertLegalJobTransition(from: JobStatus, to: JobStatus): void {
  if (!isLegalJobTransition(from, to)) {
    throw new IllegalJobTransitionError(from, to);
  }
}

export function assertLegalJobStepTransition(
  from: JobStepStatus,
  to: JobStepStatus,
): void {
  if (!isLegalJobStepTransition(from, to)) {
    throw new IllegalJobTransitionError(from, to);
  }
}
