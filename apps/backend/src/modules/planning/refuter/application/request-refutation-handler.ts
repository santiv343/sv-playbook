import type { ArtifactsService } from "../../../artifacts/index.js";
import type {
  OperationExecutionOutcome,
  OperationExecutorContext,
  OperationHandler,
} from "../../../authority/index.js";

export interface RefuterHandlerDeps {
  readonly artifactsService: ArtifactsService;
}

interface FindingInput {
  readonly findingId: string;
  readonly severity: string;
  readonly claim: string;
  readonly evidence: string;
  readonly consequence: string;
  readonly suggestedResolution: string;
}

interface RefutationResultWithFindings {
  readonly isNoMaterialFindings: false;
  readonly findings: readonly FindingInput[];
}

interface RefutationResultNoFindings {
  readonly isNoMaterialFindings: true;
  readonly justification: string;
}

type RefutationInput = {
  readonly plannedArtifactId: string;
  readonly refuterAttemptId: string;
  readonly refutationResult:
    RefutationResultWithFindings | RefutationResultNoFindings;
};

const REFUTED_STAGE = "refuted";

function buildRefutedValue(
  plannedValue: Record<string, unknown>,
  refuterAttemptId: string,
  findings: readonly FindingInput[],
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
    producerPrincipal: "agent" as const,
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
      const input = ctx.input as RefutationInput;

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

      let findings: readonly FindingInput[];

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
        findings = input.refutationResult.findings;
      }

      // Idempotency (PKG-209, AC5 restart boundary "after refuter completion,
      // before artifact creation"): a retried call for the SAME refuter
      // attempt against the SAME planned artifact must return the existing
      // refuted artifact, never create a second one. Same convention as
      // the planner's own idempotency check (planner-service.ts,
      // producerAttemptId + kind + intentDigest match) — single source for
      // "what identifies a duplicate retry" across both producers.
      const existing = await artifactsService.listByProject(
        plannedArtifact.projectId,
      );
      const duplicate = existing.find(
        (a) =>
          a.kind === "planning-cycle-v1" &&
          a.producerAttemptId === input.refuterAttemptId &&
          a.parentArtifactIds.includes(input.plannedArtifactId),
      );
      if (duplicate) {
        return { ok: true, output: { artifactId: duplicate.id } };
      }

      const refutedValue = buildRefutedValue(
        plannedArtifact.value as Record<string, unknown>,
        input.refuterAttemptId,
        findings,
      );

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
