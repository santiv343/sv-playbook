import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import {
  confirmProposal,
  fetchProposalDetail,
  rejectProposal,
  type ConfirmProposalResult,
} from "./human-proposals-api.js";
import { deriveProposalDetailView } from "./human-proposals-view-model.js";
import { PROPOSALS_QUERY_KEY } from "./HumanProposalsPage.js";
import {
  ProposalDetailView,
  type ProposalOutcome,
} from "./ProposalDetailView.js";

// Proposal detail page (PKG-100): the human decides over the EXACT digest
// they were shown. A typed failure (not-pending/digest/stale/grant-invalid)
// renders its recovery hint; a success renders the receipt. The inbox query
// is invalidated after any decision.

export interface HumanProposalDetailPageProps {
  readonly proposalId: string;
}

function outcomeFromConfirm(result: ConfirmProposalResult): ProposalOutcome {
  if (result.ok) {
    return { kind: "confirmed", receipt: result.receipt };
  }
  switch (result.reason) {
    case "not-pending":
      return {
        kind: "failed",
        reason: "not-pending",
        message: result.problem.recoveryHint ?? "Reload the inbox.",
      };
    case "digest-mismatch":
      return {
        kind: "failed",
        reason: "digest-mismatch",
        message: result.problem.recoveryHint ?? "Refetch the proposal.",
      };
    case "grant-invalid":
      return {
        kind: "failed",
        reason: "grant-invalid",
        message: result.problem.recoveryHint ?? "Create a new grant.",
      };
    case "stale":
      return {
        kind: "failed",
        reason: "stale",
        message: result.problem.recoveryHint ?? "Re-propose.",
      };
    default:
      return {
        kind: "failed",
        reason: result.reason,
        message: "The confirmation could not be completed.",
      };
  }
}

export function HumanProposalDetailPage({
  proposalId,
}: HumanProposalDetailPageProps) {
  const queryClient = useQueryClient();
  const [outcome, setOutcome] = useState<ProposalOutcome | null>(null);

  const detail = useQuery({
    queryKey: ["human-proposals", "detail", proposalId],
    queryFn: () => fetchProposalDetail(proposalId),
    retry: false,
  });

  const confirm = useMutation({
    mutationFn: (input: { digest: string; expectedVersion: number }) =>
      confirmProposal(proposalId, input),
    onSuccess: (result) => {
      setOutcome(outcomeFromConfirm(result));
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      void queryClient.invalidateQueries({
        queryKey: ["human-proposals", "detail", proposalId],
      });
    },
  });

  const reject = useMutation({
    mutationFn: () => rejectProposal(proposalId, {}),
    onSuccess: (result) => {
      if (result.ok) {
        setOutcome({ kind: "rejected" });
      } else if (result.reason === "not-pending") {
        setOutcome({
          kind: "failed",
          reason: "not-pending",
          message: result.problem.recoveryHint ?? "Reload the inbox.",
        });
      } else {
        setOutcome({
          kind: "failed",
          reason: result.reason,
          message: "The rejection could not be completed.",
        });
      }
      void queryClient.invalidateQueries({ queryKey: PROPOSALS_QUERY_KEY });
      void queryClient.invalidateQueries({
        queryKey: ["human-proposals", "detail", proposalId],
      });
    },
  });

  if (detail.status === "pending") {
    return <p data-proposal-detail-state="loading">Loading proposal…</p>;
  }
  if (detail.status === "error" || !detail.data) {
    return (
      <p data-proposal-detail-state="unavailable" role="alert">
        The proposal is unavailable right now.
      </p>
    );
  }
  if (!detail.data.ok) {
    return (
      <p data-proposal-detail-state={detail.data.reason} role="alert">
        {detail.data.reason === "not-found"
          ? "This proposal does not exist."
          : detail.data.reason === "unauthenticated"
            ? "A human session is required to see this proposal."
            : "The proposal is unavailable right now."}
      </p>
    );
  }

  const view = deriveProposalDetailView(detail.data.detail);
  return (
    <main>
      <ProposalDetailView
        view={view}
        pending={confirm.isPending || reject.isPending}
        outcome={outcome}
        onConfirm={() =>
          confirm.mutate({
            digest: view.digest,
            expectedVersion: view.expectedVersion,
          })
        }
        onReject={() => reject.mutate()}
      />
    </main>
  );
}
