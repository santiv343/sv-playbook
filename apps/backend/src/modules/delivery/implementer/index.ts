// Public surface of the delivery/implementer module (PKG-300). Composition
// (wiring Postgres pools, the real GitWorkspacePort, the job engine and
// instance config into a running worker) is the slice-integration
// package's job — this barrel re-exports factories and types only.
export {
  checkWriteScope,
  naiveCheckWriteScope,
} from "./application/write-scope-checker.js";
export { computeWriteSet } from "./application/git-write-set.js";
export {
  compileImplementerContextPack,
  type ImplementerContextInput,
  type ImplementerContextPack,
} from "./application/context-pack.js";
export {
  DEPENDENCY_SATISFIED_STATUSES,
  selectAndClaimNextReadyTask,
  type ReadyTaskCandidate,
  type TaskSchedulerRepository,
} from "./application/task-scheduler.js";
export {
  decideRetryOrBlock,
  type RetryOrBlockDecision,
} from "./application/retry-policy.js";
export {
  getHeadSha,
  startTaskDelivery,
  type ActiveDeliveryCounter,
  type DeliveryConfig,
  type JobCreationPort,
  type StartTaskDeliveryDeps,
  type StartTaskDeliveryResult,
} from "./application/start-task-delivery.js";
export { createPostgresTaskSchedulerRepository } from "./infrastructure/postgres-task-scheduler-repository.js";
export type {
  DeliveryTasksDatabase,
  DeliveryTasksDatabaseSchema,
} from "./infrastructure/delivery-tasks-database.js";
