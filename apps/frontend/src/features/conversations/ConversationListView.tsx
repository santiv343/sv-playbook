import type { FormEvent } from "react";

import type { ConversationsViewModel } from "./conversations-view-model.js";

// Conversation list view (PKG-102). Presentational: ConversationsPage owns
// the data. Every conversation shows its title and message count; loading,
// unavailable, unauthenticated and empty are distinct states (never
// rendered as data). The create form is always offered.

export interface ConversationListViewProps {
  readonly view: ConversationsViewModel;
  readonly pending: boolean;
  readonly errorMessage: string | null;
  readonly onCreate: (input: { title: string }) => void;
  readonly onSelect: (conversationId: string) => void;
}

export function ConversationListView({
  view,
  pending,
  errorMessage,
  onCreate,
  onSelect,
}: ConversationListViewProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onCreate({ title: String(data.get("title") ?? "") });
  }

  return (
    <section data-conversations-state={view.kind}>
      <h1>Conversations</h1>

      {view.kind === "loading" && <p>Loading conversations…</p>}
      {view.kind === "unavailable" && (
        <p role="alert">The conversation list is unavailable right now.</p>
      )}
      {view.kind === "unauthenticated" && (
        <p role="alert">A human session is required to see conversations.</p>
      )}
      {view.kind === "empty" && (
        <p>No conversations yet. Start the first one.</p>
      )}
      {view.kind === "ready" && (
        <ul>
          {view.conversations.map((conversation) => (
            <li
              key={conversation.id}
              data-conversation-item={conversation.id}
            >
              <button
                type="button"
                onClick={() => onSelect(conversation.id)}
              >
                {conversation.title}
              </button>{" "}
              <span data-message-count={conversation.messageCount}>
                {conversation.messageCount}
              </span>{" "}
              messages
            </li>
          ))}
        </ul>
      )}

      <form data-conversation-create="true" onSubmit={handleSubmit}>
        <h2>New conversation</h2>
        <label>
          Title
          <input name="title" required disabled={pending} />
        </label>
        <button type="submit" disabled={pending}>
          Create conversation
        </button>
        {errorMessage && <p role="alert">{errorMessage}</p>}
      </form>
    </section>
  );
}
