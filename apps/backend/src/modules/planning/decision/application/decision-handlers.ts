import { planningCycleV1Schema } from "@sv-playbook/contracts/artifacts";
import {
  DECISION_EVENT_TYPES,
  type AcceptPlanInput,
  type AmendPlanInput,
  type RejectPlanInput,
} from "@sv-playbook/contracts/planning/decision";
import { validateDependencyGraph } from "@sv-playbook/contracts/tasks";

import type { ArtifactsService } from "../../../artifacts/index.js";
import type {
  OperationExecutionOutcome,
  OperationExecutorContext,
  OperationHandler,
  OperationHandlers,
} from "../../../authority/index.js";
import type { TasksService } from "../../../tasks/index.js";
import {
  validatePlanningCycleTransition,
  type PlanningCycleV1,
} from "../../model/planning-cycle.js";

// Decision handlers (PKG-203, contract §14/§4). Bridges the authority
// registry to the SAME service calls the tasks/artifacts modules already
// expose — no second ad-hoc write path (PRINCIPLE-011). accept-plan-v1 is
// the ONLY operation that both creates the `decided` artifact AND calls
// materializeSprintAndTasks, in the caller's (authority confirmation)
// transaction: `artifactsServiceForExec`/`tasksServiceForExec` bind a fresh
// service instance to `ctx.exec`, exactly the pattern
// `project-operation-handlers.ts` uses for `projects.intent.amend`.

export interface DecisionRepositoryPort {
  // Read-only: no transaction binding needed (contract §8's active intent is
  // read, never mutated, by this package).
  findActiveIntent(
    projectId: string,
  ): Promise<{ version: number; digest: string } | null>;
}

export interface DecisionHandlerDeps {
  readonly projectsRepository: DecisionRepositoryPort;
  readonly artifactsServiceForExec: (exec: unknown) => ArtifactsService;
  readonly tasksServiceForExec: (exec: unknown) => TasksService;
}

// Thrown for a batch that fails dependency-graph validation. Bubbles through
// the authority runner's transaction, which rolls back — the proposal stays
// `pending` (AC4: rejected BEFORE any write, no partial state, no dead end:
// the human can re-request planning against a corrected bundle).
export class DependencyGraphError extends Error {
  constructor(readonly errors: readonly string[]) {
    super(`invalid task dependency graph: ${errors.join("; ")}`);
    this.name = "DependencyGraphError";
  }
}

function parseRefutedValue(value: unknown): PlanningCycleV1 | null {
  const parsed = planningCycleV1Schema.safeParse(value);
  if (!parsed.success || parsed.data.stage !== "refuted") return null;
  return parsed.data;
}

async function checkFreshnessAndLoad(
  deps: DecisionHandlerDeps,
  artifacts: ArtifactsService,
  input: {
    projectId: string;
    refutedArtifactId: string;
    expectedVersion: number;
    expectedDigest: string;
  },
): Promise<
  | { ok: true; refutedArtifactId: string; cycle: PlanningCycleV1 }
  | { ok: false; outcome: OperationExecutionOutcome }
> {
  const refuted = await artifacts.getArtifact(input.refutedArtifactId);
  if (!refuted) {
    return { ok: false, outcome: { ok: false, reason: "not-found" } };
  }
  const cycle = parseRefutedValue(refuted.value);
  if (!cycle) {
    return { ok: false, outcome: { ok: false, reason: "not-found" } };
  }
  const activeIntent = await deps.projectsRepository.findActiveIntent(
    input.projectId,
  );
  if (!activeIntent) {
    return { ok: false, outcome: { ok: false, reason: "not-found" } };
  }
  // AC1: stale intent/plan/digest blocks confirmation — the refuted
  // artifact AND the human's confirmed digest must both still match the
  // CURRENT active intent.
  if (
    activeIntent.version !== input.expectedVersion ||
    activeIntent.digest !== input.expectedDigest ||
    refuted.intentVersion !== input.expectedVersion ||
    refuted.intentDigest !== input.expectedDigest
  ) {
    return {
      ok: false,
      outcome: {
        ok: false,
        reason: "stale",
        currentVersion: activeIntent.version,
        currentDigest: activeIntent.digest,
      },
    };
  }
  return { ok: true, refutedArtifactId: input.refutedArtifactId, cycle };
}

function buildDecidedValue(
  cycle: PlanningCycleV1,
  humanDecision: PlanningCycleV1["humanDecision"],
  producerAttemptId: string,
): PlanningCycleV1 {
  return {
    ...cycle,
    stage: "decided",
    humanDecision,
    producerPrincipal: "human",
    producerAttemptId,
    createdAt: new Date().toISOString(),
  };
}

export function createDecisionHandlers(
  deps: DecisionHandlerDeps,
): OperationHandlers {
  const acceptHandler: OperationHandler = {
    async execute(ctx: OperationExecutorContext) {
      const input = ctx.input as AcceptPlanInput;
      const artifacts = deps.artifactsServiceForExec(ctx.exec);
      const loaded = await checkFreshnessAndLoad(deps, artifacts, input);
      if (!loaded.ok) return loaded.outcome;
      const { cycle } = loaded;

      // Idempotency (PKG-209, AC5 restart boundary "during materialization,
      // before/after the DB transaction commits"): a human principal
      // executes this operation directly (contract §4 — no CAS/proposal
      // detour for a human caller), so a retried confirmation (the human's
      // client resubmits after a crash/timeout, having never seen the first
      // success response) must return the SAME decided artifact and
      // materialization, never create a second sprint. Keyed on the
      // refuted artifact already having a `decided`/`accepted` child —
      // `materializeSprintAndTasks`'s OWN idempotency (PKG-203) is keyed on
      // `decidedArtifactId`, which is useless against a retry that would
      // otherwise mint a brand-new decided artifact id every time.
      const priorDecisions = await artifacts.listByProject(input.projectId);
      const priorAccepted = priorDecisions.find(
        (a) =>
          a.kind === "planning-cycle-v1" &&
          a.parentArtifactIds.includes(loaded.refutedArtifactId) &&
          (a.value as { stage?: string; humanDecision?: { outcome?: string } })
            .stage === "decided" &&
          (a.value as { humanDecision?: { outcome?: string } }).humanDecision
            ?.outcome === "accepted",
      );
      if (priorAccepted) {
        const tasks = deps.tasksServiceForExec(ctx.exec);
        const existingMaterialization = await tasks.materializeSprintAndTasks(
          ctx.exec,
          ctx.emit,
          {
            decidedArtifactId: priorAccepted.id,
            projectId: input.projectId,
            intentVersion: cycle.intentVersion,
            intentDigest: cycle.intentDigest,
            taskProposals: cycle.taskProposals,
          },
        );
        if (existingMaterialization.ok) {
          return {
            ok: true,
            output: {
              decidedArtifactId: priorAccepted.id,
              sprintId: existingMaterialization.sprintId,
              taskIds: [...existingMaterialization.taskIds],
            },
          };
        }
      }

      // AC4/AC8: validate the WHOLE dependency batch BEFORE any write —
      // including before the decided artifact itself is created.
      const graph = validateDependencyGraph(cycle.taskProposals);
      if (!graph.ok) {
        throw new DependencyGraphError(graph.errors);
      }

      const humanSessionId = ctx.humanSessionId!;
      const decidedValue = buildDecidedValue(
        cycle,
        { outcome: "accepted", reason: "human confirmed accept-plan-v1" },
        humanSessionId,
      );
      const transitionErrors = validatePlanningCycleTransition(
        "refuted",
        "decided",
        decidedValue,
      );
      if (transitionErrors.length > 0) {
        throw new Error(
          `invalid planning cycle transition: ${transitionErrors.join("; ")}`,
        );
      }

      const artifact = await artifacts.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: decidedValue,
        producerPrincipal: "human",
        producerAttemptId: humanSessionId,
        parentArtifactIds: [loaded.refutedArtifactId],
        projectId: input.projectId,
        intentVersion: cycle.intentVersion,
        intentDigest: cycle.intentDigest,
      });

      const tasks = deps.tasksServiceForExec(ctx.exec);
      const materialization = await tasks.materializeSprintAndTasks(
        ctx.exec,
        ctx.emit,
        {
          decidedArtifactId: artifact.id,
          projectId: input.projectId,
          intentVersion: cycle.intentVersion,
          intentDigest: cycle.intentDigest,
          taskProposals: cycle.taskProposals,
        },
      );
      if (!materialization.ok) {
        // Defense in depth: the same validation ran above; this branch
        // means the two checks disagreed, which is a programming error.
        throw new DependencyGraphError(materialization.errors);
      }

      await ctx.emit({
        eventType: DECISION_EVENT_TYPES.planAccepted,
        payload: {
          projectId: input.projectId,
          refutedArtifactId: loaded.refutedArtifactId,
          decidedArtifactId: artifact.id,
          sprintId: materialization.sprintId,
          taskCount: materialization.taskIds.length,
        },
      });

      return {
        ok: true,
        output: {
          decidedArtifactId: artifact.id,
          sprintId: materialization.sprintId,
          taskIds: [...materialization.taskIds],
        },
      };
    },
  };

  const rejectHandler: OperationHandler = {
    async execute(ctx: OperationExecutorContext) {
      const input = ctx.input as RejectPlanInput;
      const artifacts = deps.artifactsServiceForExec(ctx.exec);
      const loaded = await checkFreshnessAndLoad(deps, artifacts, input);
      if (!loaded.ok) return loaded.outcome;
      const { cycle } = loaded;

      const humanSessionId = ctx.humanSessionId!;
      const decidedValue = buildDecidedValue(
        cycle,
        { outcome: "rejected", reason: input.reason },
        humanSessionId,
      );
      const transitionErrors = validatePlanningCycleTransition(
        "refuted",
        "decided",
        decidedValue,
      );
      if (transitionErrors.length > 0) {
        throw new Error(
          `invalid planning cycle transition: ${transitionErrors.join("; ")}`,
        );
      }

      // AC6: reject creates NO sprint/tasks — only the decision artifact.
      const artifact = await artifacts.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: decidedValue,
        producerPrincipal: "human",
        producerAttemptId: humanSessionId,
        parentArtifactIds: [loaded.refutedArtifactId],
        projectId: input.projectId,
        intentVersion: cycle.intentVersion,
        intentDigest: cycle.intentDigest,
      });

      await ctx.emit({
        eventType: DECISION_EVENT_TYPES.planRejected,
        payload: {
          projectId: input.projectId,
          refutedArtifactId: loaded.refutedArtifactId,
          decidedArtifactId: artifact.id,
          reason: input.reason,
        },
      });

      return { ok: true, output: { decidedArtifactId: artifact.id } };
    },
  };

  const amendHandler: OperationHandler = {
    async execute(ctx: OperationExecutorContext) {
      const input = ctx.input as AmendPlanInput;
      const artifacts = deps.artifactsServiceForExec(ctx.exec);
      const loaded = await checkFreshnessAndLoad(deps, artifacts, input);
      if (!loaded.ok) return loaded.outcome;
      const { cycle } = loaded;

      const humanSessionId = ctx.humanSessionId!;
      const decidedValue = buildDecidedValue(
        cycle,
        { outcome: "amend", reason: input.amendmentReason },
        humanSessionId,
      );
      const transitionErrors = validatePlanningCycleTransition(
        "refuted",
        "decided",
        decidedValue,
      );
      if (transitionErrors.length > 0) {
        throw new Error(
          `invalid planning cycle transition: ${transitionErrors.join("; ")}`,
        );
      }

      // Out of scope: no second planner loop here. This records the amend
      // decision only; the frontend uses `canRetriggerPlanning` to call
      // planning.request-planning (PKG-201) again.
      const artifact = await artifacts.createArtifact({
        kind: "planning-cycle-v1",
        schemaVersion: "1",
        value: decidedValue,
        producerPrincipal: "human",
        producerAttemptId: humanSessionId,
        parentArtifactIds: [loaded.refutedArtifactId],
        projectId: input.projectId,
        intentVersion: cycle.intentVersion,
        intentDigest: cycle.intentDigest,
      });

      return {
        ok: true,
        output: { decidedArtifactId: artifact.id, canRetriggerPlanning: true },
      };
    },
  };

  return new Map([
    ["planning.decision.accept-plan-v1", acceptHandler],
    ["planning.decision.reject-plan-v1", rejectHandler],
    ["planning.decision.amend-plan-v1", amendHandler],
  ]);
}
