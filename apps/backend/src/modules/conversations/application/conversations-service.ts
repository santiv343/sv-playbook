import { randomUUID } from "node:crypto";

import {
  appendAgentMessageInputSchema,
  appendMessageRequestSchema,
  appendToolMessageInputSchema,
  assertSafeMessageFields,
  CONVERSATION_EVENT_TYPES,
  createConversationRequestSchema,
  MESSAGE_PAGE_DEFAULT_LIMIT,
  UnsafeMessageFieldsError,
  type ContextSourceRef,
} from "@sv-playbook/contracts/conversations";

// Conversations application service (PKG-102). Owns the use cases of
// contract §9 / REQ-012: create/list/get project-scoped conversations and
// append human/agent/tool messages with durable, exact ordering. Depends on
// the repository and mutation-runner ports only; Postgres, the event store
// and HTTP are adapters on either side.
//
// Invariants enforced here (and re-enforced at the storage layer):
// - a conversation belongs to exactly one project and every use case is
//   scoped by project: a foreign project path is indistinguishable from
//   "does not exist" (AC1, no existence leak);
// - append is idempotent by client message ID (AC2): a verbatim replay
//   returns the stored message without a new row or event; the same ID with
//   different content is a typed, non-destructive conflict (PRINCIPLE-010);
// - positions are gapless per conversation, assigned inside the append
//   transaction (the Postgres adapter serializes appends with a row lock on
//   the parent conversation), so pagination rebuilds the exact order after
//   any restart (AC3);
// - provenance is closed per kind (AC4): the human use case stamps the
//   caller's session, and agent/tool ports have no field that could carry
//   it. The HTTP surface only exposes the human use case;
// - the safety guard runs on EVERY append (AC5): the strict HTTP schema is
//   the first rail, assertSafeMessageFields is the second — agent/tool
//   ports (PKG-103/109) never bypass it;
// - every mutation commits with its safe application event (references and
//   kind only, never content) via the runner port (PKG-022 helper in
//   production).

export interface ConversationRecord {
  readonly id: string;
  readonly projectId: string;
  readonly title: string;
  readonly createdBySessionId: string;
  readonly createdAt: Date;
}

export interface ConversationSummaryRecord extends ConversationRecord {
  readonly messageCount: number;
  readonly lastMessageAt: Date | null;
}

// The internal message record carries every provenance column nullable; the
// HTTP adapter maps it to the closed discriminated union of the contracts
// (agent/tool variants have no authorSessionId key on the wire at all).
export interface MessageRecord {
  readonly id: string;
  readonly conversationId: string;
  readonly position: number;
  readonly kind: "human" | "agent" | "tool";
  readonly authorSessionId: string | null;
  readonly agentRole: string | null;
  readonly agentAttemptId: string | null;
  readonly toolName: string | null;
  readonly toolCallId: string | null;
  readonly clientMessageId: string | null;
  readonly content: string;
  readonly contextDigest: string | null;
  readonly contextSources: readonly ContextSourceRef[];
  readonly createdAt: Date;
}

export type NewMessageRecord = Omit<MessageRecord, "position">;

// Opaque at this layer: the Postgres adapter narrows it to its Kysely
// transaction; the in-memory adapter ignores it. Application code never
// interprets it (contract §3: no Kysely import in application).
export type ConversationsExecutor = unknown;

export interface ConversationsRepository {
  projectExists(projectId: string): Promise<boolean>;

  insertConversation(
    exec: ConversationsExecutor,
    conversation: ConversationRecord,
  ): Promise<void>;

  findConversation(
    projectId: string,
    conversationId: string,
  ): Promise<ConversationRecord | null>;

  listConversations(projectId: string): Promise<ConversationSummaryRecord[]>;

  findMessageByClientId(
    conversationId: string,
    clientMessageId: string,
  ): Promise<MessageRecord | null>;

  // Assigns the next gapless position inside the caller's transaction and
  // returns the stored record. Throws ClientMessageIdConflictError when the
  // idempotency key is already taken (the unique constraint is the hard
  // rail under concurrency).
  appendMessage(
    exec: ConversationsExecutor,
    message: NewMessageRecord,
  ): Promise<MessageRecord>;

  // Ascending position order, strictly after `cursor`, at most `limit`.
  listMessagesAfter(
    conversationId: string,
    cursor: number,
    limit: number,
  ): Promise<MessageRecord[]>;
}

export interface MutationAndEvent {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

// The mutation+event transaction boundary (PKG-022's withMutationAndEvent
// in production; an in-memory recorder in unit tests). Both the mutation
// and the event commit or neither does.
export interface MutationRunner {
  run<T>(
    event: MutationAndEvent,
    mutate: (exec: ConversationsExecutor) => Promise<T>,
  ): Promise<T>;
}

// Raised by the repository adapter when the (conversation_id,
// client_message_id) unique constraint fires: a concurrent append with the
// same idempotency key won the race. The service converts it into the typed
// deduplicated/conflict result after re-reading the winner.
export class ClientMessageIdConflictError extends Error {
  constructor() {
    super("client message id conflict");
    this.name = "ClientMessageIdConflictError";
  }
}

export interface CreateConversationInput {
  readonly projectId: string;
  readonly title: string;
  readonly createdBySessionId: string;
}

export type CreateConversationResult =
  | { readonly ok: true; readonly conversation: ConversationRecord }
  | { readonly ok: false; readonly reason: "project-not-found" }
  | { readonly ok: false; readonly reason: "invalid-input" };

export interface AppendHumanMessageInput {
  readonly projectId: string;
  readonly conversationId: string;
  readonly authorSessionId: string;
  readonly clientMessageId: string;
  readonly content: string;
}

// The agent/tool append ports for PKG-103/109. There is no session field:
// agent and tool provenance can never be attributed to the human (AC4).
export interface AppendAgentMessageInput {
  readonly projectId: string;
  readonly conversationId: string;
  readonly agentRole: string;
  readonly agentAttemptId?: string | undefined;
  readonly content: string;
  readonly clientMessageId?: string | undefined;
  readonly contextDigest?: string | undefined;
  readonly contextSources?: readonly ContextSourceRef[] | undefined;
}

export interface AppendToolMessageInput {
  readonly projectId: string;
  readonly conversationId: string;
  readonly toolName: string;
  readonly toolCallId: string;
  readonly content: string;
  readonly clientMessageId?: string | undefined;
  readonly contextDigest?: string | undefined;
  readonly contextSources?: readonly ContextSourceRef[] | undefined;
}

export type AppendMessageResult =
  | {
      readonly ok: true;
      readonly message: MessageRecord;
      readonly deduplicated: boolean;
    }
  | { readonly ok: false; readonly reason: "not-found" }
  | { readonly ok: false; readonly reason: "invalid-input" }
  | { readonly ok: false; readonly reason: "unsafe-content" }
  | { readonly ok: false; readonly reason: "client-id-conflict" };

export interface MessagePage {
  readonly messages: readonly MessageRecord[];
  readonly nextCursor: number | null;
  readonly hasMore: boolean;
}

export interface ListMessagesOptions {
  readonly cursor?: number | undefined;
  readonly limit?: number | undefined;
}

export interface ConversationsService {
  createConversation(
    input: CreateConversationInput,
  ): Promise<CreateConversationResult>;
  listConversations(projectId: string): Promise<ConversationSummaryRecord[]>;
  getConversation(
    projectId: string,
    conversationId: string,
  ): Promise<ConversationRecord | null>;
  appendHumanMessage(
    input: AppendHumanMessageInput,
  ): Promise<AppendMessageResult>;
  appendAgentMessage(
    input: AppendAgentMessageInput,
  ): Promise<AppendMessageResult>;
  appendToolMessage(
    input: AppendToolMessageInput,
  ): Promise<AppendMessageResult>;
  listMessages(
    projectId: string,
    conversationId: string,
    options: ListMessagesOptions,
  ): Promise<MessagePage | null>;
}

export interface ConversationsServiceDeps {
  readonly repository: ConversationsRepository;
  readonly runner: MutationRunner;
  readonly now?: () => Date;
  readonly createId?: () => string;
}

type Provenance =
  | { readonly kind: "human"; readonly authorSessionId: string }
  | {
      readonly kind: "agent";
      readonly agentRole: string;
      readonly agentAttemptId: string | null;
    }
  | {
      readonly kind: "tool";
      readonly toolName: string;
      readonly toolCallId: string;
    };

interface AppendSpec {
  readonly projectId: string;
  readonly conversationId: string;
  readonly clientMessageId: string | null;
  readonly content: string;
  readonly contextDigest: string | null;
  readonly contextSources: readonly ContextSourceRef[];
  readonly provenance: Provenance;
}

export function createConversationsService(
  deps: ConversationsServiceDeps,
): ConversationsService {
  const now = deps.now ?? (() => new Date());
  const createId = deps.createId ?? (() => randomUUID());
  const { repository, runner } = deps;

  async function append(spec: AppendSpec): Promise<AppendMessageResult> {
    // Project scoping is part of the lookup itself: a conversation id under
    // a foreign project is "not found", never a different error (AC1).
    const conversation = await repository.findConversation(
      spec.projectId,
      spec.conversationId,
    );
    if (!conversation) {
      return { ok: false, reason: "not-found" };
    }

    if (spec.clientMessageId !== null) {
      const existing = await repository.findMessageByClientId(
        spec.conversationId,
        spec.clientMessageId,
      );
      if (existing) {
        // AC2: a verbatim replay returns the original without storing
        // anything or emitting a second event; different content with the
        // same key is the typed conflict — the original is preserved.
        return existing.content === spec.content
          ? { ok: true, message: existing, deduplicated: true }
          : { ok: false, reason: "client-id-conflict" };
      }
    }

    const message: NewMessageRecord = {
      id: createId(),
      conversationId: spec.conversationId,
      kind: spec.provenance.kind,
      authorSessionId:
        spec.provenance.kind === "human"
          ? spec.provenance.authorSessionId
          : null,
      agentRole:
        spec.provenance.kind === "agent" ? spec.provenance.agentRole : null,
      agentAttemptId:
        spec.provenance.kind === "agent"
          ? spec.provenance.agentAttemptId
          : null,
      toolName:
        spec.provenance.kind === "tool" ? spec.provenance.toolName : null,
      toolCallId:
        spec.provenance.kind === "tool" ? spec.provenance.toolCallId : null,
      clientMessageId: spec.clientMessageId,
      content: spec.content,
      contextDigest: spec.contextDigest,
      contextSources: spec.contextSources,
      createdAt: now(),
    };
    const event: MutationAndEvent = {
      eventType: CONVERSATION_EVENT_TYPES.messageAppended,
      payload: {
        conversationId: spec.conversationId,
        projectId: spec.projectId,
        messageId: message.id,
        kind: spec.provenance.kind,
      },
    };

    try {
      const stored = await runner.run(event, (exec) =>
        repository.appendMessage(exec, message),
      );
      return { ok: true, message: stored, deduplicated: false };
    } catch (error) {
      if (
        error instanceof ClientMessageIdConflictError &&
        spec.clientMessageId !== null
      ) {
        // A concurrent append with the same idempotency key committed first
        // (our transaction rolled back, event included). Re-read the winner
        // and answer exactly as if we had seen it up front.
        const winner = await repository.findMessageByClientId(
          spec.conversationId,
          spec.clientMessageId,
        );
        if (winner && winner.content === spec.content) {
          return { ok: true, message: winner, deduplicated: true };
        }
        return { ok: false, reason: "client-id-conflict" };
      }
      throw error;
    }
  }

  return {
    async createConversation(input) {
      const parsed = createConversationRequestSchema.safeParse({
        title: input.title,
      });
      if (!parsed.success) {
        return { ok: false, reason: "invalid-input" };
      }
      if (!(await repository.projectExists(input.projectId))) {
        return { ok: false, reason: "project-not-found" };
      }
      const conversation: ConversationRecord = {
        id: createId(),
        projectId: input.projectId,
        title: parsed.data.title,
        createdBySessionId: input.createdBySessionId,
        createdAt: now(),
      };
      await runner.run(
        {
          eventType: CONVERSATION_EVENT_TYPES.conversationCreated,
          payload: {
            conversationId: conversation.id,
            projectId: conversation.projectId,
            title: conversation.title,
          },
        },
        async (exec) => {
          await repository.insertConversation(exec, conversation);
        },
      );
      return { ok: true, conversation };
    },

    async listConversations(projectId) {
      return repository.listConversations(projectId);
    },

    async getConversation(projectId, conversationId) {
      return repository.findConversation(projectId, conversationId);
    },

    async appendHumanMessage(input) {
      try {
        assertSafeMessageFields(input);
      } catch (error) {
        if (error instanceof UnsafeMessageFieldsError) {
          return { ok: false, reason: "unsafe-content" };
        }
        throw error;
      }
      const parsed = appendMessageRequestSchema.safeParse({
        clientMessageId: input.clientMessageId,
        content: input.content,
      });
      if (!parsed.success) {
        return { ok: false, reason: "invalid-input" };
      }
      return append({
        projectId: input.projectId,
        conversationId: input.conversationId,
        clientMessageId: parsed.data.clientMessageId,
        content: parsed.data.content,
        contextDigest: null,
        contextSources: [],
        provenance: { kind: "human", authorSessionId: input.authorSessionId },
      });
    },

    async appendAgentMessage(input) {
      // The guard runs before the schema: a caller smuggling a forbidden
      // field (e.g. chain-of-thought) gets the safety rejection, not a
      // generic validation error (AC5 — second rail).
      try {
        assertSafeMessageFields(input);
      } catch (error) {
        if (error instanceof UnsafeMessageFieldsError) {
          return { ok: false, reason: "unsafe-content" };
        }
        throw error;
      }
      const parsed = appendAgentMessageInputSchema.safeParse({
        agentRole: input.agentRole,
        agentAttemptId: input.agentAttemptId,
        content: input.content,
        clientMessageId: input.clientMessageId,
        contextDigest: input.contextDigest,
        contextSources: input.contextSources,
      });
      if (!parsed.success) {
        return { ok: false, reason: "invalid-input" };
      }
      return append({
        projectId: input.projectId,
        conversationId: input.conversationId,
        clientMessageId: parsed.data.clientMessageId ?? null,
        content: parsed.data.content,
        contextDigest: parsed.data.contextDigest ?? null,
        contextSources: parsed.data.contextSources ?? [],
        provenance: {
          kind: "agent",
          agentRole: parsed.data.agentRole,
          agentAttemptId: parsed.data.agentAttemptId ?? null,
        },
      });
    },

    async appendToolMessage(input) {
      try {
        assertSafeMessageFields(input);
      } catch (error) {
        if (error instanceof UnsafeMessageFieldsError) {
          return { ok: false, reason: "unsafe-content" };
        }
        throw error;
      }
      const parsed = appendToolMessageInputSchema.safeParse({
        toolName: input.toolName,
        toolCallId: input.toolCallId,
        content: input.content,
        clientMessageId: input.clientMessageId,
        contextDigest: input.contextDigest,
        contextSources: input.contextSources,
      });
      if (!parsed.success) {
        return { ok: false, reason: "invalid-input" };
      }
      return append({
        projectId: input.projectId,
        conversationId: input.conversationId,
        clientMessageId: parsed.data.clientMessageId ?? null,
        content: parsed.data.content,
        contextDigest: parsed.data.contextDigest ?? null,
        contextSources: parsed.data.contextSources ?? [],
        provenance: {
          kind: "tool",
          toolName: parsed.data.toolName,
          toolCallId: parsed.data.toolCallId,
        },
      });
    },

    async listMessages(projectId, conversationId, options) {
      const conversation = await repository.findConversation(
        projectId,
        conversationId,
      );
      if (!conversation) {
        return null;
      }
      const limit = options.limit ?? MESSAGE_PAGE_DEFAULT_LIMIT;
      // Fetch one extra row to learn whether another page exists; it is
      // never returned, so concatenating pages until hasMore=false rebuilds
      // the exact stored order (AC3).
      const rows = await repository.listMessagesAfter(
        conversationId,
        options.cursor ?? 0,
        limit + 1,
      );
      const hasMore = rows.length > limit;
      const messages = rows.slice(0, limit);
      const nextCursor =
        messages.length > 0
          ? messages[messages.length - 1]!.position
          : null;
      return { messages, nextCursor, hasMore };
    },
  };
}
