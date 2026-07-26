import { z } from "zod";

import type { OperationDefinition } from "../../../authority/index.js";

export const REFUTER_OPERATION_IDS = {
  requestRefutation: "planning.refuter.request-refutation",
} as const;

export function createRefuterOperationDefinition(): OperationDefinition {
  return {
    id: REFUTER_OPERATION_IDS.requestRefutation,
    summary:
      "Submits refutation findings for a planned artifact. " +
      "The refuter must have a different attempt/session than the planner.",
    authorityClass: "delegable",
    scopes: ["planning:refuter"],
    executionMode: "sync",
    idempotency: "none",
    eventType: null,
    receiptType: null,
    input: z
      .object({
        plannedArtifactId: z.string().uuid(),
        refuterAttemptId: z.string().uuid(),
        refutationResult: z.union([
          z.object({
            isNoMaterialFindings: z.literal(false),
            findings: z
              .array(
                z.object({
                  findingId: z.string().min(1),
                  severity: z.enum([
                    "critical",
                    "high",
                    "medium",
                    "low",
                    "info",
                  ]),
                  claim: z.string().min(1),
                  evidence: z.string().min(1),
                  consequence: z.string().min(1),
                  suggestedResolution: z.string().min(1),
                }),
              )
              .min(1),
          }),
          z.object({
            isNoMaterialFindings: z.literal(true),
            justification: z.string().min(1),
          }),
        ]),
      })
      .strict(),
    output: z.object({ artifactId: z.string().uuid() }).strict(),
    problems: [],
  };
}
