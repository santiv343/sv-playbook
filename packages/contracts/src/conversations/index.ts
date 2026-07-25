import { z } from "zod";

import { FORBIDDEN_EVENT_PAYLOAD_FIELDS } from "@sv-playbook/contracts/events";
import { problemDetailsSchema } from "@sv-playbook/contracts/health";

// Conversations feature contracts (PKG-102). Single authored source for the
// durable conversation model (contract §9, REQ-012): the closed message
// kinds and provenance, the context source references and per-agent-turn
// context digest (placeholder until PKG-103/109 compiles real packs), the
// /api/projects/:projectId/conversations* request/response bodies, the
// pagination semantics, the safe event types, and the problem details the
// feature emits.
//
// The structural rules:
// - kinds are exactly human/agent/tool; provenance is a discriminated union
//   on kind, so agent/tool output can never carry the human session (AC4);
// - visible content, normalized tool results and digests are persisted —
//   never chain-of-thought, raw transcripts or secrets (AC5), enforced by
//   strict schemas plus the FORBIDDEN_MESSAGE_FIELDS guard;
// - context pack references point at the contract §9 authorities (project,
//   intent, role, authority); the digest is a sha256 hex or null while the
//   real compiler lands in PKG-103/109.

export const MESSAGE_KINDS = ["human", "agent", "tool"] as const;
export const messageKindSchema = z.enum(MESSAGE_KINDS);
export type MessageKind = z.infer<typeof messageKindSchema>;

export const MAX_MESSAGE_CONTENT_LENGTH = 8000;
export const MAX_CONVERSATION_TITLE_LENGTH = 200;
export const MAX_CLIENT_MESSAGE_ID_LENGTH = 128;
export const MAX_CONTEXT_SOURCES = 32;

// The authorities a context pack is compiled from (contract §9). `ref` is an
// opaque reference by value (a project id, an intent version, a role name) —
// the pack compiler (PKG-103/109) owns the exact format; the digest is what
// makes a compiled pack verifiable.
export const CONTEXT_SOURCE_KINDS = [
  "project",
  "intent",
  "role",
  "authority",
] as const;
export const contextSourceRefSchema = z
  .object({
    kind: z.enum(CONTEXT_SOURCE_KINDS),
    ref: z.string().min(1).max(256),
  })
  .strict();
export type ContextSourceRef = z.infer<typeof contextSourceRefSchema>;

export const contextDigestSchema = z.string().regex(/^[0-9a-f]{64}$/);
export type ContextDigest = z.infer<typeof contextDigestSchema>;

const clientMessageIdSchema = z
  .string()
  .min(1)
  .max(MAX_CLIENT_MESSAGE_ID_LENGTH);
const contentSchema = z.string().min(1).max(MAX_MESSAGE_CONTENT_LENGTH);
const contextSourcesSchema = z
  .array(contextSourceRefSchema)
  .max(MAX_CONTEXT_SOURCES);

// ---------------------------------------------------------------------------
// Message record: a discriminated union on kind. Provenance fields exist only
// on the variant they belong to — there is no field through which an agent
// or tool turn could be attributed to the human (AC4, structural).
// ---------------------------------------------------------------------------

const messageBaseShape = {
  id: z.uuid(),
  conversationId: z.uuid(),
  // Gapless per-conversation order, assigned by the application inside the
  // append transaction. Pagination cursors are positions.
  position: z.number().int().positive(),
  clientMessageId: clientMessageIdSchema.nullable(),
  content: contentSchema,
  contextDigest: contextDigestSchema.nullable(),
  contextSources: contextSourcesSchema,
  createdAt: z.iso.datetime(),
};

export const conversationMessageSchema = z.discriminatedUnion("kind", [
  z
    .object({
      ...messageBaseShape,
      kind: z.literal("human"),
      // The human session that authored the message: a reference by value,
      // never a credential.
      authorSessionId: z.uuid(),
    })
    .strict(),
  z
    .object({
      ...messageBaseShape,
      kind: z.literal("agent"),
      // The role catalog entry the agent acted as (contract §13). Bounded
      // string in v1: the catalog authority lands with PKG-100/103 and this
      // reference is validated against it there, never duplicated here.
      agentRole: z.string().min(1).max(64),
      // The job attempt the turn belongs to, when it exists (PKG-101/103).
      agentAttemptId: z.uuid().nullable(),
    })
    .strict(),
  z
    .object({
      ...messageBaseShape,
      kind: z.literal("tool"),
      toolName: z.string().min(1).max(128),
      toolCallId: z.string().min(1).max(128),
    })
    .strict(),
]);
export type ConversationMessage = z.infer<typeof conversationMessageSchema>;

// ---------------------------------------------------------------------------
// Forbidden fields (AC5). The secret/credential/transcript base set is the
// single authored catalog from the events contracts; conversations add the
// reasoning channels that must never persist. Matching is structural: keys
// are normalized (lowercase, separators removed) and rejected when they
// equal or contain a forbidden entry, so `chainOfThought`, `raw_transcript`,
// `PRIVATE-KEY` are all caught, at any depth.
// ---------------------------------------------------------------------------

export const FORBIDDEN_MESSAGE_FIELDS = [
  ...FORBIDDEN_EVENT_PAYLOAD_FIELDS,
  "chain-of-thought",
  "reasoning",
  "thinking",
] as const;
export type ForbiddenMessageField = (typeof FORBIDDEN_MESSAGE_FIELDS)[number];

const NORMALIZED_FORBIDDEN = FORBIDDEN_MESSAGE_FIELDS.map((field) =>
  normalizeKey(field),
);

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[-_\s]/g, "");
}

export class UnsafeMessageFieldsError extends Error {
  readonly field: string;
  readonly path: string;

  constructor(field: string, path: string) {
    super(`unsafe message field "${field}" at ${path}`);
    this.name = "UnsafeMessageFieldsError";
    this.field = field;
    this.path = path;
  }
}

// Walks every key of a structured message input/record (objects and arrays,
// any depth) and rejects the first forbidden one. The application service
// runs this guard on every append — the strict HTTP schema is the first
// rail, this is the second (agent/tool ports never bypass it).
export function assertSafeMessageFields(value: unknown): void {
  assertSafeValue(value, "message");
}

function assertSafeValue(value: unknown, path: string): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeValue(item, `${path}[${index}]`));
    return;
  }
  for (const [key, item] of Object.entries(value)) {
    const normalized = normalizeKey(key);
    const forbidden = NORMALIZED_FORBIDDEN.find(
      (entry) => normalized === entry || normalized.includes(entry),
    );
    if (forbidden !== undefined) {
      const field =
        FORBIDDEN_MESSAGE_FIELDS[NORMALIZED_FORBIDDEN.indexOf(forbidden)]!;
      throw new UnsafeMessageFieldsError(field, `${path}.${key}`);
    }
    assertSafeValue(item, `${path}.${key}`);
  }
}

// ---------------------------------------------------------------------------
// Conversations
// ---------------------------------------------------------------------------

export const conversationSchema = z
  .object({
    id: z.uuid(),
    projectId: z.uuid(),
    title: z.string().min(1).max(MAX_CONVERSATION_TITLE_LENGTH),
    // The human session that opened the conversation (reference by value).
    createdBySessionId: z.uuid(),
    createdAt: z.iso.datetime(),
  })
  .strict();
export type Conversation = z.infer<typeof conversationSchema>;

export const conversationSummarySchema = conversationSchema.extend({
  messageCount: z.number().int().nonnegative(),
  lastMessageAt: z.iso.datetime().nullable(),
});
export type ConversationSummary = z.infer<typeof conversationSummarySchema>;

export const createConversationRequestSchema = z
  .object({
    title: z.string().min(1).max(MAX_CONVERSATION_TITLE_LENGTH),
  })
  .strict();
export type CreateConversationRequest = z.infer<
  typeof createConversationRequestSchema
>;

export const createConversationResponseSchema = z.object({
  conversation: conversationSchema,
});
export type CreateConversationResponse = z.infer<
  typeof createConversationResponseSchema
>;

export const listConversationsResponseSchema = z.object({
  conversations: z.array(conversationSummarySchema),
});
export type ListConversationsResponse = z.infer<
  typeof listConversationsResponseSchema
>;

export const getConversationResponseSchema = z.object({
  conversation: conversationSchema,
});
export type GetConversationResponse = z.infer<
  typeof getConversationResponseSchema
>;

// ---------------------------------------------------------------------------
// Append inputs. The HTTP surface accepts human messages only (AC4: there is
// no route field through which a caller could claim agent/tool provenance).
// The agent/tool input schemas are the typed ports PKG-103/109 append
// through; they are strict for the same reason.
// ---------------------------------------------------------------------------

export const appendMessageRequestSchema = z
  .object({
    // The idempotency key (AC2): the client generates it per draft and
    // reuses it verbatim across retries.
    clientMessageId: clientMessageIdSchema,
    content: contentSchema,
  })
  .strict();
export type AppendMessageRequest = z.infer<typeof appendMessageRequestSchema>;

export const appendAgentMessageInputSchema = z
  .object({
    agentRole: z.string().min(1).max(64),
    agentAttemptId: z.uuid().optional(),
    content: contentSchema,
    clientMessageId: clientMessageIdSchema.optional(),
    contextDigest: contextDigestSchema.optional(),
    contextSources: contextSourcesSchema.optional(),
  })
  .strict();
export type AppendAgentMessageInput = z.infer<
  typeof appendAgentMessageInputSchema
>;

export const appendToolMessageInputSchema = z
  .object({
    toolName: z.string().min(1).max(128),
    toolCallId: z.string().min(1).max(128),
    content: contentSchema,
    clientMessageId: clientMessageIdSchema.optional(),
    contextDigest: contextDigestSchema.optional(),
    contextSources: contextSourcesSchema.optional(),
  })
  .strict();
export type AppendToolMessageInput = z.infer<
  typeof appendToolMessageInputSchema
>;

export const appendMessageResponseSchema = z.object({
  message: conversationMessageSchema,
  // True when the append was an idempotent replay of an already-stored
  // client message ID (AC2): the returned message is the original.
  deduplicated: z.boolean(),
});
export type AppendMessageResponse = z.infer<typeof appendMessageResponseSchema>;

// ---------------------------------------------------------------------------
// Pagination (AC3). Forward-only and stable: the cursor is the position of
// the last message the client holds; the page returns the next `limit`
// messages with position > cursor, in ascending position order, plus the
// cursor for the following page. Positions are gapless per conversation, so
// concatenating pages until hasMore=false rebuilds the exact order — across
// restarts, because positions are durable.
// ---------------------------------------------------------------------------

export const MESSAGE_PAGE_DEFAULT_LIMIT = 50;
export const MESSAGE_PAGE_MAX_LIMIT = 100;

export const listMessagesQuerySchema = z.object({
  cursor: z.coerce.number().int().nonnegative().optional(),
  limit: z.coerce.number().int().min(1).max(MESSAGE_PAGE_MAX_LIMIT).optional(),
});
export type ListMessagesQuery = z.infer<typeof listMessagesQuerySchema>;

export const listMessagesResponseSchema = z.object({
  messages: z.array(conversationMessageSchema),
  // The position of the last message in the page; null when the page is
  // empty. Pass it as `cursor` for the next page.
  nextCursor: z.number().int().positive().nullable(),
  hasMore: z.boolean(),
});
export type ListMessagesResponse = z.infer<typeof listMessagesResponseSchema>;

// ---------------------------------------------------------------------------
// Safe application events (PKG-022 stream): references and kind only, never
// message content. Authored once here; the backend emits them inside the
// append transaction and consumers refetch the thread by cursor.
// ---------------------------------------------------------------------------

export const CONVERSATION_EVENT_TYPES = {
  conversationCreated: "ConversationCreated",
  messageAppended: "MessageAppended",
} as const;
export type ConversationEventType =
  (typeof CONVERSATION_EVENT_TYPES)[keyof typeof CONVERSATION_EVENT_TYPES];

export const conversationCreatedEventPayloadSchema = z
  .object({
    conversationId: z.uuid(),
    projectId: z.uuid(),
    title: z.string().min(1).max(MAX_CONVERSATION_TITLE_LENGTH),
  })
  .strict();
export type ConversationCreatedEventPayload = z.infer<
  typeof conversationCreatedEventPayloadSchema
>;

export const messageAppendedEventPayloadSchema = z
  .object({
    conversationId: z.uuid(),
    projectId: z.uuid(),
    messageId: z.uuid(),
    kind: messageKindSchema,
  })
  .strict();
export type MessageAppendedEventPayload = z.infer<
  typeof messageAppendedEventPayloadSchema
>;

// ---------------------------------------------------------------------------
// Problem details (contract §11). The project-not-found URN is owned by the
// projects contracts and reused here verbatim (single source); the rest are
// authored here.
// ---------------------------------------------------------------------------

export const CONVERSATIONS_PROBLEM_TYPES = {
  conversationNotFound: "urn:sv-playbook:problem:conversation-not-found",
  invalidRequest: "urn:sv-playbook:problem:conversations-invalid-request",
  unsafeMessage: "urn:sv-playbook:problem:unsafe-message",
  clientMessageConflict: "urn:sv-playbook:problem:client-message-conflict",
} as const;
export type ConversationsProblemType =
  (typeof CONVERSATIONS_PROBLEM_TYPES)[keyof typeof CONVERSATIONS_PROBLEM_TYPES];

// The typed, non-destructive exit for a reused client message ID with
// different content (PRINCIPLE-010): the original is preserved and the body
// says how to recover.
export const CLIENT_MESSAGE_CONFLICT_RECOVERY_HINT =
  "This client message ID was already used with different content. Refetch the thread to see the stored message, then send the new content with a fresh client message ID.";

export const clientMessageConflictProblemSchema = problemDetailsSchema.extend({
  recoveryHint: z.string().min(1),
});
export type ClientMessageConflictProblem = z.infer<
  typeof clientMessageConflictProblemSchema
>;
