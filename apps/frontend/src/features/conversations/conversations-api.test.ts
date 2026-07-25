import { afterEach, describe, expect, it, vi } from "vitest";

import {
  appendMessage,
  createConversation,
  fetchConversation,
  fetchConversations,
  fetchMessages,
} from "./conversations-api.js";

// API client tests for the conversations feature (PKG-102): typed results
// for every expected failure (401/403/404/409/422/network), never thrown,
// never invented success. The client message ID round-trips verbatim — it is
// the idempotency key (AC2).

const PROJECT_ID = "11111111-1111-4111-8111-111111111111";
const CONVERSATION_ID = "33333333-3333-4333-8333-333333333333";
const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const MESSAGE_ID = "44444444-4444-4444-8444-444444444444";
const CREATED_AT = "2026-07-25T12:00:00.000Z";

const CONVERSATION = {
  id: CONVERSATION_ID,
  projectId: PROJECT_ID,
  title: "sprint direction",
  createdBySessionId: SESSION_ID,
  createdAt: CREATED_AT,
};

const HUMAN_MESSAGE = {
  id: MESSAGE_ID,
  conversationId: CONVERSATION_ID,
  position: 1,
  kind: "human",
  authorSessionId: SESSION_ID,
  clientMessageId: "client-1",
  content: "hola",
  contextDigest: null,
  contextSources: [],
  createdAt: CREATED_AT,
};

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type":
        status >= 400 ? "application/problem+json" : "application/json",
    },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("fetchConversations / fetchConversation", () => {
  it("parses the list with message counts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(200, {
          conversations: [
            { ...CONVERSATION, messageCount: 2, lastMessageAt: CREATED_AT },
          ],
        }),
      ),
    );
    const result = await fetchConversations(PROJECT_ID);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.conversations[0]?.messageCount).toBe(2);
    }
  });

  it("maps 401 to unauthenticated and network failure to unavailable", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(401, {
          type: "urn:sv-playbook:problem:unauthenticated",
          title: "Authentication required",
          status: 401,
          reason: "no-session",
        }),
      ),
    );
    const unauthenticated = await fetchConversations(PROJECT_ID);
    expect(unauthenticated).toEqual({ ok: false, reason: "unauthenticated" });

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("down")));
    const unavailable = await fetchConversations(PROJECT_ID);
    expect(unavailable).toEqual({ ok: false, reason: "unavailable" });
  });

  it("maps 404 to not-found for a missing conversation", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(404, {
          type: "urn:sv-playbook:problem:conversation-not-found",
          title: "Conversation not found",
          status: 404,
        }),
      ),
    );
    const result = await fetchConversation(PROJECT_ID, CONVERSATION_ID);
    expect(result).toEqual({ ok: false, reason: "not-found" });
  });
});

describe("createConversation", () => {
  it("posts the title and parses the created conversation", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(jsonResponse(201, { conversation: CONVERSATION }));
    vi.stubGlobal("fetch", fetchMock);
    const result = await createConversation(PROJECT_ID, {
      title: "sprint direction",
    });
    expect(result.ok).toBe(true);
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(`/api/projects/${PROJECT_ID}/conversations`);
    expect(init.method).toBe("POST");
    expect(JSON.parse(String(init.body))).toEqual({
      title: "sprint direction",
    });
  });
});

describe("fetchMessages", () => {
  it("builds the cursor query exactly and parses the page", async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      jsonResponse(200, {
        messages: [HUMAN_MESSAGE],
        nextCursor: 1,
        hasMore: true,
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const result = await fetchMessages(PROJECT_ID, CONVERSATION_ID, {
      cursor: 41,
      limit: 3,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.nextCursor).toBe(1);
      expect(result.hasMore).toBe(true);
      expect(result.messages[0]?.kind).toBe("human");
    }
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe(
      `/api/projects/${PROJECT_ID}/conversations/${CONVERSATION_ID}/messages?cursor=41&limit=3`,
    );
  });

  it("omits the query string without pagination params", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(200, { messages: [], nextCursor: null, hasMore: false }),
      );
    vi.stubGlobal("fetch", fetchMock);
    await fetchMessages(PROJECT_ID, CONVERSATION_ID);
    const [url] = fetchMock.mock.calls[0] as [string];
    expect(url).toBe(
      `/api/projects/${PROJECT_ID}/conversations/${CONVERSATION_ID}/messages`,
    );
  });
});

describe("appendMessage", () => {
  it("sends the client message ID verbatim and parses the dedup flag", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue(
        jsonResponse(201, { message: HUMAN_MESSAGE, deduplicated: false }),
      );
    vi.stubGlobal("fetch", fetchMock);
    const result = await appendMessage(PROJECT_ID, CONVERSATION_ID, {
      clientMessageId: "client-1",
      content: "hola",
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.deduplicated).toBe(false);
      expect(result.message.id).toBe(MESSAGE_ID);
    }
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(JSON.parse(String(init.body))).toEqual({
      clientMessageId: "client-1",
      content: "hola",
    });
  });

  it("accepts a 200 deduplicated replay as success", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          jsonResponse(200, { message: HUMAN_MESSAGE, deduplicated: true }),
        ),
    );
    const result = await appendMessage(PROJECT_ID, CONVERSATION_ID, {
      clientMessageId: "client-1",
      content: "hola",
    });
    expect(result.ok && result.deduplicated).toBe(true);
  });

  it("maps 409 to conflict and 422 to invalid-request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(409, {
          type: "urn:sv-playbook:problem:client-message-conflict",
          title: "Client message ID conflict",
          status: 409,
          recoveryHint: "Refetch the thread.",
        }),
      ),
    );
    expect(
      await appendMessage(PROJECT_ID, CONVERSATION_ID, {
        clientMessageId: "client-1",
        content: "changed",
      }),
    ).toEqual({ ok: false, reason: "conflict" });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        jsonResponse(422, {
          type: "urn:sv-playbook:problem:conversations-invalid-request",
          title: "Invalid request",
          status: 422,
        }),
      ),
    );
    expect(
      await appendMessage(PROJECT_ID, CONVERSATION_ID, {
        clientMessageId: "client-1",
        content: "hola",
      }),
    ).toEqual({ ok: false, reason: "invalid-request" });
  });

  it("PKG-102-AC6: a network failure is typed unavailable, never thrown", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")));
    const result = await appendMessage(PROJECT_ID, CONVERSATION_ID, {
      clientMessageId: "client-1",
      content: "hola",
    });
    expect(result).toEqual({ ok: false, reason: "unavailable" });
  });
});
