import { z } from "zod";

export const FINDING_SEVERITY_LEVELS = [
  "critical",
  "high",
  "medium",
  "low",
  "info",
] as const;

export const refuterFindingSchema = z.object({
  findingId: z.string().min(1),
  severity: z.enum(FINDING_SEVERITY_LEVELS),
  claim: z.string().min(1),
  evidence: z.string().min(1),
  consequence: z.string().min(1),
  suggestedResolution: z.string().min(1),
});

export const noMaterialFindingsSchema = z.object({
  isNoMaterialFindings: z.literal(true),
  justification: z.string().min(1),
});

export const refutationResultSchema: z.ZodType<
  | {
      isNoMaterialFindings: false;
      findings: Array<z.infer<typeof refuterFindingSchema>>;
    }
  | { isNoMaterialFindings: true; justification: string }
> = z.union([
  z.object({
    isNoMaterialFindings: z.literal(false),
    findings: z.array(refuterFindingSchema).min(1),
  }),
  z.object({
    isNoMaterialFindings: z.literal(true),
    justification: z.string().min(1),
  }),
]);

export const requestRefutationInputSchema = z
  .object({
    plannedArtifactId: z.string().uuid(),
    refuterAttemptId: z.string().uuid(),
    refutationResult: refutationResultSchema,
  })
  .strict();
