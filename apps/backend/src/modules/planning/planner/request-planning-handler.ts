import {
  PLANNING_OPERATION_IDS,
  PLANNING_PROBLEM_TYPES,
  requestPlanningInputSchema,
  requestPlanningResponseSchema,
} from "@sv-playbook/contracts/planning/planner";

import type { OperationDefinition } from "../../authority/domain/operation-definition.js";
import type {
  OperationHandler,
  OperationExecutionOutcome,
  OperationExecutorContext,
} from "../../authority/application/authority-service.js";
import type { PlannerService } from "./planner-service.js";

// requestPlanning operation definition. The operation creates a planning job
// via the jobs engine (agent-turn-v1 effect) and returns the job id.
// Authority: delegable (contract §4 — solicitar planning es delegable).
//
// IMPORTANT: this is the definition factory. It is NOT registered in the
// global registry — PKG-209 imports and registers it.

export function createRequestPlanningDefinition(): OperationDefinition {
  return {
    id: PLANNING_OPERATION_IDS.requestPlanning,
    summary:
      "Creates a planning job that transforms an approved intent into validated plan/sprint/task proposals.",
    authorityClass: "delegable",
    scopes: ["planning:request"],
    executionMode: "sync",
    idempotency: "none",
    eventType: null,
    receiptType: null,
    input: requestPlanningInputSchema,
    output: requestPlanningResponseSchema,
    problems: [
      {
        type: PLANNING_PROBLEM_TYPES.projectNotFound,
        status: 404,
        recoveryHint:
          "Ensure the project exists and the project ID is correct.",
      },
      {
        type: PLANNING_PROBLEM_TYPES.intentNotFound,
        status: 404,
        recoveryHint: "Ensure the intent exists and the version is correct.",
      },
      {
        type: PLANNING_PROBLEM_TYPES.invalidPlannerOutput,
        status: 422,
        recoveryHint:
          "The planner agent produced invalid output. Retry the planning request.",
      },
    ],
  };
}

// Handler factory: takes the PlannerService and returns an OperationHandler.
// PKG-209 wires this into the authority service's handlers map.

export function createRequestPlanningHandler(
  plannerService: PlannerService,
): OperationHandler {
  return {
    async execute(
      ctx: OperationExecutorContext,
    ): Promise<OperationExecutionOutcome> {
      const input = requestPlanningInputSchema.parse(ctx.input);

      const result = await plannerService.requestPlanning(input);
      if (!result.ok) {
        return {
          ok: false,
          reason: "not-found",
        };
      }

      return {
        ok: true,
        output: requestPlanningResponseSchema.parse({
          jobId: result.jobId,
          statusUrl: `/api/jobs/${result.jobId}`,
        }),
      };
    },
  };
}
