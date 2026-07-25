// Public surface of the identity module (PKG-020). The slice integration
// package (PKG-029) wires these into the composition root: build the
// Postgres repository, create the service, provision the bootstrap token
// from the environment secret reference, and register the auth plugin.
export {
  createIdentityService,
  type HumanSessionAuthorizer,
  type IdentityRepository,
  type IdentityService,
  type IdentityServiceDeps,
} from "./application/identity-service.js";
export { hashToken } from "./domain/tokens.js";
export type { ActiveSession, HumanSessionRecord } from "./domain/session.js";
export { createPostgresIdentityRepository } from "./infrastructure/postgres-identity-repository.js";
export type {
  HumanSessionsTable,
  IdentityDatabaseSchema,
} from "./infrastructure/identity-database.js";
export {
  createAuthPlugin,
  readSessionTokenFromCookieHeader,
  SESSION_COOKIE_NAME,
  type AuthPluginDeps,
} from "./interface/auth-plugin.js";
