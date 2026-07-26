import type {
  ArtifactRecord,
  ArtifactsService,
} from "../../../artifacts/index.js";
import type { OperationExecutionOutcome, OperationExecutorContext, OperationHandler } from "../../../authority/index.js";

export interface RefuterHandlerDeps {
  readonly artifactsService: ArtifactsService;
}

const REFUTED_STAGE = "refuted";

function buildRefutedValue(
  plannedValue: Record<string, unknown>,
  refuterAttemptId: string,
  findings: Array<{
    findingId: string;
    severity: string;
    claim: string;
    evidence: string;
    consequence: string;
    suggestedResolution: string;
  }>,
): Record<string, unknown> {
  return {
    projectId: plannedValue.projectId,
    intentVersion: plannedValue.intentVersion,
    intentDigest: plannedValue.intentDigest,
    stage: REFUTED_STAGE,
    plan: plannedValue.plan,
    refutationFindings: findings,
    humanDecision: null,
    sprintProposal: plannedValue.sprintProposal ?? null,
    taskProposals: plannedValue.taskProposals ?? [],
    producerPrincipal: "agent",
    producerAttemptId: refuterAttemptId,
    createdAt: new Date().toISOString(),
  };
}

export function createRequestRefutationHandler(
  deps: RefuterHandlerDeps,
): OperationHandler {
  const { artifactsService } = deps;

  return {
    async execute(
      ctx: OperationExecutorContext,
    ): Promise<OperationExecutionOutcome> {
      const input = ctx.input as {
        plannedArtifactId: string;
        refuterAttemptId: string;
        refutationResult:
          | { isNoMaterialFindings: false; findings: Array<Record<string, string>> }
          | { isNoMaterialFindings: true; justification: string };
      };

      // Look up the planned artifact
      const plannedArtifact = await artifactsService.getArtifact(
        input.plannedArtifactId,
      );
      if (!plannedArtifact) {
        return { ok: false, reason: "not-found" };
      }

      // AC1: identity guard — refuter MUST differ from planner
      if (plannedArtifact.producerAttemptId === input.refuterAttemptId) {
        return { ok: false, reason: "not-found" };
      }

      // Build findings array
      let findings: Array<{
        findingId: string;
        severity: string;
        claim: string;
        evidence: string;
        consequence: string;
        suggestedResolution: string;
      }>;

      if (input.refutationResult.isNoMaterialFindings) {
        findings = [
          {
            findingId: "no-material-findings",
            severity: "info",
            claim: "No material findings",
            evidence: input.refutationResult.justification,
            consequence: "None identified",
            suggestedResolution: "Proceed with plan as-is",
          },
        ];
      } else {
        findings = input.refutationResult.findings.map((f) => ({
          findingId: f.findingId,
          severity: f.severity,
          claim: f.claim,
          evidence: f.evidence,
          consequence: f.consequence,
          suggestedResolution: f.suggestedResolution,
        }));
      }

      // Build the refuted artifact value — preserves plan intact (AC2)
      const refutedValue = buildRefutedValue(
        plannedArtifact.value as Record<string, unknown>,
        input.refuterAttemptId,
        findings,
      );

      // Create the refuted artifact (NEW artifact, AC5: does not overwrite)
      const artifact = await artifactsService.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: refutedValue,
        producerPrincipal: "agent",
        producerAttemptId: input.refuterAttemptId,
        parentArtifactIds: [input.plannedArtifactId],
        projectId: plannedArtifact.projectId,
        intentVersion: plannedArtifact.intentVersion,
        intentDigest: plannedArtifact.intentDigest,
      });

      return {
        ok: true,
        output: { artifactId: artifact.id },
      };
    },
  };
}

export type { OperationHandler };
