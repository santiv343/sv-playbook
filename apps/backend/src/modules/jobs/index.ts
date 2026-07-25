// Public surface of the jobs module (PKG-101). The composition root wires
// these: build the Postgres repository + mutation runner, create the effect
// registry (the demo system.noop-v1 effect ships here), create the engine,
// and register the read plugin. The system-only engine capabilities are
// consumed by exactly one caller — the worker loop in platform/worker
// (AC7); this barrel re-exports factories and types only.
export {
  createJobEngine,
  type CancelJobResult,
  type ClaimedStep,
  type CreateJobResult,
  type JobEngine,
  type JobEngineDeps,
  type JobEventRecord,
  type JobRecord,
  type JobStepRecord,
  type JobsMutationRunner,
  type JobsRepository,
  type JobWithSteps,
  type StepExecutionOutcome,
} from "./application/job-engine.js";
export {
  createEffectRegistry,
  DuplicateEffectKindError,
  IncompleteEffectDefinitionError,
  type EffectDefinition,
  type EffectProbeResult,
  type EffectRegistry,
} from "./application/effect-registry.js";
export {
  createNoopEffect,
  NOOP_EFFECT_RETRY,
  NOOP_EFFECT_TIMEOUT_MS,
} from "./application/noop-effect.js";
export {
  IllegalJobTransitionError,
  JOB_STEP_TRANSITIONS,
  JOB_TRANSITIONS,
} from "./domain/job-lifecycle.js";
export type { JobsDatabaseSchema } from "./infrastructure/jobs-database.js";
export { createPostgresJobsMutationRunner } from "./infrastructure/postgres-jobs-mutation-runner.js";
export { createPostgresJobsRepository } from "./infrastructure/postgres-jobs-repository.js";
export {
  createJobsPlugin,
  type JobsPluginDeps,
} from "./interface/jobs-plugin.js";
