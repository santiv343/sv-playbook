// Types the plan-decision view renders (PKG-203). Mirrors the backend's
// planning-cycle-v1 shape it reads (contract's `refuted` artifact) — no
// second schema, just the fields this screen needs to show the human the
// EXACT bundle before they confirm/reject/amend (AC7: no copy/paste needed).

export interface PlanMilestone {
  readonly id: string;
  readonly description: string;
}

export interface PlanFinding {
  readonly findingId: string;
  readonly description: string;
}

export interface PlanTaskProposal {
  readonly taskId: string;
  readonly description: string;
  readonly dependsOn: readonly string[];
}

export interface PlanBundle {
  readonly refutedArtifactId: string;
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly milestones: readonly PlanMilestone[];
  readonly findings: readonly PlanFinding[];
  readonly taskProposals: readonly PlanTaskProposal[];
}

export type PlanDecisionOutcome = "accept" | "reject" | "amend";
