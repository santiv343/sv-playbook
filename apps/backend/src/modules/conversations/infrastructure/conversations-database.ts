import type { ColumnType, Kysely, Transaction } from "kysely";

// The conversations-owned slice of the database schema (PKG-102): the
// single authored shape of the conversations and conversation_messages
// tables, created by migration 050_conversations (schema manifest #4 and
// #5, contract §6). The platform DatabaseSchema in
// platform/postgres/connection.ts references these shapes.
export interface ConversationsTable {
  id: string;
  project_id: string;
  title: string;
  created_by_session_id: string;
  created_at: Date;
}

export interface ConversationMessagesTable {
  conversation_id: string;
  // bigint: pg returns int8 as string; the adapter converts to number at
  // the boundary. Inserts take a number; updates never happen (append-only,
  // enforced by trigger).
  position: ColumnType<string, number, never>;
  id: string;
  kind: string;
  author_session_id: string | null;
  agent_role: string | null;
  agent_attempt_id: string | null;
  tool_name: string | null;
  tool_call_id: string | null;
  client_message_id: string | null;
  content: string;
  context_digest: string | null;
  context_sources: unknown; // jsonb: array of typed context source refs
  created_at: Date;
}

export interface ConversationsDatabaseSchema {
  conversations: ConversationsTable;
  conversation_messages: ConversationMessagesTable;
}

export type ConversationsDatabase = Kysely<ConversationsDatabaseSchema>;
export type ConversationsExecutor =
  | Kysely<ConversationsDatabaseSchema>
  | Transaction<ConversationsDatabaseSchema>;
