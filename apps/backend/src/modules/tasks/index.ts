// Public surface of the tasks module (PKG-203). The slice integration
// package wires these into the composition root: build the Postgres
// repository, and bind `materializeSprintAndTasks` to the SAME transaction
// handle the authority module's `accept-plan-v1` confirmation uses.
export {
  createTasksService,
  type MaterializationBundle,
  type MaterializedSprintRecord,
  type MaterializedTaskRecord,
  type MaterializeSprintAndTasksInput,
  type MaterializeSprintAndTasksResult,
  type MutationAndEvent,
  type TasksExecutorHandle,
  type TasksRepository,
  type TasksService,
  type TasksServiceDeps,
} from "./application/tasks-service.js";
export {
  type SprintsTable,
  type TaskDependenciesTable,
  type TasksDatabase,
  type TasksDatabaseSchema,
  type TasksExecutor,
  type TasksTable,
} from "./infrastructure/tasks-database.js";
export { createPostgresTasksRepository } from "./infrastructure/postgres-tasks-repository.js";
export {
  createTasksPlugin,
  type TasksPluginDeps,
} from "./interface/tasks-plugin.js";
