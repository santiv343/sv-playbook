import type { InboxView } from "./human-proposals-view-model.js";

export interface ProposalsInboxViewProps {
  readonly view: InboxView;
  readonly onSelect: (proposalId: string) => void;
}

// Proposal inbox (PKG-100): the human decision queue, derived from
// authoritative runtime state only.
export function ProposalsInboxView({ view, onSelect }: ProposalsInboxViewProps) {
  if (view.kind === "loading") {
    return <p data-proposals-state="loading">Loading proposals…</p>;
  }
  if (view.kind === "unavailable") {
    return (
      <p data-proposals-state="unavailable" role="alert">
        The proposal inbox is unavailable right now.
      </p>
    );
  }
  if (view.rows.length === 0) {
    return <p data-proposals-state="ready">No pending human proposals.</p>;
  }
  return (
    <ul data-proposals-state="ready">
      {view.rows.map((row) => (
        <li key={row.id}>
          <button
            type="button"
            data-proposal-id={row.id}
            onClick={() => onSelect(row.id)}
          >
            <code>{row.operationId}</code>{" "}
            <span data-proposal-status={row.status}>{row.status}</span>{" "}
            expected v
            <span data-proposal-expected-version={row.expectedVersion}>
              {row.expectedVersion}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
