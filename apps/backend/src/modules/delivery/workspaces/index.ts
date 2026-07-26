// Public surface of the delivery/workspaces module (PKG-300). Composition
// (wiring the Postgres pool, merging the schema into the central
// DatabaseSchema) is the slice-integration package's job — this barrel
// re-exports factories and types only, same convention as jobs/tasks.
export {
  assertLegalWorkspaceTransition,
  IllegalWorkspaceTransitionError,
  WORKSPACE_TRANSITIONS,
} from "./domain/workspace-lifecycle.js";
export {
  resolveWorkspaceRelativeRef,
  type GitWorkspacePort,
  type WorkspaceProvisionInput,
  type WorkspaceProvisionResult,
  type WorkspaceStatusResult,
} from "./application/git-workspace-port.js";
export type {
  WorkspaceRecord,
  WorkspacesRepository,
} from "./application/workspaces-repository.js";
export {
  cleanupAndVerify,
  type VerifiedCleanupResult,
} from "./application/verify-cleanup.js";
export { createNodeGitWorkspaceAdapter } from "./infrastructure/node-git-workspace-adapter.js";
export { createPostgresWorkspacesRepository } from "./infrastructure/postgres-workspaces-repository.js";
export type {
  WorkspacesDatabase,
  WorkspacesDatabaseSchema,
} from "./infrastructure/workspaces-database.js";
