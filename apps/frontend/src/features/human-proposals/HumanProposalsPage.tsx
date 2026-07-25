import { useQuery } from "@tanstack/react-query";

import { fetchProposals } from "./human-proposals-api.js";
import { deriveInboxView } from "./human-proposals-view-model.js";
import { ProposalsInboxView } from "./ProposalsInboxView.js";

// Proposal inbox page (PKG-100). The route composition (AppRoutes) wires
// navigation; this page owns the inbox query.
export const PROPOSALS_QUERY_KEY = ["human-proposals", "inbox"] as const;

export interface HumanProposalsPageProps {
  readonly onSelectProposal: (proposalId: string) => void;
}

export function HumanProposalsPage({
  onSelectProposal,
}: HumanProposalsPageProps) {
  const proposals = useQuery({
    queryKey: PROPOSALS_QUERY_KEY,
    queryFn: () => fetchProposals(),
    retry: false,
  });
  const view = deriveInboxView({
    status: proposals.status,
    data: proposals.data,
  });
  return (
    <main>
      <h1>Human proposals</h1>
      <ProposalsInboxView view={view} onSelect={onSelectProposal} />
    </main>
  );
}
