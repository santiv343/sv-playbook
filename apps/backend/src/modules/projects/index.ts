// Public surface of the projects module (PKG-021). The slice integration
// package (PKG-029) wires these into the composition root: build the
// Postgres repository and mutation runner, create the service, and register
// the projects plugin with the real session authorizer.
export {
  createProjectsService,
  INITIAL_INTENT_REASON,
  type AmendIntentInput,
  type AmendIntentResult,
  type CreateProjectInput,
  type IntentVersionRecord,
  type MutationRunner,
  type ProjectRecord,
  type ProjectsExecutor,
  type ProjectsRepository,
  type ProjectsService,
  type ProjectsServiceDeps,
  type ProjectSummaryRecord,
  type ProjectWithIntent,
} from "./application/projects-service.js";
export {
  canonicalizeIntentPayload,
  digestIntentPayload,
} from "./domain/intent.js";
export {
  asProjectsDatabase,
  asProjectsTransaction,
  type IntentVersionsTable,
  type ProjectsDatabase,
  type ProjectsDatabaseSchema,
  type ProjectsTable,
} from "./infrastructure/projects-database.js";
export { createPostgresMutationRunner } from "./infrastructure/postgres-mutation-runner.js";
export { createPostgresProjectsRepository } from "./infrastructure/postgres-projects-repository.js";
export {
  createProjectsPlugin,
  type ProjectsPluginDeps,
} from "./interface/projects-plugin.js";
