import type { ConversationMessage } from "@sv-playbook/contracts/conversations";
import { describe, expect, it } from "vitest";

import {
  appendLocalMessage,
  appendMessagePage,
  applySendResult,
  beginSend,
  createComposerState,
  createThreadState,
  deriveConversationsView,
  messageAuthorLabel,
  updateDraft,
} from "./conversations-view-model.js";

// View-model tests for the conversations feature (PKG-102). The two rules
// that matter: pagination concatenation rebuilds the exact server order
// (AC3), and a failed send NEVER drops the human draft — it keeps the draft
// and the same client message ID for the retry (AC6 + AC2 together).

const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const CREATED_AT = "2026-07-25T12:00:00.000Z";

function humanMessage(position: number, content = `msg ${position}`) {
  return {
    id: `44444444-4444-4444-8444-44444444444${position}`,
    conversationId: CONVERSATION_ID,
    position,
    kind: "human" as const,
    authorSessionId: SESSION_ID,
    clientMessageId: `c${position}`,
    content,
    contextDigest: null,
    contextSources: [],
    createdAt: CREATED_AT,
  };
}

describe("deriveConversationsView", () => {
  it("distinguishes loading, unavailable, unauthenticated, empty and ready", () => {
    expect(deriveConversationsView({ status: "pending" }).kind).toBe("loading");
    expect(deriveConversationsView({ status: "error" }).kind).toBe(
      "unavailable",
    );
    expect(
      deriveConversationsView({
        status: "success",
        data: { ok: false, reason: "unauthenticated" },
      }).kind,
    ).toBe("unauthenticated");
    expect(
      deriveConversationsView({
        status: "success",
        data: { ok: false, reason: "unavailable" },
      }).kind,
    ).toBe("unavailable");
    expect(
      deriveConversationsView({
        status: "success",
        data: { ok: true, conversations: [] },
      }).kind,
    ).toBe("empty");
    const ready = deriveConversationsView({
      status: "success",
      data: {
        ok: true,
        conversations: [
          {
            id: CONVERSATION_ID,
            projectId: "11111111-1111-4111-8111-111111111111",
            title: "t",
            createdBySessionId: SESSION_ID,
            createdAt: CREATED_AT,
            messageCount: 0,
            lastMessageAt: null,
          },
        ],
      },
    });
    expect(ready.kind).toBe("ready");
  });
});

describe("thread pagination", () => {
  it("PKG-102-AC3: concatenated pages rebuild the exact order", () => {
    let thread = createThreadState();
    thread = appendMessagePage(thread, {
      messages: [humanMessage(1), humanMessage(2), humanMessage(3)],
      nextCursor: 3,
      hasMore: true,
    });
    thread = appendMessagePage(thread, {
      messages: [humanMessage(4), humanMessage(5)],
      nextCursor: 5,
      hasMore: false,
    });
    expect(thread.messages.map((m) => m.position)).toEqual([1, 2, 3, 4, 5]);
    expect(thread.hasMore).toBe(false);
    expect(thread.nextCursor).toBe(5);
  });

  it("ignores a replayed page (reconnect does not duplicate)", () => {
    let thread = createThreadState();
    const page = {
      messages: [humanMessage(1), humanMessage(2)],
      nextCursor: 2,
      hasMore: false,
    };
    thread = appendMessagePage(thread, page);
    thread = appendMessagePage(thread, page);
    expect(thread.messages.map((m) => m.position)).toEqual([1, 2]);
  });

  it("appends a freshly sent message only when the tail is complete", () => {
    let thread = createThreadState();
    thread = appendMessagePage(thread, {
      messages: [humanMessage(1)],
      nextCursor: 1,
      hasMore: true,
    });
    // Gap: position 2 exists server-side but was not fetched — no local
    // append, the message arrives through pagination instead.
    const withGap = appendLocalMessage(thread, humanMessage(3));
    expect(withGap.messages.map((m) => m.position)).toEqual([1]);

    thread = appendMessagePage(thread, {
      messages: [humanMessage(2)],
      nextCursor: 2,
      hasMore: false,
    });
    const complete = appendLocalMessage(thread, humanMessage(3));
    expect(complete.messages.map((m) => m.position)).toEqual([1, 2, 3]);
    expect(complete.nextCursor).toBe(3);
  });
});

describe("composer (AC6)", () => {
  let idCounter = 0;
  const createId = () => `client-${(idCounter += 1)}`;

  it("beginSend assigns a stable client message ID", () => {
    idCounter = 0;
    let composer = updateDraft(createComposerState(), "hola");
    composer = beginSend(composer, createId);
    expect(composer.status).toBe("sending");
    expect(composer.clientMessageId).toBe("client-1");
  });

  it("PKG-102-AC6: a network failure keeps the draft AND the client message ID", () => {
    idCounter = 0;
    let composer = updateDraft(createComposerState(), "no me pierdas");
    composer = beginSend(composer, createId);
    composer = applySendResult(composer, {
      ok: false,
      reason: "unavailable",
    });
    expect(composer.status).toBe("failed");
    expect(composer.draft).toBe("no me pierdas");
    expect(composer.clientMessageId).toBe("client-1");

    // The retry reuses the same ID: if the first attempt actually landed,
    // the server deduplicates (AC2) instead of double-posting.
    composer = beginSend(composer, createId);
    expect(composer.clientMessageId).toBe("client-1");
    expect(composer.status).toBe("sending");
    composer = applySendResult(composer, {
      ok: true,
      message: humanMessage(1, "no me pierdas") as ConversationMessage,
      deduplicated: true,
    });
    expect(composer.status).toBe("idle");
    expect(composer.draft).toBe("");
    expect(composer.clientMessageId).toBeNull();
  });

  it("editing the draft after a failure resets the client message ID", () => {
    idCounter = 0;
    let composer = updateDraft(createComposerState(), "v1");
    composer = beginSend(composer, createId);
    composer = applySendResult(composer, { ok: false, reason: "unavailable" });
    composer = updateDraft(composer, "v2 changed");
    expect(composer.clientMessageId).toBeNull();
    composer = beginSend(composer, createId);
    expect(composer.clientMessageId).toBe("client-2");
  });

  it("a rejected send (conflict/invalid) also keeps the draft", () => {
    idCounter = 0;
    let composer = updateDraft(createComposerState(), "keep me");
    composer = beginSend(composer, createId);
    composer = applySendResult(composer, { ok: false, reason: "conflict" });
    expect(composer.status).toBe("failed");
    expect(composer.draft).toBe("keep me");
  });
});

describe("messageAuthorLabel", () => {
  it("never labels agent/tool output as the human (AC4, visible)", () => {
    expect(messageAuthorLabel(humanMessage(1))).toBe("You");
    expect(
      messageAuthorLabel({
        ...humanMessage(2),
        kind: "agent",
        agentRole: "human-interface",
        agentAttemptId: null,
      } as ConversationMessage),
    ).toBe("Agent · human-interface");
    expect(
      messageAuthorLabel({
        ...humanMessage(3),
        kind: "tool",
        toolName: "bash",
        toolCallId: "call-1",
      } as ConversationMessage),
    ).toBe("Tool · bash");
  });
});
