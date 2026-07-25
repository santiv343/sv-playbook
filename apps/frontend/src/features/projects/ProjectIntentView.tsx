import type { FormEvent } from "react";

import {
  diffIntentPayloads,
  expectedVersionFor,
  payloadFromDraft,
  type IntentDraft,
  type IntentEditorState,
} from "./projects-view-model.js";

// Intent view + amendment editor (PKG-021). Presentational: the page owns
// the editor state. Always shows the active version and digest. The
// conflict panel (AC5) shows the winning version, its digest, the recovery
// hint and the field-level diff between the human draft and the winner —
// while the draft stays in the form, untouched, marked data-draft-preserved.
// Recovery is explicit: retry the same draft against the winning version,
// or rebase (adopt the winner as the new draft).

export interface ProjectIntentViewProps {
  readonly projectName: string;
  readonly state: IntentEditorState;
  readonly pending: boolean;
  readonly errorMessage: string | null;
  readonly onDraftChange: (draft: IntentDraft) => void;
  readonly onReasonChange: (reason: string) => void;
  readonly onAmend: () => void;
  readonly onRebase: () => void;
}

export function ProjectIntentView({
  projectName,
  state,
  pending,
  errorMessage,
  onDraftChange,
  onReasonChange,
  onAmend,
  onRebase,
}: ProjectIntentViewProps) {
  const { base, draft, reason, conflict } = state;

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onAmend();
  }

  const conflictDiff = conflict
    ? diffIntentPayloads(payloadFromDraft(draft), conflict.currentPayload)
    : [];

  return (
    <section data-intent-view="true">
      <h1>{projectName}</h1>
      <p>
        Active intent version{" "}
        <span data-intent-version={base.version}>{base.version}</span> · digest{" "}
        <code data-intent-digest="true">{base.digest}</code>
      </p>
      <blockquote data-intent-payload="true">
        <p>{base.payload.goal}</p>
        {base.payload.context && <p>{base.payload.context}</p>}
        {(base.payload.constraints ?? []).map((constraint) => (
          <p key={constraint}>Constraint: {constraint}</p>
        ))}
      </blockquote>

      {conflict && (
        <section data-intent-conflict="true" role="alert">
          <h2>Intent changed while you were editing</h2>
          <p>
            Version{" "}
            <span data-conflict-version={conflict.currentVersion}>
              {conflict.currentVersion}
            </span>{" "}
            is now active (digest <code>{conflict.currentDigest}</code>). Your
            draft below was not applied and is preserved.
          </p>
          <p data-conflict-hint="true">{conflict.recoveryHint}</p>
          {conflictDiff.length > 0 && (
            <ul>
              {conflictDiff.map((entry) => (
                <li key={entry.field} data-conflict-diff={entry.field}>
                  {entry.field}: yours “{entry.from}” → current “{entry.to}”
                </li>
              ))}
            </ul>
          )}
          <button
            type="button"
            data-conflict-action="retry"
            disabled={pending}
            onClick={onAmend}
          >
            Retry my draft against version {conflict.currentVersion}
          </button>
          <button
            type="button"
            data-conflict-action="rebase"
            disabled={pending}
            onClick={onRebase}
          >
            Discard my draft and edit from version {conflict.currentVersion}
          </button>
        </section>
      )}

      <form
        data-intent-amend="true"
        data-draft-preserved={conflict ? "true" : "false"}
        onSubmit={handleSubmit}
      >
        <h2>Amend intent</h2>
        <p>Editing against version {expectedVersionFor(state)}.</p>
        <label>
          Goal
          <textarea
            name="goal"
            required
            disabled={pending}
            value={draft.goal}
            onChange={(event) =>
              onDraftChange({ ...draft, goal: event.target.value })
            }
          />
        </label>
        <label>
          Context (optional)
          <textarea
            name="context"
            disabled={pending}
            value={draft.context}
            onChange={(event) =>
              onDraftChange({ ...draft, context: event.target.value })
            }
          />
        </label>
        <label>
          Constraints (optional, one per line)
          <textarea
            name="constraints"
            disabled={pending}
            value={draft.constraints}
            onChange={(event) =>
              onDraftChange({ ...draft, constraints: event.target.value })
            }
          />
        </label>
        <label>
          Reason for this amendment
          <input
            name="reason"
            required
            disabled={pending}
            value={reason}
            onChange={(event) => onReasonChange(event.target.value)}
          />
        </label>
        <button type="submit" disabled={pending}>
          Amend intent
        </button>
        {errorMessage && <p role="alert">{errorMessage}</p>}
      </form>
    </section>
  );
}
