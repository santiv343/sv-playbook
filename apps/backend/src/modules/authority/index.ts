// Public surface of the authority module (PKG-100). The slice integration
// package wires these into the composition root: build the Postgres
// repository and runner, create the registry from the initial operation
// definitions, create the service with the project operation handlers, and
// register the authority plugin with the real session authorizer.
export {
  createAuthorityService,
  type AuthorityRepository,
  type AuthorityRunner,
  type AuthorityService,
  type AuthorityServiceDeps,
  type AuthorityTransactionContext,
  type ConfirmProposalResult,
  type CreateGrantResult,
  type DelegationGrantRecord,
  type ExecuteOperationResult,
  type HumanProposalRecord,
  type MutationAndEvent,
  type OperationExecutionOutcome,
  type OperationHandler,
  type OperationHandlers,
  type OperationPrincipal,
  type ProposalDetailResult,
  type RejectProposalResult,
  type RevokeGrantResult,
} from "./application/authority-service.js";
export {
  amendIntentOperationInputSchema,
  createInitialOperationDefinitions,
  type AmendIntentOperationInput,
} from "./application/initial-operations.js";
export {
  createOperationRegistry,
  RegistryDefinitionError,
  type OperationRegistry,
} from "./application/operation-registry.js";
export { createProjectOperationHandlers } from "./application/project-operation-handlers.js";
export type { OperationDefinition } from "./domain/operation-definition.js";
export {
  canonicalizePayload,
  digestCanonicalPayload,
} from "./domain/canonical.js";
export type {
  AuthorityDatabaseSchema,
  DelegationGrantsTable,
  HumanProposalsTable,
} from "./infrastructure/authority-database.js";
export type { OperationExecutorContext } from "./application/authority-service.js";
export { createPostgresAuthorityRepository } from "./infrastructure/postgres-authority-repository.js";
export { createPostgresAuthorityRunner } from "./infrastructure/postgres-authority-runner.js";
export {
  createAuthorityPlugin,
  type AuthorityPluginDeps,
} from "./interface/authority-plugin.js";
