import { createHash } from "node:crypto";
import { z } from "zod";

import { refuterFindingSchema } from "../planning/refuter/index.js";

// ─── Artifact primitives (PKG-200) ────────────────────────────────────────
// Single source for artifact schema types, digest algorithm, and planning
// cycle contract. Shared across backend + frontend via subpath import.

// SHA256 hex digest — the universal artifact identity mechanism.
export const artifactDigestSchema = z.string().regex(/^[0-9a-f]{64}$/);

// Known artifact kinds (append-only; v1 starts with planning-cycle-v1).
export const ARTIFACT_KINDS = ["planning-cycle-v1"] as const;
export type ArtifactKind = (typeof ARTIFACT_KINDS)[number];
export const artifactKindSchema = z.enum(ARTIFACT_KINDS);

// Producer principal types (contract §4: human or agent).
export const PRODUCER_PRINCIPAL_TYPES = ["agent", "human"] as const;
export type ProducerPrincipal = (typeof PRODUCER_PRINCIPAL_TYPES)[number];
export const producerPrincipalSchema = z.enum(PRODUCER_PRINCIPAL_TYPES);

// The artifact envelope (persisted in the `artifacts` table).
export const artifactSchema = z.object({
  id: z.uuid(),
  kind: artifactKindSchema,
  schemaVersion: z.string().min(1),
  value: z.unknown(),
  digest: artifactDigestSchema,
  producerPrincipal: producerPrincipalSchema,
  producerAttemptId: z.uuid(),
  parentArtifactIds: z.array(z.uuid()).default([]),
  projectId: z.uuid(),
  intentVersion: z.number().int().positive(),
  intentDigest: artifactDigestSchema,
  createdAt: z.iso.datetime(),
});
export type Artifact = z.infer<typeof artifactSchema>;

// ─── Digest algorithm (deterministic, AC1) ──────────────────────────────
// sha256 over RFC 8785 canonical JSON, using the same `json-canonicalize`
// library the backend uses (PRINCIPLE-011 single algorithm). Both
// contracts and backend converge on the same algorithm — no divergence.
// Key order and whitespace never change the digest; any semantic change does.

import { canonicalize } from "json-canonicalize";

export function canonicalizeArtifactValue(payload: unknown): string {
  const c = canonicalize(payload);
  if (c === undefined) {
    throw new Error("artifact payload is not JSON-serializable");
  }
  return c;
}

export function digestArtifactValue(payload: unknown): string {
  const canonical = canonicalizeArtifactValue(payload);
  return createHash("sha256").update(canonical, "utf8").digest("hex");
}

// ─── Planning cycle stages ───────────────────────────────────────────────
// Contract §14: intent-snapshot → planned → refuted → decided (linear
// progression, no skipping).

export const PLANNING_CYCLE_STAGES = [
  "intent-snapshot",
  "planned",
  "refuted",
  "decided",
] as const;
export type PlanningCycleStage = (typeof PLANNING_CYCLE_STAGES)[number];
export const planningCycleStageSchema = z.enum(PLANNING_CYCLE_STAGES);

// Stage transition table (authoritative, AC4).
// V1: strict linear — each stage can only advance to the next.
export const PLANNING_CYCLE_STAGE_TRANSITIONS: Record<
  PlanningCycleStage,
  readonly PlanningCycleStage[]
> = {
  "intent-snapshot": ["planned"],
  planned: ["refuted"],
  refuted: ["decided"],
  decided: [],
};

// ─── Planning cycle v1 contract (contract §14) ──────────────────────────
// Immutable artifact with typed stage content. Each stage preserves all
// prior fields (AC3). Strict schema: no extra keys allowed.

// PKG-209 fix: this used to be a SECOND, independent finding shape
// ({findingId, description}) that drifted from the refuter's own real
// output shape (`refuterFindingSchema`, PKG-202 — findingId, severity,
// claim, evidence, consequence, suggestedResolution). Nothing mapped one
// to the other; a real refuted artifact's stored value always contained
// the richer shape, so `planningCycleV1Schema`'s strict validation always
// rejected it once actually exercised end to end (PKG-209's S2 E2E fixture
// is what surfaced this — PRINCIPLE-011: single source, no second shape).
export const findingSchema = refuterFindingSchema;

export const milestoneSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1),
});

export const planSchema = z.object({
  milestones: z.array(milestoneSchema),
});

export const humanDecisionSchema = z
  .object({
    outcome: z.enum(["accepted", "rejected", "amend"]),
    reason: z.string().min(1),
  })
  .nullable();

export const sprintProposalSchema = z
  .object({
    sprints: z.array(
      z.object({
        id: z.string().min(1),
        tasks: z.array(z.string()),
      }),
    ),
  })
  .nullable();

export const taskProposalSchema = z.object({
  taskId: z.string().min(1),
  description: z.string().min(1),
  dependsOn: z.array(z.string()).default([]),
});

export const planningCycleV1Schema = z
  .object({
    projectId: z.uuid(),
    intentVersion: z.number().int().positive(),
    intentDigest: artifactDigestSchema,
    stage: planningCycleStageSchema,
    plan: planSchema.nullable().default(null),
    refutationFindings: z.array(findingSchema).nullable().default(null),
    humanDecision: humanDecisionSchema.default(null),
    sprintProposal: sprintProposalSchema.default(null),
    taskProposals: z.array(taskProposalSchema).default([]),
    producerPrincipal: producerPrincipalSchema,
    producerAttemptId: z.uuid(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type PlanningCycleV1 = z.infer<typeof planningCycleV1Schema>;

// Stage-presence requirements per stage:
// intent-snapshot: plan=null, refutationFindings=null, humanDecision=null
// planned:         plan!=null, refutationFindings=null, humanDecision=null
// refuted:         plan!=null, refutationFindings!=null, humanDecision=null
// decided:         plan!=null, refutationFindings!=null, humanDecision!=null

export function validatePlanningCycleStageContent(
  cycle: PlanningCycleV1,
): string[] {
  const errors: string[] = [];
  switch (cycle.stage) {
    case "intent-snapshot":
      if (cycle.plan !== null) errors.push("snapshot must not have plan");
      if (cycle.refutationFindings !== null)
        errors.push("snapshot must not have refutation findings");
      if (cycle.humanDecision !== null)
        errors.push("snapshot must not have human decision");
      break;
    case "planned":
      if (cycle.plan === null) errors.push("planned must have a plan");
      if (cycle.refutationFindings !== null)
        errors.push("planned must not have refutation findings");
      if (cycle.humanDecision !== null)
        errors.push("planned must not have human decision");
      break;
    case "refuted":
      if (cycle.plan === null) errors.push("refuted must have a plan");
      if (cycle.refutationFindings === null)
        errors.push("refuted must have refutation findings");
      if (cycle.humanDecision !== null)
        errors.push("refuted must not have human decision");
      break;
    case "decided":
      if (cycle.plan === null) errors.push("decided must have a plan");
      if (cycle.refutationFindings === null)
        errors.push("decided must have refutation findings");
      if (cycle.humanDecision === null)
        errors.push("decided must have human decision");
      break;
  }
  return errors;
}

// Validate a stage transition: returns true if moving from `from` to `to`.
export function isValidStageTransition(
  from: PlanningCycleStage,
  to: PlanningCycleStage,
): boolean {
  return (PLANNING_CYCLE_STAGE_TRANSITIONS[from] as readonly string[]).includes(
    to,
  );
}
