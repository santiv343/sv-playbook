import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { fetchArtifacts, fetchArtifact } from "./artifacts/artifacts-api.js";
import {
  decidePlan,
  type PlanBundle,
  type PlanDecisionOutcome,
} from "./decision/decision-api.js";
import { PlanDecisionView } from "./decision/PlanDecisionView.js";
import { fetchSprintBoard } from "../tasks/tasks-api.js";
import { SprintBoard } from "../tasks/SprintBoard.js";

// S2 (PKG-209): the plan/findings/proposal/board surface — the last leg of
// the conversation -> plan -> findings -> proposal -> board navigation
// chain. Reads the latest `refuted` planning-cycle-v1 artifact for the
// project (the exact bundle a human can decide over) and, once a decision
// materializes a sprint, the sprint board. This container owns fetching and
// the decide-call; PlanDecisionView/SprintBoard stay pure/presentational
// (PKG-203's own components, untouched).

export interface PlanBoardPageProps {
  readonly projectId: string;
}

interface RefutedArtifactValue {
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

function toBundle(artifactId: string, value: RefutedArtifactValue): PlanBundle {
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

  const latestRefuted = useQuery({
    queryKey: ["planning", "latest-refuted", projectId],
    queryFn: async () => {
      const list = await fetchArtifacts(projectId);
      const refuted = list.artifacts
        .filter((a) => a.kind === "planning-cycle-v1")
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      for (const summary of refuted) {
        const detail = await fetchArtifact(projectId, summary.id);
        const value = detail.value as RefutedArtifactValue;
        if (value.stage === "refuted") {
          return toBundle(detail.id, value);
        }
      }
      return null;
    },
  });

  const board = useQuery({
    queryKey: ["tasks", "sprint-board", projectId],
    queryFn: () => fetchSprintBoard(projectId),
  });

  async function handleDecide(outcome: PlanDecisionOutcome, reason: string) {
    if (!latestRefuted.data) return;
    setDecisionError(null);
    const result = await decidePlan(projectId, outcome, {
      refutedArtifactId: latestRefuted.data.refutedArtifactId,
      expectedVersion: latestRefuted.data.intentVersion,
      expectedDigest: latestRefuted.data.intentDigest,
      reason,
    });
    if (!result.ok) {
      setDecisionError(result.reason);
      return;
    }
    void queryClient.invalidateQueries({
      queryKey: ["planning", "latest-refuted", projectId],
    });
    void queryClient.invalidateQueries({
      queryKey: ["tasks", "sprint-board", projectId],
    });
  }

  return (
    <div data-plan-board-page>
      {decisionError && (
        <p role="alert" data-decision-error>
          {decisionError}
        </p>
      )}
      {latestRefuted.status === "pending" && <p>Loading plan…</p>}
      {latestRefuted.status === "success" && latestRefuted.data && (
        <PlanDecisionView
          bundle={latestRefuted.data}
          onDecide={(outcome, reason) => void handleDecide(outcome, reason)}
        />
      )}
      {latestRefuted.status === "success" && !latestRefuted.data && (
        <p data-no-refuted-plan>No refuted plan pending decision yet.</p>
      )}
      {board.status === "success" && board.data && (
        <SprintBoard sprint={board.data.sprint} tasks={board.data.tasks} />
      )}
    </div>
  );
}
