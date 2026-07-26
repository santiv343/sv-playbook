// Public surface of the delivery/candidates module (PKG-301). Composition
// (wiring the Postgres pool, merging the schema into the central
// DatabaseSchema, registering the operations into the live authority
// registry) is the slice-integration package's job — this barrel
// re-exports factories and types only, same convention as workspaces.
export {
  CANDIDATE_COMMIT_IDENTITY,
  type GitCandidateWriterInput,
  type GitCandidateWriterPort,
  type GitCandidateWriterResult,
} from "./application/git-candidate-writer.js";
export type {
  CandidateInsert,
  CandidatesRepository,
  CreateCandidateAndAdvanceTaskResult,
  TaskAdvanceStatus,
} from "./application/candidates-repository.js";
export {
  createCandidate,
  type CreateCandidateDeps,
  type CreateCandidateInput,
  type CreateCandidateOutcome,
} from "./application/create-candidate.js";
export { createCandidateOperationHandlers } from "./application/candidate-operations.js";
export { createNodeGitCandidateWriter } from "./infrastructure/node-git-candidate-writer.js";
export {
  createPostgresCandidatesRepository,
  naiveCreateCandidateThenAdvanceTask,
} from "./infrastructure/postgres-candidates-repository.js";
export type {
  CandidatesDatabase,
  CandidatesDatabaseSchema,
} from "./infrastructure/candidates-database.js";
