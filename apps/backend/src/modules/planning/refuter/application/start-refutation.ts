import { randomUUID } from "node:crypto";

import { z } from "zod";

import {
  AGENT_TURN_KIND,
  type RunSpec,
} from "@sv-playbook/contracts/agent-execution";

import type { ArtifactsService } from "../../../artifacts/index.js";
import type {
  AuthorityService,
  OperationDefinition,
  OperationExecutionOutcome,
  OperationExecutorContext,
  OperationHandler,
} from "../../../authority/index.js";
import type { CapabilityService } from "../../../mcp/index.js";
import type { JobEngine } from "../../../jobs/index.js";
import { compileRefuterContext } from "./refuter-context-pack.js";
import { REFUTER_OPERATION_IDS } from "./refuter-operation-definition.js";
import { REFUTER_ROLE_CONFIG } from "../role/refuter-role.js";

// Starts an independent refuter agent-turn against an already-planned
// artifact (PKG-209 glue: PKG-202 built the refuter's OWN result-submission
// handler — REFUTER_OPERATION_IDS.requestRefutation — but explicitly left
// "who triggers the refuter's turn" to the slice integration package, per
// its receipt's own suggested follow-up). This mints a FRESH delegation
// grant/capability scoped ONLY to requestRefutation, for the refuter role —
// a distinct session/attempt from the planner's (contract §13, AC2: planner
// and refuter sessions are distinct). The refuter NEVER receives the
// planner's reasoning/transcript — only the planned artifact's committed
// value (compileRefuterContext), preserving refuter independence (contract
// §13, stop condition: refuter using producer identity).

export const START_REFUTATION_OPERATION_ID =
  "planning.refuter.start-refutation-v1";

const startRefutationInputSchema = z
  .object({
    projectId: z.string().uuid(),
    plannedArtifactId: z.string().uuid(),
  })
  .strict();

const startRefutationOutputSchema = z.object({ jobId: z.string() }).strict();

export function createStartRefutationDefinition(): OperationDefinition {
  return {
    id: START_REFUTATION_OPERATION_ID,
    summary:
      "Starts an independent refuter agent-turn against a planned artifact. " +
      "Delegable: the human-interface role triggers it once planning succeeds.",
    authorityClass: "delegable",
    scopes: ["planning:refuter"],
    executionMode: "sync",
    idempotency: "none",
    eventType: null,
    receiptType: null,
    input: startRefutationInputSchema,
    output: startRefutationOutputSchema,
    problems: [],
  };
}

export interface StartRefutationHandlerDeps {
  readonly artifacts: ArtifactsService;
  // Only createGrant is needed. Typed as a pick (not the full service) so
  // the composition root can wire this BEFORE the authority service itself
  // exists (the authority service's own handlers map is built from THIS
  // handler) via a forwarding reference resolved by request time.
  readonly authority: Pick<AuthorityService, "createGrant">;
  readonly jobs: JobEngine;
  readonly capabilityService: CapabilityService;
  readonly intentProvider: (projectId: string) => Promise<{
    version: number;
    digest: string;
    payload: unknown;
  } | null>;
  readonly grantExpiryMs?: number;
}

const DEFAULT_GRANT_EXPIRY_MS = 600_000; // 10 minutes, same order as human-interface's

export function createStartRefutationHandler(
  deps: StartRefutationHandlerDeps,
): OperationHandler {
  const expiryMs = deps.grantExpiryMs ?? DEFAULT_GRANT_EXPIRY_MS;

  return {
    async execute(
      ctx: OperationExecutorContext,
    ): Promise<OperationExecutionOutcome> {
      const input = startRefutationInputSchema.parse(ctx.input);

      const planned = await deps.artifacts.getArtifact(input.plannedArtifactId);
      if (!planned || planned.projectId !== input.projectId) {
        return { ok: false, reason: "not-found" };
      }
      const intent = await deps.intentProvider(input.projectId);
      if (!intent) {
        return { ok: false, reason: "not-found" };
      }

      const contextPack = compileRefuterContext({
        intent,
        plannedArtifact: {
          id: planned.id,
          digest: planned.digest,
          value: planned.value,
        },
        evidence: [],
      });

      // The refuter turn is delegated on behalf of the SAME human whose
      // grant authorized the caller (human-interface) — a human-required
      // decision never gets made without a human owning it, and this is the
      // human who owns the active intent being planned.
      const humanSessionId = ctx.humanSessionId!;
      // The delegation grant's conversation_id column is a real uuid
      // (contract §4's grant shape, migration 030) — it is NOT the same
      // value as the RunSpec's free-form `conversation` field below (a
      // human-readable label the S2 E2E fixture's scripted port parses to
      // find the plannedArtifactId; the real grant/capability validation
      // never reads RunSpec.conversation, only the capability's own
      // conversation_id claim).
      const conversationId = randomUUID();
      const expiresAt = new Date(Date.now() + expiryMs);

      const grantResult = await deps.authority.createGrant({
        humanSessionId,
        projectId: input.projectId,
        conversationId,
        role: REFUTER_ROLE_CONFIG.role,
        operationIds: [REFUTER_OPERATION_IDS.requestRefutation],
        expiresAt,
      });
      if (!grantResult.ok) {
        // Every failure reason here (unknown-operation, operation-not-
        // delegable, invalid-expiry) is a wiring/config bug, not a user
        // input error the caller can retry differently — surface it loudly
        // instead of hiding it behind the generic not-found outcome.
        throw new Error(
          `start-refutation: createGrant failed (${grantResult.reason})`,
        );
      }

      const capability = await deps.capabilityService.mint({
        role: REFUTER_ROLE_CONFIG.role,
        projectId: input.projectId,
        conversationId,
        grantId: grantResult.grant.id,
        grantVersion: grantResult.grant.version,
        operationIds: [REFUTER_OPERATION_IDS.requestRefutation],
        expiresAt,
      });

      const runSpec: RunSpec = {
        project: input.projectId,
        conversation: `refutation-${input.plannedArtifactId}`,
        role: REFUTER_ROLE_CONFIG.role,
        contextDigest: contextPack.contextDigest,
        providerProfile: "opencode-v1",
        allowedCapabilities: [capability],
      };

      const createJobResult = await deps.jobs.createJob({
        kind: "refutation-turn",
        input: {
          projectId: input.projectId,
          plannedArtifactId: input.plannedArtifactId,
        },
        steps: [{ kind: AGENT_TURN_KIND, input: runSpec }],
      });
      if (!createJobResult.ok) {
        // Same reasoning as the grant failure above: no-steps/unknown-
        // effect-kind/invalid-input are all programming errors in this
        // handler's own RunSpec construction, never a valid recoverable
        // outcome for the caller.
        throw new Error(
          `start-refutation: createJob failed (${createJobResult.reason})`,
        );
      }

      return {
        ok: true,
        output: startRefutationOutputSchema.parse({
          jobId: createJobResult.job.id,
        }),
      };
    },
  };
}
