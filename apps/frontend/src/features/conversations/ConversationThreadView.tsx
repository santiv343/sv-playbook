import type { FormEvent } from "react";

import type {
  ComposerState,
  ThreadState,
} from "./conversations-view-model.js";
import { messageAuthorLabel } from "./conversations-view-model.js";

// Conversation thread view (PKG-102). Presentational: ConversationThreadPage
// owns the data. Messages render in position order with their provenance
// visible — agent and tool turns are labeled as themselves, never as the
// human (AC4). A failed send keeps the draft in the composer and offers a
// retry action (AC6); the retry reuses the same client message ID, so it is
// idempotent server-side (AC2).

export interface ConversationThreadViewProps {
  readonly conversationTitle: string;
  readonly thread: ThreadState;
  readonly composer: ComposerState;
  readonly sending: boolean;
  readonly loadingOlder: boolean;
  readonly errorMessage: string | null;
  readonly onDraftChange: (draft: string) => void;
  readonly onSend: () => void;
  readonly onLoadMore: () => void;
}

export function ConversationThreadView({
  conversationTitle,
  thread,
  composer,
  sending,
  loadingOlder,
  errorMessage,
  onDraftChange,
  onSend,
  onLoadMore,
}: ConversationThreadViewProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    onSend();
  }

  return (
    <section data-thread-view="true">
      <h1>{conversationTitle}</h1>

      {thread.hasMore && (
        <button
          type="button"
          data-load-more="true"
          disabled={loadingOlder}
          onClick={onLoadMore}
        >
          Load older messages
        </button>
      )}

      <ol data-message-list="true">
        {thread.messages.map((message) => (
          <li
            key={message.id}
            data-message-item={message.position}
            data-message-kind={message.kind}
          >
            <strong>{messageAuthorLabel(message)}</strong>
            <p>{message.content}</p>
            {message.kind === "agent" && message.contextDigest !== null && (
              <code data-context-digest={message.contextDigest}>
                context {message.contextDigest}
              </code>
            )}
          </li>
        ))}
      </ol>

      <form data-composer="true" onSubmit={handleSubmit}>
        {composer.status === "failed" && (
          <p role="alert" data-send-failed="true" data-draft-preserved="true">
            The message could not be sent. Your draft is preserved — retry
            when the connection is back.
          </p>
        )}
        <label>
          Message
          <textarea
            name="content"
            required
            value={composer.draft}
            disabled={sending}
            onChange={(event) => onDraftChange(event.currentTarget.value)}
          />
        </label>
        <button
          type="submit"
          data-send-action={composer.status === "failed" ? "retry" : "send"}
          disabled={sending || composer.draft.trim().length === 0}
        >
          {composer.status === "failed" ? "Retry" : "Send"}
        </button>
        {errorMessage && <p role="alert">{errorMessage}</p>}
      </form>
    </section>
  );
}
