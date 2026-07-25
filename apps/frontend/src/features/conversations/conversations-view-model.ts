import type {
  ConversationMessage,
  ConversationSummary,
} from "@sv-playbook/contracts/conversations";

import type {
  AppendMessageResult,
  ListConversationsResult,
} from "./conversations-api.js";

// View-model derivation for the conversations feature (PKG-102). Pure and
// testable without a QueryClient, mirroring the projects pattern. The two
// rules that matter:
// - pagination concatenation rebuilds the exact server order (AC3): pages
//   are appended by position and a replayed page never duplicates;
// - a failed send NEVER drops the human draft (AC6): the composer keeps
//   the draft AND the same client message ID, so the visual retry is also
//   the idempotent retry (AC2) — if the first attempt actually landed, the
//   server deduplicates instead of double-posting.

export interface ConversationsQueryState {
  status: "pending" | "error" | "success";
  data?: ListConversationsResult | undefined;
}

export type ConversationsViewModel =
  | { kind: "loading" }
  | { kind: "unavailable" }
  | { kind: "unauthenticated" }
  | { kind: "empty" }
  | { kind: "ready"; conversations: ConversationSummary[] };

export function deriveConversationsView(
  state: ConversationsQueryState,
): ConversationsViewModel {
  if (state.status === "pending") {
    return { kind: "loading" };
  }
  if (state.status === "error" || !state.data) {
    return { kind: "unavailable" };
  }
  if (!state.data.ok) {
    return state.data.reason === "unauthenticated"
      ? { kind: "unauthenticated" }
      : { kind: "unavailable" };
  }
  return state.data.conversations.length === 0
    ? { kind: "empty" }
    : { kind: "ready", conversations: state.data.conversations };
}

// ---------------------------------------------------------------------------
// Thread: cursor-concatenated pages in exact server order.
// ---------------------------------------------------------------------------

export interface ThreadState {
  readonly messages: readonly ConversationMessage[];
  readonly nextCursor: number | null;
  readonly hasMore: boolean;
}

export interface MessagePageInput {
  readonly messages: readonly ConversationMessage[];
  readonly nextCursor: number | null;
  readonly hasMore: boolean;
}

export function createThreadState(): ThreadState {
  return { messages: [], nextCursor: null, hasMore: false };
}

export function appendMessagePage(
  thread: ThreadState,
  page: MessagePageInput,
): ThreadState {
  const after = thread.nextCursor ?? 0;
  // A replayed page (reconnect, double fetch) contributes nothing: only
  // positions strictly after the held cursor are new.
  const fresh = page.messages.filter((message) => message.position > after);
  return {
    messages: [...thread.messages, ...fresh],
    nextCursor: page.nextCursor ?? thread.nextCursor,
    hasMore: page.hasMore,
  };
}

// Locally appends a message the human just sent — only when the fetched
// tail is complete (no hasMore) and the message is exactly the next
// position. Otherwise the message arrives through pagination instead;
// appending across a gap would invent order.
export function appendLocalMessage(
  thread: ThreadState,
  message: ConversationMessage,
): ThreadState {
  if (thread.hasMore) {
    return thread;
  }
  const expected = (thread.nextCursor ?? 0) + 1;
  if (message.position !== expected) {
    return thread;
  }
  return {
    messages: [...thread.messages, message],
    nextCursor: message.position,
    hasMore: false,
  };
}

// ---------------------------------------------------------------------------
// Composer (AC6): the draft and its client message ID survive a failed
// send; editing the draft after a failure mints a fresh ID.
// ---------------------------------------------------------------------------

export interface ComposerState {
  readonly draft: string;
  readonly clientMessageId: string | null;
  readonly status: "idle" | "sending" | "failed";
}

export function createComposerState(): ComposerState {
  return { draft: "", clientMessageId: null, status: "idle" };
}

export function updateDraft(
  composer: ComposerState,
  draft: string,
): ComposerState {
  // New content is a NEW message: the idempotency key of the previous
  // attempt must not be reused for different content (that would be the
  // typed 409 conflict). The ID resets; beginSend mints a fresh one.
  return { draft, clientMessageId: null, status: "idle" };
}

export function beginSend(
  composer: ComposerState,
  createId: () => string,
): ComposerState {
  // Reuses the existing ID when retrying a failed send: it is the same
  // message, so the server deduplicates if the first attempt landed.
  return {
    draft: composer.draft,
    clientMessageId: composer.clientMessageId ?? createId(),
    status: "sending",
  };
}

export function applySendResult(
  composer: ComposerState,
  result: AppendMessageResult,
): ComposerState {
  if (result.ok) {
    return { draft: "", clientMessageId: null, status: "idle" };
  }
  // Every failure keeps the draft and the client message ID: nothing the
  // human wrote is ever lost to a network cut or a server rejection.
  return { ...composer, status: "failed" };
}

// The visible provenance label (AC4): agent and tool turns are labeled as
// themselves, never as the human.
export function messageAuthorLabel(message: ConversationMessage): string {
  switch (message.kind) {
    case "human":
      return "You";
    case "agent":
      return `Agent · ${message.agentRole}`;
    case "tool":
      return `Tool · ${message.toolName}`;
  }
}
