// Task selection + CAS claim (PKG-300, contract §15, AC10): dependencies
// satisfied, `position ASC, createdAt ASC, taskId ASC`, claim CAS in the
// SAME transaction as the read — two workers racing for the SAME task must
// never both win, and the winner is always the one the total order says
// should run.

export const DEPENDENCY_SATISFIED_STATUSES = [
  "completed",
  "integrated",
] as const;

export interface ReadyTaskCandidate {
  readonly id: string;
  readonly sprintId: string;
  readonly title: string;
  readonly objective: string;
  readonly requirements: readonly string[];
  readonly acceptance: string;
  readonly writeScope: readonly string[];
  readonly position: number;
  readonly version: number;
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly decidedArtifactId: string;
  readonly createdAt: Date;
}

export type TaskSchedulerExecutor = unknown;

export interface TaskSchedulerRepository {
  // Ordered `position ASC, createdAt ASC, taskId ASC`, status = 'ready'.
  listReadyCandidatesOrdered(
    exec: TaskSchedulerExecutor,
  ): Promise<ReadyTaskCandidate[]>;
  dependsOnTaskIds(
    exec: TaskSchedulerExecutor,
    taskId: string,
  ): Promise<string[]>;
  getTaskStatus(
    exec: TaskSchedulerExecutor,
    taskId: string,
  ): Promise<string | null>;
  // CAS: WHERE id = taskId AND version = expectedVersion AND status =
  // 'ready' -> status = 'running', version + 1. Returns null on any
  // mismatch (lost race, stale read, or task no longer ready).
  claimTaskToRunning(
    exec: TaskSchedulerExecutor,
    taskId: string,
    expectedVersion: number,
  ): Promise<ReadyTaskCandidate | null>;
}

async function dependenciesSatisfied(
  repo: TaskSchedulerRepository,
  exec: TaskSchedulerExecutor,
  taskId: string,
): Promise<boolean> {
  const dependsOn = await repo.dependsOnTaskIds(exec, taskId);
  if (dependsOn.length === 0) return true;
  for (const dependencyId of dependsOn) {
    const status = await repo.getTaskStatus(exec, dependencyId);
    if (
      !status ||
      !(DEPENDENCY_SATISFIED_STATUSES as readonly string[]).includes(status)
    ) {
      return false;
    }
  }
  return true;
}

// Selects, in total order, the first ready task whose dependencies are
// satisfied, and claims it via CAS in the same executor (same transaction,
// when the caller passes a transaction handle). A lost CAS or an
// unsatisfied dependency moves to the next candidate — never a silent
// double-claim, never starvation of the rest of the sprint (AC11).
export async function selectAndClaimNextReadyTask(
  repo: TaskSchedulerRepository,
  exec: TaskSchedulerExecutor,
): Promise<ReadyTaskCandidate | null> {
  const candidates = await repo.listReadyCandidatesOrdered(exec);
  for (const candidate of candidates) {
    if (!(await dependenciesSatisfied(repo, exec, candidate.id))) continue;
    const claimed = await repo.claimTaskToRunning(
      exec,
      candidate.id,
      candidate.version,
    );
    if (claimed) return claimed;
  }
  return null;
}
