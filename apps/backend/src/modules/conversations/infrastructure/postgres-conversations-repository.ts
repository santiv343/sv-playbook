import type { ContextSourceRef } from "@sv-playbook/contracts/conversations";
import { sql } from "kysely";

import type { Database } from "../../../platform/postgres/connection.js";
import {
  ClientMessageIdConflictError,
  type ConversationRecord,
  type ConversationsRepository,
  type MessageRecord,
  type NewMessageRecord,
} from "../application/conversations-service.js";
import type {
  ConversationMessagesTable,
  ConversationsExecutor,
  ConversationsTable,
} from "./conversations-database.js";

// Postgres adapter for the conversations repository port (PKG-102). Reads
// are typed on the integrated DatabaseSchema; writes arrive on the caller's
// transaction (the mutation+event runner). Append position assignment locks
// the parent conversation row, so concurrent appends serialize and
// positions stay gapless (AC3); the unique constraint on
// (conversation_id, client_message_id) is the hard idempotency rail and is
// translated into the typed ClientMessageIdConflictError (AC2).

function toConversation(row: ConversationsTable): ConversationRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    title: row.title,
    createdBySessionId: row.created_by_session_id,
    createdAt: row.created_at,
  };
}

function toMessage(row: ConversationMessagesTable): MessageRecord {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    position: Number(row.position),
    kind: row.kind as MessageRecord["kind"],
    authorSessionId: row.author_session_id,
    agentRole: row.agent_role,
    agentAttemptId: row.agent_attempt_id,
    toolName: row.tool_name,
    toolCallId: row.tool_call_id,
    clientMessageId: row.client_message_id,
    content: row.content,
    contextDigest: row.context_digest,
    contextSources: (row.context_sources ?? []) as ContextSourceRef[],
    createdAt: row.created_at,
  };
}

function isClientMessageIdUniqueViolation(error: unknown): boolean {
  const pgError = error as { code?: string; constraint?: string };
  return (
    pgError.code === "23505" &&
    pgError.constraint === "conversation_messages_client_id_unique"
  );
}

export function createPostgresConversationsRepository(
  db: Database,
): ConversationsRepository {
  return {
    async projectExists(projectId) {
      const row = await db
        .selectFrom("projects")
        .select("id")
        .where("id", "=", projectId)
        .executeTakeFirst();
      return row !== undefined;
    },

    async insertConversation(exec, conversation) {
      const trx = exec as ConversationsExecutor;
      await trx
        .insertInto("conversations")
        .values({
          id: conversation.id,
          project_id: conversation.projectId,
          title: conversation.title,
          created_by_session_id: conversation.createdBySessionId,
          created_at: conversation.createdAt,
        })
        .execute();
    },

    async findConversation(projectId, conversationId) {
      const row = await db
        .selectFrom("conversations")
        .selectAll()
        .where("id", "=", conversationId)
        .where("project_id", "=", projectId)
        .executeTakeFirst();
      return row ? toConversation(row) : null;
    },

    async listConversations(projectId) {
      const rows = await db
        .selectFrom("conversations")
        .leftJoin(
          "conversation_messages",
          "conversation_messages.conversation_id",
          "conversations.id",
        )
        .select([
          "conversations.id",
          "conversations.project_id",
          "conversations.title",
          "conversations.created_by_session_id",
          "conversations.created_at",
        ])
        .select((eb) => [
          eb.fn.count("conversation_messages.id").as("message_count"),
          eb.fn
            .max("conversation_messages.created_at")
            .as("last_message_at"),
        ])
        .where("conversations.project_id", "=", projectId)
        .groupBy("conversations.id")
        .orderBy("conversations.created_at", "asc")
        .orderBy("conversations.id", "asc")
        .execute();
      return rows.map((row) => ({
        id: row.id,
        projectId: row.project_id,
        title: row.title,
        createdBySessionId: row.created_by_session_id,
        createdAt: row.created_at,
        messageCount: Number(row.message_count),
        lastMessageAt: row.last_message_at,
      }));
    },

    async findMessageByClientId(conversationId, clientMessageId) {
      const row = await db
        .selectFrom("conversation_messages")
        .selectAll()
        .where("conversation_id", "=", conversationId)
        .where("client_message_id", "=", clientMessageId)
        .executeTakeFirst();
      return row ? toMessage(row) : null;
    },

    async appendMessage(exec, message) {
      const trx = exec as ConversationsExecutor;
      // Serialize appends per conversation: the row lock on the parent
      // makes the max(position)+1 below gapless under concurrency.
      await sql`
        SELECT id FROM conversations WHERE id = ${message.conversationId}
        FOR UPDATE
      `.execute(trx);
      const next = await sql<{ position: string }>`
        SELECT COALESCE(MAX(position), 0) + 1 AS position
        FROM conversation_messages
        WHERE conversation_id = ${message.conversationId}
      `.execute(trx);
      const position = Number(next.rows[0]!.position);
      try {
        await trx
          .insertInto("conversation_messages")
          .values({
            conversation_id: message.conversationId,
            position,
            id: message.id,
            kind: message.kind,
            author_session_id: message.authorSessionId,
            agent_role: message.agentRole,
            agent_attempt_id: message.agentAttemptId,
            tool_name: message.toolName,
            tool_call_id: message.toolCallId,
            client_message_id: message.clientMessageId,
            content: message.content,
            context_digest: message.contextDigest,
            context_sources: JSON.stringify(message.contextSources),
            created_at: message.createdAt,
          })
          .execute();
      } catch (error) {
        if (isClientMessageIdUniqueViolation(error)) {
          throw new ClientMessageIdConflictError();
        }
        throw error;
      }
      return { ...message, position };
    },

    async listMessagesAfter(conversationId, cursor, limit) {
      const rows = await db
        .selectFrom("conversation_messages")
        .selectAll()
        .where("conversation_id", "=", conversationId)
        .where("position", ">", sql<string>`${cursor}`)
        .orderBy("position", "asc")
        .limit(limit)
        .execute();
      return rows.map(toMessage);
    },
  };
}
