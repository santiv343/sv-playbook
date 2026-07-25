import {
  appendMessageRequestSchema,
  appendMessageResponseSchema,
  createConversationRequestSchema,
  createConversationResponseSchema,
  getConversationResponseSchema,
  listConversationsResponseSchema,
  listMessagesResponseSchema,
  type AppendMessageRequest,
  type Conversation,
  type ConversationMessage,
  type ConversationSummary,
  type CreateConversationRequest,
} from "@sv-playbook/contracts/conversations";

// Same-origin conversations API client (PKG-102). The session cookie is
// HttpOnly and handled entirely by the browser; this client never reads or
// stores it. Expected failures (401/403/404/409/422/network) come back as
// typed results, never thrown, and never as invented success. The client
// message ID round-trips verbatim — it is the idempotency key (AC2), and it
// is what makes a retry after a network cut safe (AC6).

export type ConversationsFailureReason =
  | "unauthenticated"
  | "unavailable"
  | "not-found"
  | "invalid-request"
  | "conflict";

export type ConversationsFailure = {
  readonly ok: false;
  readonly reason: ConversationsFailureReason;
};

export type ListConversationsResult =
  | { readonly ok: true; readonly conversations: ConversationSummary[] }
  | ConversationsFailure;

export type GetConversationResult =
  | { readonly ok: true; readonly conversation: Conversation }
  | ConversationsFailure;

export type CreateConversationResult = GetConversationResult;

export type FetchMessagesResult =
  | {
      readonly ok: true;
      readonly messages: ConversationMessage[];
      readonly nextCursor: number | null;
      readonly hasMore: boolean;
    }
  | ConversationsFailure;

export type AppendMessageResult =
  | {
      readonly ok: true;
      readonly message: ConversationMessage;
      readonly deduplicated: boolean;
    }
  | ConversationsFailure;

const JSON_HEADERS = {
  "content-type": "application/json",
  accept: "application/json, application/problem+json",
} as const;

async function request(path: string, init?: RequestInit): Promise<Response> {
  return fetch(path, {
    ...init,
    headers: { ...JSON_HEADERS, ...init?.headers },
    credentials: "same-origin",
  });
}

function mapFailureStatus(status: number): ConversationsFailureReason {
  if (status === 401 || status === 403) {
    return "unauthenticated";
  }
  if (status === 404) {
    return "not-found";
  }
  if (status === 409) {
    return "conflict";
  }
  if (status === 422) {
    return "invalid-request";
  }
  return "unavailable";
}

export async function fetchConversations(
  projectId: string,
): Promise<ListConversationsResult> {
  let response: Response;
  try {
    response = await request(`/api/projects/${projectId}/conversations`);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = listConversationsResponseSchema.parse(await response.json());
    return { ok: true, conversations: body.conversations };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function fetchConversation(
  projectId: string,
  conversationId: string,
): Promise<GetConversationResult> {
  let response: Response;
  try {
    response = await request(
      `/api/projects/${projectId}/conversations/${conversationId}`,
    );
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = getConversationResponseSchema.parse(await response.json());
    return { ok: true, conversation: body.conversation };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function createConversation(
  projectId: string,
  input: CreateConversationRequest,
): Promise<CreateConversationResult> {
  let response: Response;
  try {
    response = await request(`/api/projects/${projectId}/conversations`, {
      method: "POST",
      body: JSON.stringify(createConversationRequestSchema.parse(input)),
    });
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = createConversationResponseSchema.parse(await response.json());
    return { ok: true, conversation: body.conversation };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export interface FetchMessagesParams {
  readonly cursor?: number | undefined;
  readonly limit?: number | undefined;
}

export async function fetchMessages(
  projectId: string,
  conversationId: string,
  params?: FetchMessagesParams,
): Promise<FetchMessagesResult> {
  const search = new URLSearchParams();
  if (params?.cursor !== undefined) {
    search.set("cursor", String(params.cursor));
  }
  if (params?.limit !== undefined) {
    search.set("limit", String(params.limit));
  }
  const query = search.toString();
  const base = `/api/projects/${projectId}/conversations/${conversationId}/messages`;
  let response: Response;
  try {
    response = await request(query.length > 0 ? `${base}?${query}` : base);
  } catch {
    return { ok: false, reason: "unavailable" };
  }
  if (response.ok) {
    const body = listMessagesResponseSchema.parse(await response.json());
    return {
      ok: true,
      messages: body.messages,
      nextCursor: body.nextCursor,
      hasMore: body.hasMore,
    };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}

export async function appendMessage(
  projectId: string,
  conversationId: string,
  input: AppendMessageRequest,
): Promise<AppendMessageResult> {
  let response: Response;
  try {
    response = await request(
      `/api/projects/${projectId}/conversations/${conversationId}/messages`,
      {
        method: "POST",
        body: JSON.stringify(appendMessageRequestSchema.parse(input)),
      },
    );
  } catch {
    // Network cut: typed unavailable, never thrown. The caller keeps the
    // draft and the client message ID; the retry is safe because the server
    // deduplicates on that ID (AC6 + AC2).
    return { ok: false, reason: "unavailable" };
  }
  // 201 = stored; 200 = idempotent replay of an earlier attempt that DID
  // land (the client just never saw the response). Both are success.
  if (response.ok) {
    const body = appendMessageResponseSchema.parse(await response.json());
    return {
      ok: true,
      message: body.message,
      deduplicated: body.deduplicated,
    };
  }
  return { ok: false, reason: mapFailureStatus(response.status) };
}
