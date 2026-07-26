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

// S2 (PKG-209): sends the human's decision to the decision plugin's direct
// HTTP route (`/api/plans/:projectId/decisions/:outcome`). A human principal
// executing a human-required operation runs it immediately — no separate
// proposal-confirm step (contract §4; that detour exists only for an AGENT
// reaching a human-required operation).
export interface DecideInput {
  readonly refutedArtifactId: string;
  readonly expectedVersion: number;
  readonly expectedDigest: string;
  readonly reason: string;
}

export type DecideResult =
  | { readonly ok: true; readonly output: unknown }
  | { readonly ok: false; readonly reason: string };

// S2 (PKG-209): direct human-triggered planning/refutation start. Both
// operations are delegable (contract §4) — a human may call them directly,
// the same way a human can amend an intent directly. This is the "Start
// planning" / "Start refutation" product action.
export async function requestPlanning(
  projectId: string,
  intentVersion: number,
  intentDigest: string,
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/plans/${projectId}/request-planning`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ intentVersion, intentDigest }),
  });
  return { ok: res.ok };
}

export async function startRefutation(
  projectId: string,
  plannedArtifactId: string,
): Promise<{ ok: boolean }> {
  const res = await fetch(`/api/plans/${projectId}/start-refutation`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ plannedArtifactId }),
  });
  return { ok: res.ok };
}

export async function decidePlan(
  projectId: string,
  outcome: PlanDecisionOutcome,
  input: DecideInput,
): Promise<DecideResult> {
  const body: Record<string, unknown> = {
    refutedArtifactId: input.refutedArtifactId,
    expectedVersion: input.expectedVersion,
    expectedDigest: input.expectedDigest,
  };
  if (outcome === "reject") body.reason = input.reason;
  if (outcome === "amend") body.amendmentReason = input.reason;

  const res = await fetch(`/api/plans/${projectId}/decisions/${outcome}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  if (res.ok) {
    const output = (await res.json()) as { output: unknown };
    return { ok: true, output: output.output };
  }
  const problem = (await res.json().catch(() => ({}))) as {
    reason?: string;
  };
  return { ok: false, reason: problem.reason ?? `http-${res.status}` };
}
