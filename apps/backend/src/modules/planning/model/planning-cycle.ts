// Planning cycle v1 model (PKG-200). Validates the contract §14 stage
// machine: intent-snapshot → planned → refuted → decided. Each stage
// preserves all prior fields (AC3) and rejects invalid content (AC4).

import {
  isValidStageTransition,
  PLANNING_CYCLE_STAGES,
  PLANNING_CYCLE_STAGE_TRANSITIONS,
  type PlanningCycleStage,
  type PlanningCycleV1,
} from "@sv-playbook/contracts/planning";
import {
  planningCycleV1Schema,
  validatePlanningCycleStageContent,
} from "@sv-playbook/contracts/artifacts";

export {
  PLANNING_CYCLE_STAGES,
  PLANNING_CYCLE_STAGE_TRANSITIONS,
  isValidStageTransition,
  validatePlanningCycleStageContent,
  planningCycleV1Schema,
};

export type { PlanningCycleStage, PlanningCycleV1 };

// Validates that `from` can transition to `to` AND that the target content
// matches the new stage's requirements.
export function validatePlanningCycleTransition(
  from: PlanningCycleStage,
  to: PlanningCycleStage,
  cycle: PlanningCycleV1,
): string[] {
  const errors: string[] = [];

  if (!isValidStageTransition(from, to)) {
    errors.push(
      `invalid transition: ${from} → ${to} is not allowed`,
    );
  }

  const contentErrors = validatePlanningCycleStageContent(cycle);
  errors.push(...contentErrors);

  return errors;
}
