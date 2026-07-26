// Public surface of the planning/decision module (PKG-203). The slice
// integration package wires these into the composition root: register the
// operation definitions in the OperationRegistry and pass the handlers
// (bound to real Postgres-backed artifacts/tasks services) into the
// authority service's OperationHandlers map.
export {
  createDecisionHandlers,
  DependencyGraphError,
  type DecisionHandlerDeps,
  type DecisionRepositoryPort,
} from "./application/decision-handlers.js";
export { createDecisionOperationDefinitions } from "./application/decision-operation-definitions.js";
export {
  createDecisionPlugin,
  type DecisionPluginDeps,
} from "./interface/decision-plugin.js";
export {
  createPlanningTriggerPlugin,
  type PlanningTriggerPluginDeps,
} from "./interface/planning-trigger-plugin.js";
