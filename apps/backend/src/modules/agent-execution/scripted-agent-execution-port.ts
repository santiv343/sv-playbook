import type {
  AgentTurnReceipt,
  RunSpec,
} from "@sv-playbook/contracts/agent-execution";

import type { AuthorityService } from "../authority/application/authority-service.js";
import type { CapabilityService } from "../mcp/application/capability-service.js";
import type { EffectProbeResult } from "../jobs/index.js";
import type {
  AgentExecutionPort,
  AgentTurnObserveResult,
} from "./agent-execution-port.js";

// Deterministic, scripted agent-turn adapter (PKG-209). Exists ONLY for the
// S2 Playwright E2E fixture (stop condition guard: "an acceptance criterion
// depends on live model wording being deterministic" — use a fake/scripted
// adapter instead, never assert on live model prose). Selected in place of
// OpenCodeAgentExecutionPort by an explicit environment flag
// (SVP_FAKE_AGENT_EXECUTION=1) that main.ts/app.ts read; production never
// sets that flag.
//
// Behavior is entirely role-driven, with NO knowledge of real agent
// reasoning:
// - planner: returns a fixed, schema-valid PlannerOutput. handlePlannerResult
//   (the worker-loop onStepOutcome hook, PKG-209) turns this into the
//   `planned` artifact exactly as it would for a real agent's structured
//   output.
// - refuter: the REAL production design has the refuter agent call the
//   `planning.refuter.request-refutation` operation itself, mid-turn, via
//   its minted capability (contract §5/§11, PKG-104's MCP endpoint). This
//   scripted port reproduces that CALL — not the tool-calling protocol
//   around it — by decoding the capability the RunSpec carries and invoking
//   the SAME `AuthorityService.executeOperation` the MCP endpoint would
//   have invoked, with an agent principal derived from the SAME capability
//   claims `mcp-service.ts`'s `makePrincipal` derives. This is the
//   documented "fake/scripted" seam, never a second write path
//   (PRINCIPLE-011: it calls the one real operation, does not reimplement
//   artifact creation).
// - any other role: completes immediately with a trivial receipt (never
//   exercised by the S2 E2E fixture; kept safe so an accidental S1 run
//   against this port does not hang).

export interface ScriptedAgentExecutionPortDeps {
  readonly authorityService: AuthorityService;
  readonly capabilityService: CapabilityService;
}

const FIXED_PLANNER_OUTPUT = {
  plan: {
    milestones: [{ id: "m1", description: "S2 E2E fixture milestone" }],
  },
  sprints: [{ id: "sprint-1", tasks: ["t1"] }],
  tasks: [
    {
      taskId: "t1",
      description: "S2 E2E fixture task",
      dependsOn: [],
      observableAcceptance: "the fixture task exists on the board",
    },
  ],
};

const REQUEST_REFUTATION_OPERATION_ID = "planning.refuter.request-refutation";

export class ScriptedAgentExecutionPort implements AgentExecutionPort {
  private readonly specs = new Map<string, RunSpec>();

  constructor(private readonly deps: ScriptedAgentExecutionPortDeps) {}

  async start(
    spec: RunSpec,
    effectKey: string,
  ): Promise<{ sessionId: string; turnId: string }> {
    this.specs.set(effectKey, spec);
    return { sessionId: effectKey, turnId: `turn-${effectKey}` };
  }

  async observe(
    sessionId: string,
    turnId: string,
  ): Promise<AgentTurnObserveResult> {
    const spec = this.specs.get(sessionId);
    this.specs.delete(sessionId);
    const contextDigest = spec?.contextDigest ?? "a".repeat(64);

    if (spec?.role === "refuter") {
      const outcome = await this.submitScriptedRefutation(spec);
      if (!outcome.ok) {
        return { state: "failed", detail: outcome.detail };
      }
    }

    const receipt: AgentTurnReceipt = {
      providerSessionId: sessionId,
      providerTurnId: turnId,
      contextDigest,
      structuredOutput:
        spec?.role === "planner" ? FIXED_PLANNER_OUTPUT : { scripted: true },
    };
    return { state: "completed", receipt };
  }

  private async submitScriptedRefutation(
    spec: RunSpec,
  ): Promise<{ ok: true } | { ok: false; detail: string }> {
    const token = spec.allowedCapabilities[0];
    if (!token) {
      return { ok: false, detail: "refuter RunSpec carries no capability" };
    }
    let claims;
    try {
      claims = await this.deps.capabilityService.validate(token);
    } catch (error) {
      return { ok: false, detail: `invalid capability: ${String(error)}` };
    }

    // The plannedArtifactId travels in the conversation id
    // (`refutation-${plannedArtifactId}` — see start-refutation.ts); the
    // scripted port has no other channel to it, by design (it does not
    // read real prompt content — nothing does, mirroring production).
    const plannedArtifactId = spec.conversation.startsWith("refutation-")
      ? spec.conversation.slice("refutation-".length)
      : undefined;
    if (!plannedArtifactId) {
      return {
        ok: false,
        detail: `cannot derive plannedArtifactId from conversation ${spec.conversation}`,
      };
    }

    const result = await this.deps.authorityService.executeOperation({
      principal: {
        kind: "agent",
        role: claims.sub as never,
        projectId: claims.project_id,
        conversationId: claims.conversation_id,
        grantId: claims.grant_id,
      },
      operationId: REQUEST_REFUTATION_OPERATION_ID,
      input: {
        plannedArtifactId,
        refuterAttemptId: crypto.randomUUID(),
        refutationResult: {
          isNoMaterialFindings: true,
          justification: "S2 E2E scripted fixture: no material findings",
        },
      },
    });
    if (!result.ok) {
      return {
        ok: false,
        detail: `request-refutation failed: ${result.reason}`,
      };
    }
    return { ok: true };
  }

  async cancel(sessionId: string): Promise<void> {
    this.specs.delete(sessionId);
  }

  async probe(): Promise<EffectProbeResult<AgentTurnReceipt>> {
    return { state: "not-started" };
  }

  reconcile(_effectKey: string, receipt: unknown): AgentTurnReceipt {
    return receipt as AgentTurnReceipt;
  }
}
