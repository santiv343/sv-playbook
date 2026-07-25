import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ConversationListView } from "./ConversationListView.js";
import { createConversation, fetchConversations } from "./conversations-api.js";
import { deriveConversationsView } from "./conversations-view-model.js";

// Conversation list page (PKG-102). The slice integration package wires the
// route and hands projectId + onSelectConversation (navigation); this page
// owns list data and creation.

export const CONVERSATIONS_QUERY_KEY = (projectId: string) =>
  ["conversations", "list", projectId] as const;

export interface ConversationsPageProps {
  readonly projectId: string;
  readonly onSelectConversation: (conversationId: string) => void;
}

export function ConversationsPage({
  projectId,
  onSelectConversation,
}: ConversationsPageProps) {
  const queryClient = useQueryClient();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const conversations = useQuery({
    queryKey: CONVERSATIONS_QUERY_KEY(projectId),
    queryFn: () => fetchConversations(projectId),
    retry: false,
  });

  const create = useMutation({
    mutationFn: (title: string) => createConversation(projectId, { title }),
    onSuccess: (result) => {
      if (result.ok) {
        setErrorMessage(null);
        void queryClient.invalidateQueries({
          queryKey: CONVERSATIONS_QUERY_KEY(projectId),
        });
      } else {
        setErrorMessage(
          result.reason === "unauthenticated"
            ? "A human session is required to create a conversation."
            : "Could not create the conversation.",
        );
      }
    },
  });

  const view = deriveConversationsView({
    status: conversations.status,
    data: conversations.data,
  });

  return (
    <ConversationListView
      view={view}
      pending={create.isPending}
      errorMessage={errorMessage}
      onCreate={(input) => create.mutate(input.title)}
      onSelect={onSelectConversation}
    />
  );
}
