import {
  AUTHORITY_PROBLEM_TYPES,
  confirmHumanProposalRequestSchema,
  confirmHumanProposalResponseSchema,
  digestMismatchProblemSchema,
  grantInvalidProblemSchema,
  humanProposalDetailResponseSchema,
  listHumanProposalsResponseSchema,
  proposalNotPendingProblemSchema,
  rejectHumanProposalRequestSchema,
  rejectHumanProposalResponseSchema,
  staleVersionProblemSchema,
  type ConfirmHumanProposalRequest,
  type DigestMismatchProblem,
  type GrantInvalidProblem,
  type HumanProposal,
  type HumanProposalDetailResponse,
  type HumanProposalReceipt,
  type HumanProposalStatus,
  type ProposalNotPendingProblem,
  type RejectHumanProposalRequest,
  type StaleVersionProblem,
} from "@sv-playbook/contracts/authority";

// Same-origin human-proposals API client (PKG-100). The session cookie is
// HttpOnly and handled entirely by the browser; this client never reads or
// stores it. Expected failures come back as typed results, never thrown,
// and never as invented success; the 409 variants are distinguished by the
// problem URN (the machine contract), not by prose.

export type ProposalsFailureReason =
  | "unauthenticated"
  | "unavailable"
  | "not-found"
  | "invalid-request";

export type ProposalsFailure = {
  readonly ok: false;
  readonly reason: ProposalsFailureReason;
};

export type ListProposalsResult =
  | { readonly ok: true; readonly proposals: HumanProposal[] }
  | ProposalsFailure;

export type ProposalDetailResult =
  | { readonly ok: true; readonly detail: HumanProposalDetailResponse }
  | ProposalsFailure;

export type ConfirmProposalResult =
  | {
      readonly ok: true;
      readonly proposal: HumanProposal;
      readonly receipt: HumanProposalReceipt;
    }
  | {
      readonly ok: false;
      readonly reason: "not-pending";
      readonly problem: ProposalNotPendingProblem;
    }
  | {
      readonly ok: false;
      readonly reason: "digest-mismatch";
      readonly problem: DigestMismatchProblem;
    }
  | {
      readonly ok: false;
      readonly reason: "grant-invalid";
      readonly problem: GrantInvalidProblem;
    }
  | {
      readonly ok: false;
      readonly reason: "stale";
      readonly problem: StaleVersionProblem;
    }
  | ProposalsFailure;

export type RejectProposalResult =
  | { readonly ok: true; readonly proposal: HumanProposal }
  | {
      readonly ok: false;
      readonly reason: "not-pending";
      readonly problem: ProposalNotPendingProblem;
    }
  | ProposalsFailure;

const JSON_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, application/problem+json",
} as const;

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, {
    ...init,
    headers: { ...JSON_HEADERS, ...init?.headers },
    credentials: "same-origin",
  });
}

function mapFailureStatus(status: number): ProposalsFailureReason {
  if (status === 401 || status === 403) {
    return "unauthenticated";
  }
  if (status === 404) {
    return "not-found";
  }
  if (status === 422) {
    return "invalid-request";
  }
  return "unavailable";
}

export async function fetchProposals(
  status?: HumanProposalStatus,
): Promise<ListProposalsResult> {
  let response: Response;
  try {
    response = await request(
      status === undefined
        ? "/api/human-proposals"
        : `/api/human-proposals?status=${status}`,
    );
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = listHumanProposalsResponseSchema.parse(await response.json());
    return { ok: true, proposals: body.proposals };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function fetchProposalDetail(
  proposalId: string,
): Promise<ProposalDetailResult> {
  let response: Response;
  try {
    response = await request(`/api/human-proposals/${proposalId}`);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = humanProposalDetailResponseSchema.parse(await response.json());
    return { ok: true, detail: body };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

function mapConfirmProblem(
  body: unknown,
): Exclude<ConfirmProposalResult, ProposalsFailure | { ok: true }> | null {
  const type = (body as { type?: unknown } | null)?.type;
  switch (type) {
    case AUTHORITY_PROBLEM_TYPES.proposalNotPending: {
      const problem = proposalNotPendingProblemSchema.parse(body);
      return { ok: false, reason: "not-pending", problem };
    }
    case AUTHORITY_PROBLEM_TYPES.digestMismatch: {
      const problem = digestMismatchProblemSchema.parse(body);
      return { ok: false, reason: "digest-mismatch", problem };
    }
    case AUTHORITY_PROBLEM_TYPES.grantInvalid: {
      const problem = grantInvalidProblemSchema.parse(body);
      return { ok: false, reason: "grant-invalid", problem };
    }
    case AUTHORITY_PROBLEM_TYPES.staleVersion: {
      const problem = staleVersionProblemSchema.parse(body);
      return { ok: false, reason: "stale", problem };
    }
    default:
      return null;
  }
}

export async function confirmProposal(
  proposalId: string,
  input: ConfirmHumanProposalRequest,
): Promise<ConfirmProposalResult> {
  let response: Response;
  try {
    response = await request(`/api/human-proposals/${proposalId}/confirm`, {
      method: "POST",
      body: JSON.stringify(confirmHumanProposalRequestSchema.parse(input)),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = confirmHumanProposalResponseSchema.parse(
      await response.json(),
    );
    return { ok: true, proposal: body.proposal, receipt: body.receipt };
  }
  if (response.status === 409) {
    try {
      const mapped = mapConfirmProblem(await response.json());
      if (mapped) {
        return mapped;
      }
    } catch {
      return { ok: false, reason: "unavailable" };
    }
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function rejectProposal(
  proposalId: string,
  input: RejectHumanProposalRequest,
): Promise<RejectProposalResult> {
  let response: Response;
  try {
    response = await request(`/api/human-proposals/${proposalId}/reject`, {
      method: "POST",
      body: JSON.stringify(rejectHumanProposalRequestSchema.parse(input)),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = rejectHumanProposalResponseSchema.parse(await response.json());
    return { ok: true, proposal: body.proposal };
  }
  if (response.status === 409) {
    try {
      const problem = proposalNotPendingProblemSchema.parse(
        await response.json(),
      );
      if (problem.type === AUTHORITY_PROBLEM_TYPES.proposalNotPending) {
        return { ok: false, reason: "not-pending", problem };
      }
    } catch {
      return { ok: false, reason: "unavailable" };
    }
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}
