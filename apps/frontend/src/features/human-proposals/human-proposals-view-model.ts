import type {
  HumanProposal,
  HumanProposalDetailResponse,
  HumanProposalStatus,
} from "@sv-playbook/contracts/authority";

import type {
  ListProposalsResult,
} from "./human-proposals-api.js";

// View model for the human-proposals feature (PKG-100, AC6). Pure
// derivations: the inbox rows, the generic JSON document diff (no
// per-operation policy in the UI — the backend detail payload already
// carries current/proposed documents), and the staleness signal (the live
// version moved past the proposal's expected version).

export interface DiffEntry {
  readonly path: string;
  readonly kind: "added" | "removed" | "changed";
  readonly before?: unknown;
  readonly after?: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value)
  );
}

function sameLeaf(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

// Generic recursive JSON diff: objects recurse key by key (changed keys
// first, then removed, then added — stable order); anything else compares
// as a leaf.
export function diffJsonDocuments(
  before: unknown,
  after: unknown,
  path = "",
): DiffEntry[] {
  if (isPlainObject(before) && isPlainObject(after)) {
    const entries: DiffEntry[] = [];
    for (const key of Object.keys(before)) {
      const childPath = path === "" ? key : `${path}.${key}`;
      if (key in after) {
        entries.push(...diffJsonDocuments(before[key], after[key], childPath));
      } else {
        entries.push({ path: childPath, kind: "removed", before: before[key] });
      }
    }
    for (const key of Object.keys(after)) {
      if (!(key in before)) {
        const childPath = path === "" ? key : `${path}.${key}`;
        entries.push({ path: childPath, kind: "added", after: after[key] });
      }
    }
    return entries;
  }
  if (sameLeaf(before, after)) {
    return [];
  }
  return [{ path, kind: "changed", before, after }];
}

export interface InboxRow {
  readonly id: string;
  readonly operationId: string;
  readonly status: HumanProposalStatus;
  readonly expectedVersion: number;
  readonly digest: string;
  readonly createdAt: string;
}

export type InboxView =
  | { readonly kind: "loading" }
  | { readonly kind: "unavailable" }
  | { readonly kind: "ready"; readonly rows: InboxRow[] };

export function deriveInboxView(input: {
  status: "pending" | "error" | "success";
  data: ListProposalsResult | undefined;
}): InboxView {
  if (input.status === "pending") {
    return { kind: "loading" };
  }
  if (input.data === undefined || !input.data.ok) {
    return { kind: "unavailable" };
  }
  return {
    kind: "ready",
    rows: input.data.proposals.map((proposal: HumanProposal) => ({
      id: proposal.id,
      operationId: proposal.operationId,
      status: proposal.status,
      expectedVersion: proposal.expectedVersion,
      digest: proposal.digest,
      createdAt: proposal.createdAt,
    })),
  };
}

export interface ProposalDetailView {
  readonly id: string;
  readonly operationId: string;
  readonly status: HumanProposalStatus;
  readonly proposerRole: string;
  readonly digest: string;
  readonly payload: Record<string, unknown>;
  readonly expectedVersion: number;
  readonly currentVersion: number | null;
  readonly isStale: boolean;
  readonly canDecide: boolean;
  readonly consequences: string;
  readonly diff: DiffEntry[];
}

export function deriveProposalDetailView(
  detail: HumanProposalDetailResponse,
): ProposalDetailView {
  const isStale =
    detail.currentVersion !== null &&
    detail.currentVersion !== detail.proposal.expectedVersion;
  return {
    id: detail.proposal.id,
    operationId: detail.proposal.operationId,
    status: detail.proposal.status,
    proposerRole: detail.proposal.proposerRole,
    digest: detail.proposal.digest,
    payload: detail.proposal.payload,
    expectedVersion: detail.proposal.expectedVersion,
    currentVersion: detail.currentVersion,
    isStale,
    canDecide: detail.proposal.status === "pending" && !isStale,
    consequences: detail.operation.summary,
    diff: diffJsonDocuments(detail.currentDocument, detail.proposedDocument),
  };
}
