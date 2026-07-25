import { z } from "zod";

import { HUMAN_PROPOSAL_RECEIPT_TYPE } from "@sv-playbook/contracts/authority";
import { PROJECT_OPERATION_IDS } from "@sv-playbook/contracts/operations";
import {
  amendIntentRequestSchema,
  amendIntentResponseSchema,
  createProjectResponseSchema,
  getIntentResponseSchema,
  INTENT_CONFLICT_RECOVERY_HINT,
  listProjectsResponseSchema,
  PROJECT_EVENT_TYPES,
  PROJECTS_PROBLEM_TYPES,
  type IntentPayload,
} from "@sv-playbook/contracts/projects";

import type { OperationDefinition } from "../domain/operation-definition.js";

// Initial operation registrations (PKG-100, contract §4/§10): the S0 project
// reads/amend operations. ONE definition per operation governs schema and
// policy — the HTTP routes and (in PKG-104) the MCP tools derive from these
// definitions, never from a second declaration. Payload schemas are reused
// from contracts/projects (single source); only the operation-level wrapper
// (projectId in the input, since the registry has no path params) is added
// here.
export const amendIntentOperationInputSchema = amendIntentRequestSchema
  .extend({ projectId: z.uuid() })
  .strict();
export type AmendIntentOperationInput = z.infer<
  typeof amendIntentOperationInputSchema
>;

const projectIdInputSchema = z.object({ projectId: z.uuid() }).strict();

const PROJECT_NOT_FOUND_PROBLEM = {
  type: PROJECTS_PROBLEM_TYPES.projectNotFound,
  status: 404,
  recoveryHint: "List the projects and pick an existing project id.",
} as const;

export function createInitialOperationDefinitions(): OperationDefinition[] {
  return [
    {
      id: PROJECT_OPERATION_IDS.listProjects,
      summary:
        "Lists the projects with their active intent version and digest.",
      authorityClass: "delegable",
      scopes: ["project:read"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: z.object({}).strict(),
      output: listProjectsResponseSchema,
      problems: [],
    },
    {
      id: PROJECT_OPERATION_IDS.resumeProject,
      summary: "Reads one project and its active intent version.",
      authorityClass: "delegable",
      scopes: ["project:read"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: projectIdInputSchema,
      output: createProjectResponseSchema,
      problems: [PROJECT_NOT_FOUND_PROBLEM],
    },
    {
      id: PROJECT_OPERATION_IDS.getIntent,
      summary: "Reads the active intent version of a project.",
      authorityClass: "delegable",
      scopes: ["project:read"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: projectIdInputSchema,
      output: getIntentResponseSchema,
      problems: [PROJECT_NOT_FOUND_PROBLEM],
    },
    {
      id: PROJECT_OPERATION_IDS.amendIntent,
      summary:
        "Activates a new intent version for the project. The previous version stays in history and dependent planning artifacts become stale.",
      authorityClass: "human-required",
      scopes: ["project:intent"],
      executionMode: "sync",
      idempotency: "cas",
      eventType: PROJECT_EVENT_TYPES.intentAmended,
      receiptType: HUMAN_PROPOSAL_RECEIPT_TYPE,
      input: amendIntentOperationInputSchema,
      output: amendIntentResponseSchema,
      problems: [
        {
          type: PROJECTS_PROBLEM_TYPES.intentConflict,
          status: 409,
          recoveryHint: INTENT_CONFLICT_RECOVERY_HINT,
        },
        PROJECT_NOT_FOUND_PROBLEM,
      ],
      extractDocument: (input) =>
        (input as AmendIntentOperationInput).payload as IntentPayload,
    },
  ];
}
