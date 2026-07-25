import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";

import { ConversationThreadView } from "./ConversationThreadView.js";
import {
  appendMessage,
  fetchConversation,
  fetchMessages,
} from "./conversations-api.js";
import {
  appendLocalMessage,
  appendMessagePage,
  applySendResult,
  beginSend,
  createComposerState,
  createThreadState,
  updateDraft,
  type ComposerState,
  type ThreadState,
} from "./conversations-view-model.js";

// Conversation thread page (PKG-102): the durable thread plus the composer.
// The slice integration package wires the route and hands the ids. The
// thread is cursor-paginated state (concatenation rebuilds the exact server
// order, AC3); the composer is local React state and a failed send keeps
// the draft with its client message ID for the idempotent retry (AC6+AC2).
// This page NEVER executes an agent — agent/tool turns arrive from the
// backend (PKG-103/109).

export interface ConversationThreadPageProps {
  readonly projectId: string;
  readonly conversationId: string;
}

export function ConversationThreadPage({
  projectId,
  conversationId,
}: ConversationThreadPageProps) {
  const [thread, setThread] = useState<ThreadState>(createThreadState());
  const [composer, setComposer] = useState<ComposerState>(
    createComposerState(),
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);

  const conversation = useQuery({
    queryKey: ["conversations", "detail", projectId, conversationId],
    queryFn: () => fetchConversation(projectId, conversationId),
    retry: false,
  });

  // First page (and first page only) loads on mount; older pages are
  // explicit human actions via onLoadMore.
  useEffect(() => {
    let cancelled = false;
    setThread(createThreadState());
    void fetchMessages(projectId, conversationId).then((result) => {
      if (cancelled) {
        return;
      }
      if (result.ok) {
        setThread((current) => appendMessagePage(current, result));
        setErrorMessage(null);
      } else {
        setErrorMessage(
          result.reason === "unauthenticated"
            ? "A human session is required to read this conversation."
            : "Could not load the conversation.",
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [projectId, conversationId]);

  function loadMore(): void {
    if (!thread.hasMore || thread.nextCursor === null || loadingOlder) {
      return;
    }
    setLoadingOlder(true);
    void fetchMessages(projectId, conversationId, {
      cursor: thread.nextCursor,
    }).then((result) => {
      setLoadingOlder(false);
      if (result.ok) {
        setThread((current) => appendMessagePage(current, result));
      } else {
        setErrorMessage("Could not load older messages.");
      }
    });
  }

  const send = useMutation({
    mutationFn: (input: { clientMessageId: string; content: string }) =>
      appendMessage(projectId, conversationId, input),
    onSuccess: (result) => {
      setComposer((current) => applySendResult(current, result));
      if (result.ok) {
        setErrorMessage(null);
        // The append lands locally only when the fetched tail is complete;
        // otherwise it arrives through pagination (never out of order).
        setThread((current) => appendLocalMessage(current, result.message));
      } else if (result.reason !== "unavailable") {
        setErrorMessage(
          result.reason === "conflict"
            ? "This message was already sent with different content. Reload the conversation."
            : result.reason === "unauthenticated"
              ? "A human session is required to send messages."
              : "The message was rejected.",
        );
      }
    },
  });

  function onSend(): void {
    if (composer.draft.trim().length === 0 || send.isPending) {
      return;
    }
    const begun = beginSend(composer, () => crypto.randomUUID());
    setComposer(begun);
    send.mutate({
      clientMessageId: begun.clientMessageId!,
      content: begun.draft,
    });
  }

  const title =
    conversation.data && conversation.data.ok
      ? conversation.data.conversation.title
      : "Conversation";

  return (
    <ConversationThreadView
      conversationTitle={title}
      thread={thread}
      composer={composer}
      sending={send.isPending}
      loadingOlder={loadingOlder}
      errorMessage={errorMessage}
      onDraftChange={(draft) =>
        setComposer((current) => updateDraft(current, draft))
      }
      onSend={onSend}
      onLoadMore={loadMore}
    />
  );
}
