import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { fetchIntent } from "../projects/projects-api.js";
import { fetchArtifacts, fetchArtifact } from "./artifacts/artifacts-api.js";
import {
  decidePlan,
  requestPlanning,
  startRefutation,
  type PlanBundle,
  type PlanDecisionOutcome,
} from "./decision/decision-api.js";
import { PlanDecisionView } from "./decision/PlanDecisionView.js";
import { fetchSprintBoard } from "../tasks/tasks-api.js";
import { SprintBoard } from "../tasks/SprintBoard.js";

// S2 (PKG-209): the plan/findings/proposal/board surface — the conversation
// -> plan -> findings -> proposal -> board navigation chain's last leg.
// "Start planning"/"Start refutation" are direct human actions (both
// operations are delegable — a human may call them directly, same as
// amending an intent directly). Once a `refuted` artifact exists it renders
// PlanDecisionView (PKG-203, untouched); once a decision materializes a
// sprint, SprintBoard (PKG-203, untouched) appears. This container owns
// fetching/polling and the decide-call; the two components stay
// pure/presentational.

export interface PlanBoardPageProps {
  readonly projectId: string;
}

interface PlanningCycleArtifactValue {
  readonly stage: string;
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly plan: { milestones: { id: string; description: string }[] } | null;
  readonly refutationFindings:
    | {
        findingId: string;
        description?: string;
        claim?: string;
      }[]
    | null;
  readonly taskProposals: {
    taskId: string;
    description: string;
    dependsOn: string[];
  }[];
}

function toBundle(
  artifactId: string,
  value: PlanningCycleArtifactValue,
): PlanBundle {
  return {
    refutedArtifactId: artifactId,
    projectId: value.projectId,
    intentVersion: value.intentVersion,
    intentDigest: value.intentDigest,
    milestones: value.plan?.milestones ?? [],
    findings: (value.refutationFindings ?? []).map((f) => ({
      findingId: f.findingId,
      description: f.description ?? f.claim ?? "",
    })),
    taskProposals: value.taskProposals,
  };
}

export function PlanBoardPage({ projectId }: PlanBoardPageProps) {
  const queryClient = useQueryClient();
  const [decisionError, setDecisionError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const cycle = useQuery({
    queryKey: ["planning", "cycle", projectId],
    // Polls while planning/refutation is in flight — the S2 job pipeline is
    // asynchronous (agent-turn jobs), so the UI observes the artifact
    // trail appearing rather than assuming synchronous completion.
    refetchInterval: 1000,
    queryFn: async () => {
      const list = await fetchArtifacts(projectId);
      const cycleArtifacts = list.artifacts
        .filter((a) => a.kind === "planning-cycle-v1")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      let planned: { id: string } | null = null;
      let refuted: PlanBundle | null = null;
      for (const summary of cycleArtifacts) {
        const detail = await fetchArtifact(projectId, summary.id);
        const value = detail.value as PlanningCycleArtifactValue;
        if (value.stage === "refuted" && !refuted) {
          refuted = toBundle(detail.id, value);
        }
        if (value.stage === "planned" && !planned) {
          planned = { id: detail.id };
        }
      }
      return { planned, refuted };
    },
  });

  const board = useQuery({
    queryKey: ["tasks", "sprint-board", projectId],
    queryFn: () => fetchSprintBoard(projectId),
  });

  async function handleStartPlanning() {
    setActionError(null);
    const intentResult = await fetchIntent(projectId);
    if (!intentResult.ok) {
      setActionError("could not read the active intent");
      return;
    }
    const result = await requestPlanning(
      projectId,
      intentResult.intent.version,
      intentResult.intent.digest,
    );
    if (!result.ok) {
      setActionError("could not start planning");
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: ["planning", "cycle", projectId],
    });
  }

  async function handleStartRefutation(plannedArtifactId: string) {
    setActionError(null);
    const result = await startRefutation(projectId, plannedArtifactId);
    if (!result.ok) {
      setActionError("could not start refutation");
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: ["planning", "cycle", projectId],
    });
  }

  async function handleDecide(outcome: PlanDecisionOutcome, reason: string) {
    if (!cycle.data?.refuted) return;
    setDecisionError(null);
    const result = await decidePlan(projectId, outcome, {
      refutedArtifactId: cycle.data.refuted.refutedArtifactId,
      expectedVersion: cycle.data.refuted.intentVersion,
      expectedDigest: cycle.data.refuted.intentDigest,
      reason,
    });
    if (!result.ok) {
      setDecisionError(result.reason);
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: ["planning", "cycle", projectId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["tasks", "sprint-board", projectId],
    });
  }

  return (
    <div data-plan-board-page>
      {actionError && (
        <p role="alert" data-action-error>
          {actionError}
        </p>
      )}
      {decisionError && (
        <p role="alert" data-decision-error>
          {decisionError}
        </p>
      )}
      {cycle.status === "pending" && <p>Loading plan…</p>}
      {cycle.status === "success" &&
        !cycle.data.planned &&
        !cycle.data.refuted && (
          <button
            type="button"
            data-action="start-planning"
            onClick={() => void handleStartPlanning()}
          >
            Start planning
          </button>
        )}
      {cycle.status === "success" &&
        cycle.data.planned &&
        !cycle.data.refuted && (
          <button
            type="button"
            data-action="start-refutation"
            onClick={() => void handleStartRefutation(cycle.data.planned!.id)}
          >
            Start refutation
          </button>
        )}
      {cycle.status === "success" && cycle.data.refuted && (
        <PlanDecisionView
          bundle={cycle.data.refuted}
          onDecide={(outcome, reason) => void handleDecide(outcome, reason)}
        />
      )}
      {board.status === "success" && board.data && (
        <SprintBoard sprint={board.data.sprint} tasks={board.data.tasks} />
      )}
    </div>
  );
}
