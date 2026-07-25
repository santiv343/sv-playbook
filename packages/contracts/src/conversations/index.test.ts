import { describe, expect, it } from "vitest";

import {
  appendAgentMessageInputSchema,
  appendMessageRequestSchema,
  appendToolMessageInputSchema,
  assertSafeMessageFields,
  CONVERSATION_EVENT_TYPES,
  conversationCreatedEventPayloadSchema,
  conversationMessageSchema,
  conversationSchema,
  conversationSummarySchema,
  CONTEXT_SOURCE_KINDS,
  createConversationRequestSchema,
  FORBIDDEN_MESSAGE_FIELDS,
  listMessagesQuerySchema,
  listMessagesResponseSchema,
  MESSAGE_KINDS,
  MESSAGE_PAGE_DEFAULT_LIMIT,
  MESSAGE_PAGE_MAX_LIMIT,
  messageAppendedEventPayloadSchema,
  UnsafeMessageFieldsError,
} from "./index.js";

// Conversations feature contracts (PKG-102). The AC5/AC4 evidence at schema
// level: kinds and provenance are closed unions, chain-of-thought/raw secret
// fields are rejected, and pagination cursors are exact integers.

const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const MESSAGE_ID = "44444444-4444-4444-8444-444444444444";
const CREATED_AT = "2026-07-25T12:00:00.000Z";

const messageBase = {
  id: MESSAGE_ID,
  conversationId: CONVERSATION_ID,
  position: 1,
  clientMessageId: "client-1",
  content: "visible text",
  contextDigest: null,
  contextSources: [],
  createdAt: CREATED_AT,
};

describe("message kinds and provenance (closed)", () => {
  it("the kind union is exactly human/agent/tool", () => {
    expect([...MESSAGE_KINDS].sort()).toEqual(["agent", "human", "tool"]);
  });

  it("accepts a human message with its session provenance", () => {
    const parsed = conversationMessageSchema.parse({
      ...messageBase,
      kind: "human",
      authorSessionId: SESSION_ID,
    });
    expect(parsed.kind).toBe("human");
  });

  it("accepts agent and tool messages with their own provenance", () => {
    const agent = conversationMessageSchema.parse({
      ...messageBase,
      kind: "agent",
      agentRole: "human-interface",
      agentAttemptId: null,
    });
    expect(agent.kind).toBe("agent");
    const tool = conversationMessageSchema.parse({
      ...messageBase,
      kind: "tool",
      toolName: "bash",
      toolCallId: "call-1",
    });
    expect(tool.kind).toBe("tool");
  });

  it("PKG-102-AC4: an agent/tool message can never carry human provenance", () => {
    // The union variants do not even declare authorSessionId: strict objects
    // reject it, so agent/tool output can never be attributed to the human.
    const agentWithSession = conversationMessageSchema.safeParse({
      ...messageBase,
      kind: "agent",
      agentRole: "implementer",
      agentAttemptId: null,
      authorSessionId: SESSION_ID,
    });
    expect(agentWithSession.success).toBe(false);
    const toolWithSession = conversationMessageSchema.safeParse({
      ...messageBase,
      kind: "tool",
      toolName: "bash",
      toolCallId: "call-1",
      authorSessionId: SESSION_ID,
    });
    expect(toolWithSession.success).toBe(false);
  });

  it("PKG-102-AC4: a human message cannot carry agent or tool provenance", () => {
    expect(
      conversationMessageSchema.safeParse({
        ...messageBase,
        kind: "human",
        authorSessionId: SESSION_ID,
        agentRole: "planner",
      }).success,
    ).toBe(false);
    expect(
      conversationMessageSchema.safeParse({
        ...messageBase,
        kind: "human",
        authorSessionId: SESSION_ID,
        toolName: "bash",
      }).success,
    ).toBe(false);
    // A "human" message without a human session is not a human message.
    expect(
      conversationMessageSchema.safeParse({ ...messageBase, kind: "human" })
        .success,
    ).toBe(false);
  });

  it("rejects unknown kinds", () => {
    expect(
      conversationMessageSchema.safeParse({
        ...messageBase,
        kind: "system",
        authorSessionId: SESSION_ID,
      }).success,
    ).toBe(false);
  });
});

describe("PKG-102-AC5: chain-of-thought and raw secret fields are rejected", () => {
  it("the append request is strict: chainOfThought/transcript/secret keys fail", () => {
    for (const extra of [
      { chainOfThought: "hidden reasoning" },
      { reasoning: "hidden reasoning" },
      { transcript: "raw provider transcript" },
      { rawTranscript: "raw provider transcript" },
      { secret: "sk-123" },
      { token: "bearer abc" },
    ]) {
      const parsed = appendMessageRequestSchema.safeParse({
        clientMessageId: "client-1",
        content: "visible",
        ...extra,
      });
      expect(parsed.success).toBe(false);
    }
  });

  it("the forbidden field catalog covers secrets, transcripts and reasoning", () => {
    const normalized = FORBIDDEN_MESSAGE_FIELDS.map((field) =>
      field.toLowerCase().replace(/[-_\s]/g, ""),
    );
    for (const expected of [
      "secret",
      "token",
      "credential",
      "transcript",
      "rawoutput",
      "chainofthought",
      "reasoning",
    ]) {
      expect(normalized).toContain(expected);
    }
  });

  it("assertSafeMessageFields rejects forbidden keys at any depth", () => {
    for (const input of [
      { chainOfThought: "x" },
      { content: "ok", nested: { rawTranscript: "x" } },
      { list: [{ apiKey: "x" }] },
      { "PRIVATE-KEY": "x" },
      { context: { reasoning_trace: "x" } },
    ]) {
      expect(() => assertSafeMessageFields(input)).toThrow(
        UnsafeMessageFieldsError,
      );
    }
  });

  it("assertSafeMessageFields accepts the declared message fields", () => {
    expect(() =>
      assertSafeMessageFields({
        kind: "human",
        authorSessionId: SESSION_ID,
        clientMessageId: "client-1",
        content: "visible text",
        contextDigest: null,
        contextSources: [{ kind: "project", ref: PROJECT_ID }],
      }),
    ).not.toThrow();
  });

  it("agent/tool append inputs are strict too (no smuggled fields)", () => {
    expect(
      appendAgentMessageInputSchema.safeParse({
        agentRole: "planner",
        content: "summary",
        chainOfThought: "x",
      }).success,
    ).toBe(false);
    expect(
      appendToolMessageInputSchema.safeParse({
        toolName: "bash",
        toolCallId: "call-1",
        content: "normalized result",
        rawOutput: "full raw stream",
      }).success,
    ).toBe(false);
    expect(
      appendToolMessageInputSchema.safeParse({
        toolName: "bash",
        toolCallId: "call-1",
        content: "normalized result",
      }).success,
    ).toBe(true);
  });
});

describe("conversations and pagination", () => {
  it("parses a conversation and its summary", () => {
    const conversation = conversationSchema.parse({
      id: CONVERSATION_ID,
      projectId: PROJECT_ID,
      title: "Sprint direction",
      createdBySessionId: SESSION_ID,
      createdAt: CREATED_AT,
    });
    expect(conversation.title).toBe("Sprint direction");
    const summary = conversationSummarySchema.parse({
      id: CONVERSATION_ID,
      projectId: PROJECT_ID,
      title: "Sprint direction",
      createdBySessionId: SESSION_ID,
      createdAt: CREATED_AT,
      messageCount: 3,
      lastMessageAt: CREATED_AT,
    });
    expect(summary.messageCount).toBe(3);
    expect(
      conversationSummarySchema.parse({
        id: CONVERSATION_ID,
        projectId: PROJECT_ID,
        title: "empty",
        createdBySessionId: SESSION_ID,
        createdAt: CREATED_AT,
        messageCount: 0,
        lastMessageAt: null,
      }).lastMessageAt,
    ).toBeNull();
  });

  it("create request requires a non-empty title and nothing else", () => {
    expect(
      createConversationRequestSchema.safeParse({ title: "direction" }).success,
    ).toBe(true);
    expect(
      createConversationRequestSchema.safeParse({ title: "" }).success,
    ).toBe(false);
    expect(
      createConversationRequestSchema.safeParse({
        title: "x",
        projectId: PROJECT_ID,
      }).success,
    ).toBe(false);
  });

  it("PKG-102-AC3: cursors are exact integers, limit is bounded", () => {
    expect(MESSAGE_PAGE_DEFAULT_LIMIT).toBeGreaterThan(0);
    expect(MESSAGE_PAGE_MAX_LIMIT).toBeGreaterThanOrEqual(
      MESSAGE_PAGE_DEFAULT_LIMIT,
    );
    // Query params arrive as strings; the schema coerces them exactly.
    const parsed = listMessagesQuerySchema.parse({ cursor: "41", limit: "3" });
    expect(parsed.cursor).toBe(41);
    expect(parsed.limit).toBe(3);
    expect(listMessagesQuerySchema.safeParse({ cursor: "1.5" }).success).toBe(
      false,
    );
    expect(listMessagesQuerySchema.safeParse({ cursor: "-1" }).success).toBe(
      false,
    );
    expect(
      listMessagesQuerySchema.safeParse({
        limit: String(MESSAGE_PAGE_MAX_LIMIT + 1),
      }).success,
    ).toBe(false);
  });

  it("message pages carry messages, nextCursor and hasMore", () => {
    const page = listMessagesResponseSchema.parse({
      messages: [
        { ...messageBase, kind: "human", authorSessionId: SESSION_ID },
      ],
      nextCursor: 1,
      hasMore: true,
    });
    expect(page.hasMore).toBe(true);
    expect(
      listMessagesResponseSchema.parse({
        messages: [],
        nextCursor: null,
        hasMore: false,
      }).nextCursor,
    ).toBeNull();
  });

  it("context source kinds are the contract §9 authorities", () => {
    expect([...CONTEXT_SOURCE_KINDS].sort()).toEqual([
      "authority",
      "intent",
      "project",
      "role",
    ]);
  });
});

describe("safe application events", () => {
  it("declares the two event types", () => {
    expect(CONVERSATION_EVENT_TYPES.conversationCreated).toBe(
      "ConversationCreated",
    );
    expect(CONVERSATION_EVENT_TYPES.messageAppended).toBe("MessageAppended");
  });

  it("event payloads are references only (ids, kind — no content)", () => {
    const created = conversationCreatedEventPayloadSchema.parse({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      title: "direction",
    });
    expect(Object.keys(created).sort()).toEqual([
      "conversationId",
      "projectId",
      "title",
    ]);
    const appended = messageAppendedEventPayloadSchema.parse({
      conversationId: CONVERSATION_ID,
      projectId: PROJECT_ID,
      messageId: MESSAGE_ID,
      kind: "human",
    });
    expect(Object.keys(appended).sort()).toEqual([
      "conversationId",
      "kind",
      "messageId",
      "projectId",
    ]);
    // Strict: message content must never ride the event stream.
    expect(
      messageAppendedEventPayloadSchema.safeParse({
        conversationId: CONVERSATION_ID,
        projectId: PROJECT_ID,
        messageId: MESSAGE_ID,
        kind: "human",
        content: "leak",
      }).success,
    ).toBe(false);
  });
});
