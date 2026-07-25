import {
  ClientMessageIdConflictError,
  type ConversationRecord,
  type ConversationSummaryRecord,
  type ConversationsRepository,
  type MessageRecord,
  type MutationAndEvent,
  type MutationRunner,
  type NewMessageRecord,
} from "./conversations-service.js";

// In-memory adapters for the conversations ports (PKG-102): unit tests of
// the use cases and of the HTTP surface run against these; the real-Postgres
// evidence lives in the integration tests. The same rules apply: project
// scoping, gapless positions, client-ID uniqueness and the mutation→event
// ordering (the event is recorded only after the mutation succeeds).

export function createInMemoryConversationsRepository(
  projectIds: readonly string[],
): ConversationsRepository {
  const projects = new Set(projectIds);
  const conversations: ConversationRecord[] = [];
  const messagesByConversation = new Map<string, MessageRecord[]>();

  function messagesOf(conversationId: string): MessageRecord[] {
    return messagesByConversation.get(conversationId) ?? [];
  }

  return {
    async projectExists(projectId) {
      return projects.has(projectId);
    },

    async insertConversation(_exec, conversation) {
      conversations.push(conversation);
      messagesByConversation.set(conversation.id, []);
    },

    async findConversation(projectId, conversationId) {
      return (
        conversations.find(
          (conversation) =>
            conversation.id === conversationId &&
            conversation.projectId === projectId,
        ) ?? null
      );
    },

    async listConversations(projectId) {
      return conversations
        .filter((conversation) => conversation.projectId === projectId)
        .map((conversation): ConversationSummaryRecord => {
          const messages = messagesOf(conversation.id);
          const last = messages[messages.length - 1];
          return {
            ...conversation,
            messageCount: messages.length,
            lastMessageAt: last ? last.createdAt : null,
          };
        });
    },

    async findMessageByClientId(conversationId, clientMessageId) {
      return (
        messagesOf(conversationId).find(
          (message) => message.clientMessageId === clientMessageId,
        ) ?? null
      );
    },

    async appendMessage(_exec, message: NewMessageRecord) {
      const messages = messagesByConversation.get(message.conversationId);
      if (!messages) {
        throw new Error(
          `conversation ${message.conversationId} does not exist`,
        );
      }
      if (
        message.clientMessageId !== null &&
        messages.some(
          (stored) => stored.clientMessageId === message.clientMessageId,
        )
      ) {
        throw new ClientMessageIdConflictError();
      }
      const stored: MessageRecord = {
        ...message,
        position: messages.length + 1,
      };
      messages.push(stored);
      return stored;
    },

    async listMessagesAfter(conversationId, cursor, limit) {
      return messagesOf(conversationId)
        .filter((message) => message.position > cursor)
        .sort((a, b) => a.position - b.position)
        .slice(0, limit);
    },
  };
}

export function createInMemoryMutationRunner(): {
  runner: MutationRunner;
  events: MutationAndEvent[];
} {
  const events: MutationAndEvent[] = [];
  return {
    events,
    runner: {
      async run<T>(
        event: MutationAndEvent,
        mutate: (exec: unknown) => Promise<T>,
      ): Promise<T> {
        const result = await mutate(undefined);
        // The event is recorded only after the mutation succeeds, mirroring
        // the production transaction (both commit or neither does).
        events.push(event);
        return result;
      },
    },
  };
}
