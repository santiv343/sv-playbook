import type { HumanProposalReceipt } from "@sv-playbook/contracts/authority";

import type {
  DiffEntry,
  ProposalDetailView as ProposalDetailViewModel,
} from "./human-proposals-view-model.js";

// Decision outcome shown after a confirm/reject mutation settles.
export type ProposalOutcome =
  | { readonly kind: "confirmed"; readonly receipt: HumanProposalReceipt }
  | { readonly kind: "rejected" }
  | {
      readonly kind: "failed";
      readonly reason: string;
      readonly message: string;
    };

export interface ProposalDetailViewProps {
  readonly view: ProposalDetailViewModel;
  readonly pending: boolean;
  readonly outcome: ProposalOutcome | null;
  readonly onConfirm: () => void;
  readonly onReject: () => void;
}

function JsonValue({ value }: { value: unknown }) {
  return <code>{JSON.stringify(value)}</code>;
}

function DiffList({ diff }: { diff: readonly DiffEntry[] }) {
  if (diff.length === 0) {
    return (
      <p data-proposal-diff="empty">No changes against the live version.</p>
    );
  }
  return (
    <ul data-proposal-diff="entries">
      {diff.map((entry) => (
        <li key={entry.path} data-diff-entry data-diff-kind={entry.kind}>
          <code>{entry.path}</code>{" "}
          {entry.kind === "added" && (
            <>
              added: <JsonValue value={entry.after} />
            </>
          )}
          {entry.kind === "removed" && (
            <>
              removed: <JsonValue value={entry.before} />
            </>
          )}
          {entry.kind === "changed" && (
            <>
              <JsonValue value={entry.before} /> →{" "}
              <JsonValue value={entry.after} />
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

// Proposal detail surface (PKG-100, AC6): everything the human needs to
// decide — operation, consequences, exact payload, diff against the live
// document, versions, digest — plus the decision actions and the receipt
// that links both authorships after confirmation.
export function ProposalDetailView({
  view,
  pending,
  outcome,
  onConfirm,
  onReject,
}: ProposalDetailViewProps) {
  return (
    <section data-proposal-detail data-proposal-status={view.status}>
      <h2 data-proposal-operation={view.operationId}>{view.operationId}</h2>
      <p data-proposal-consequences>{view.consequences}</p>
      <p>
        Proposed by agent role{" "}
        <code data-proposal-proposer={view.proposerRole}>
          {view.proposerRole}
        </code>
      </p>
      <p>
        Expected version{" "}
        <strong data-expected-version={view.expectedVersion}>
          {view.expectedVersion}
        </strong>
        {" · "}
        Live version{" "}
        <strong data-current-version={view.currentVersion ?? "unknown"}>
          {view.currentVersion ?? "unknown"}
        </strong>
      </p>
      <p>
        Digest <code data-proposal-digest>{view.digest}</code>
      </p>

      {view.isStale && (
        <p data-proposal-stale="true" role="alert">
          The live version moved after this proposal was created. This
          confirmation is stale: reject it and ask the agent to re-propose
          against the current version.
        </p>
      )}

      <h3>Diff against the live version</h3>
      <DiffList diff={view.diff} />

      <h3>Exact payload</h3>
      <pre data-proposal-payload>{JSON.stringify(view.payload, null, 2)}</pre>

      {outcome?.kind === "confirmed" && (
        <section data-proposal-receipt>
          <h3>Confirmation receipt</h3>
          <p>
            Proposer: <strong data-receipt-proposer="agent">agent</strong> (
            {outcome.receipt.proposer.role})
          </p>
          <p>
            Confirmer: <strong data-receipt-confirmer="human">human</strong> (
            session {outcome.receipt.confirmer.sessionId})
          </p>
          <p>Confirmed at {outcome.receipt.confirmedAt}</p>
        </section>
      )}
      {outcome?.kind === "rejected" && (
        <p data-proposal-outcome="rejected">Proposal rejected.</p>
      )}
      {outcome?.kind === "failed" && (
        <p data-proposal-outcome={outcome.reason} role="alert">
          {outcome.message}
        </p>
      )}

      {view.canDecide && outcome?.kind !== "confirmed" && (
        <div data-proposal-actions>
          <button
            type="button"
            data-proposal-action="confirm"
            disabled={pending}
            onClick={onConfirm}
          >
            Confirm exact digest
          </button>
          <button
            type="button"
            data-proposal-action="reject"
            disabled={pending}
            onClick={onReject}
          >
            Reject
          </button>
        </div>
      )}
    </section>
  );
}
