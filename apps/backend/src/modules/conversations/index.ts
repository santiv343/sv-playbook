// Public surface of the conversations module (PKG-102). The slice
// integration package wires these into the composition root: build the
// Postgres repository, create the service with the mutation runner, and
// register the conversations plugin. The service ports (appendAgentMessage /
// appendToolMessage) are the typed entry points PKG-103/109 append agent and
// tool turns through.
export {
  ClientMessageIdConflictError,
  createConversationsService,
  type AppendAgentMessageInput,
  type AppendHumanMessageInput,
  type AppendMessageResult,
  type AppendToolMessageInput,
  type ConversationRecord,
  type ConversationSummaryRecord,
  type ConversationsRepository,
  type ConversationsService,
  type ConversationsServiceDeps,
  type MessagePage,
  type MessageRecord,
  type MutationAndEvent,
  type MutationRunner,
  type NewMessageRecord,
} from "./application/conversations-service.js";
export type {
  ConversationMessagesTable,
  ConversationsDatabaseSchema,
  ConversationsTable,
} from "./infrastructure/conversations-database.js";
export { createPostgresConversationsRepository } from "./infrastructure/postgres-conversations-repository.js";
export { createPostgresMutationRunner } from "./infrastructure/postgres-mutation-runner.js";
export {
  createConversationsPlugin,
  type ConversationsPluginDeps,
} from "./interface/conversations-plugin.js";
