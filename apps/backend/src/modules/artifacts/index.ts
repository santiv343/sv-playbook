// Public surface of the artifacts module (PKG-200). The slice integration
// package (PKG-209) wires these into the composition root.
export {
  createArtifactsService,
  type ArtifactRecord,
  type ArtifactsRepository,
  type ArtifactsService,
  type ArtifactsServiceDeps,
  type CreateArtifactInput,
} from "./application/artifacts-service.js";
export {
  canonicalizeArtifactPayload,
  digestArtifactPayload,
} from "./domain/artifact.js";
export {
  type ArtifactsDatabaseSchema,
  type ArtifactsExecutor,
  type ArtifactsTable,
} from "./infrastructure/artifacts-database.js";
export { createPostgresArtifactsRepository } from "./infrastructure/postgres-artifacts-repository.js";
export {
  planningPlugin,
  type PlanningPluginDeps,
} from "./interface/planning-plugin.js";
