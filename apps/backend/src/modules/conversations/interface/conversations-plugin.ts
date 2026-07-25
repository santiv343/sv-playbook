import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import {
  appendMessageRequestSchema,
  CLIENT_MESSAGE_CONFLICT_RECOVERY_HINT,
  CONVERSATIONS_PROBLEM_TYPES,
  conversationMessageSchema,
  conversationSchema,
  createConversationRequestSchema,
  listMessagesQuerySchema,
  type AppendMessageResponse,
  type ClientMessageConflictProblem,
  type Conversation,
  type ConversationMessage,
  type ConversationSummary,
  type CreateConversationResponse,
  type GetConversationResponse,
  type ListConversationsResponse,
  type ListMessagesResponse,
} from "@sv-playbook/contracts/conversations";
import { PROJECTS_PROBLEM_TYPES } from "@sv-playbook/contracts/projects";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";

import { sendProblem } from "../../../platform/http/problem.js";
import {
  readSessionTokenFromCookieHeader,
  type HumanSessionAuthorizer,
} from "../../identity/index.js";
import type {
  ConversationRecord,
  ConversationSummaryRecord,
  ConversationsService,
  MessageRecord,
} from "../application/conversations-service.js";

// HTTP adapter for the conversations module (PKG-102). Self-contained
// plugin: the slice integration package registers it on the app; this
// package never touches global routes. Authority: every route requires a
// live human session (401 otherwise); mutations additionally enforce the
// Origin allowlist (403), mirroring the projects plugin (contract §5/§11).
//
// The surface accepts HUMAN messages only: the request schema has no
// provenance fields, so there is nothing a caller could forge (AC4).
// Agent/tool turns enter through the service ports (PKG-103/109), never
// through HTTP.

export interface ConversationsPluginDeps {
  readonly service: ConversationsService;
  // The PKG-020 session authorizer, injected. The plugin never interprets
  // sessions itself.
  readonly authorizer: HumanSessionAuthorizer;
  readonly allowedOrigins: readonly string[];
}

function toConversationView(conversation: ConversationRecord): Conversation {
  return conversationSchema.parse({
    id: conversation.id,
    projectId: conversation.projectId,
    title: conversation.title,
    createdBySessionId: conversation.createdBySessionId,
    createdAt: conversation.createdAt.toISOString(),
  });
}

function toSummaryView(
  summary: ConversationSummaryRecord,
): ConversationSummary {
  return {
    ...toConversationView(summary),
    messageCount: summary.messageCount,
    lastMessageAt: summary.lastMessageAt
      ? summary.lastMessageAt.toISOString()
      : null,
  };
}

// Maps the internal record to the closed discriminated union of the
// contracts: the agent/tool variants have no authorSessionId key on the
// wire at all (AC4, visible). The parse re-validates at the boundary.
function toMessageView(message: MessageRecord): ConversationMessage {
  const base = {
    id: message.id,
    conversationId: message.conversationId,
    position: message.position,
    clientMessageId: message.clientMessageId,
    content: message.content,
    contextDigest: message.contextDigest,
    contextSources: [...message.contextSources],
    createdAt: message.createdAt.toISOString(),
  };
  switch (message.kind) {
    case "human":
      return conversationMessageSchema.parse({
        ...base,
        kind: "human",
        authorSessionId: message.authorSessionId,
      });
    case "agent":
      return conversationMessageSchema.parse({
        ...base,
        kind: "agent",
        agentRole: message.agentRole,
        agentAttemptId: message.agentAttemptId,
      });
    case "tool":
      return conversationMessageSchema.parse({
        ...base,
        kind: "tool",
        toolName: message.toolName,
        toolCallId: message.toolCallId,
      });
  }
}

function sendAuthProblem(
  reply: FastifyReply,
  reason: "no-session" | "session-expired",
): FastifyReply {
  const problem: AuthProblem = {
    type: AUTH_PROBLEM_TYPES.unauthenticated,
    title: "Authentication required",
    status: 401,
    reason,
    observedAt: new Date().toISOString(),
  };
  return sendProblem(reply, problem);
}

export function createConversationsPlugin(
  deps: ConversationsPluginDeps,
): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
    function isOriginAllowed(request: FastifyRequest): boolean {
      const origin = request.headers.origin;
      if (origin === undefined) {
        // Non-browser client; SameSite=Strict already blocks cross-site
        // browser sends (same rule as the projects plugin).
        return true;
      }
      return deps.allowedOrigins.includes(origin);
    }

    function sendOriginProblem(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: AUTH_PROBLEM_TYPES.invalidOrigin,
        title: "Origin not allowed",
        status: 403,
        observedAt: new Date().toISOString(),
      });
    }

    async function requireSession(
      request: FastifyRequest,
      reply: FastifyReply,
    ): Promise<{ sessionId: string } | null> {
      const authorized = await deps.authorizer.authorizeSessionToken(
        readSessionTokenFromCookieHeader(request.headers.cookie),
      );
      if (!authorized.ok) {
        await sendAuthProblem(reply, authorized.reason);
        return null;
      }
      return { sessionId: authorized.session.id };
    }

    function sendInvalidRequest(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: CONVERSATIONS_PROBLEM_TYPES.invalidRequest,
        title: "Invalid request",
        status: 422,
        observedAt: new Date().toISOString(),
      });
    }

    function sendUnsafeMessage(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: CONVERSATIONS_PROBLEM_TYPES.unsafeMessage,
        title: "Unsafe message",
        status: 422,
        detail:
          "The message carries fields that must never persist (chain-of-thought, raw transcripts or secrets).",
        observedAt: new Date().toISOString(),
      });
    }

    function sendConversationNotFound(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: CONVERSATIONS_PROBLEM_TYPES.conversationNotFound,
        title: "Conversation not found",
        status: 404,
        observedAt: new Date().toISOString(),
      });
    }

    app.post(
      "/api/projects/:projectId/conversations",
      async (request, reply) => {
        if (!isOriginAllowed(request)) {
          return sendOriginProblem(reply);
        }
        const session = await requireSession(request, reply);
        if (!session) {
          return reply;
        }
        const { projectId } = request.params as { projectId: string };
        const parsed = createConversationRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return sendInvalidRequest(reply);
        }
        const created = await deps.service.createConversation({
          projectId,
          title: parsed.data.title,
          createdBySessionId: session.sessionId,
        });
        if (!created.ok && created.reason === "project-not-found") {
          return sendProblem(reply, {
            type: PROJECTS_PROBLEM_TYPES.projectNotFound,
            title: "Project not found",
            status: 404,
            observedAt: new Date().toISOString(),
          });
        }
        if (!created.ok) {
          return sendInvalidRequest(reply);
        }
        const body: CreateConversationResponse = {
          conversation: toConversationView(created.conversation),
        };
        return reply.status(201).send(body);
      },
    );

    app.get(
      "/api/projects/:projectId/conversations",
      async (request, reply) => {
        const session = await requireSession(request, reply);
        if (!session) {
          return reply;
        }
        const { projectId } = request.params as { projectId: string };
        const conversations = await deps.service.listConversations(projectId);
        const body: ListConversationsResponse = {
          conversations: conversations.map(toSummaryView),
        };
        return reply.send(body);
      },
    );

    app.get(
      "/api/projects/:projectId/conversations/:conversationId",
      async (request, reply) => {
        const session = await requireSession(request, reply);
        if (!session) {
          return reply;
        }
        const { projectId, conversationId } = request.params as {
          projectId: string;
          conversationId: string;
        };
        const conversation = await deps.service.getConversation(
          projectId,
          conversationId,
        );
        if (!conversation) {
          return sendConversationNotFound(reply);
        }
        const body: GetConversationResponse = {
          conversation: toConversationView(conversation),
        };
        return reply.send(body);
      },
    );

    app.get(
      "/api/projects/:projectId/conversations/:conversationId/messages",
      async (request, reply) => {
        const session = await requireSession(request, reply);
        if (!session) {
          return reply;
        }
        const { projectId, conversationId } = request.params as {
          projectId: string;
          conversationId: string;
        };
        const query = listMessagesQuerySchema.safeParse(request.query);
        if (!query.success) {
          return sendInvalidRequest(reply);
        }
        const page = await deps.service.listMessages(
          projectId,
          conversationId,
          {
            cursor: query.data.cursor,
            limit: query.data.limit,
          },
        );
        if (!page) {
          return sendConversationNotFound(reply);
        }
        const body: ListMessagesResponse = {
          messages: page.messages.map(toMessageView),
          nextCursor: page.nextCursor,
          hasMore: page.hasMore,
        };
        return reply.send(body);
      },
    );

    app.post(
      "/api/projects/:projectId/conversations/:conversationId/messages",
      async (request, reply) => {
        if (!isOriginAllowed(request)) {
          return sendOriginProblem(reply);
        }
        const session = await requireSession(request, reply);
        if (!session) {
          return reply;
        }
        const { projectId, conversationId } = request.params as {
          projectId: string;
          conversationId: string;
        };
        const parsed = appendMessageRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return sendInvalidRequest(reply);
        }
        const appended = await deps.service.appendHumanMessage({
          projectId,
          conversationId,
          authorSessionId: session.sessionId,
          clientMessageId: parsed.data.clientMessageId,
          content: parsed.data.content,
        });
        if (!appended.ok && appended.reason === "not-found") {
          return sendConversationNotFound(reply);
        }
        if (!appended.ok && appended.reason === "client-id-conflict") {
          const problem: ClientMessageConflictProblem = {
            type: CONVERSATIONS_PROBLEM_TYPES.clientMessageConflict,
            title: "Client message ID conflict",
            status: 409,
            detail:
              "This client message ID was already used with different content. The stored message was preserved.",
            recoveryHint: CLIENT_MESSAGE_CONFLICT_RECOVERY_HINT,
            observedAt: new Date().toISOString(),
          };
          return sendProblem(reply, problem);
        }
        if (!appended.ok && appended.reason === "unsafe-content") {
          return sendUnsafeMessage(reply);
        }
        if (!appended.ok) {
          return sendInvalidRequest(reply);
        }
        const body: AppendMessageResponse = {
          message: toMessageView(appended.message),
          deduplicated: appended.deduplicated,
        };
        // A deduplicated replay is 200 (nothing was created); the first
        // append is 201 (contract §11).
        return reply.status(appended.deduplicated ? 200 : 201).send(body);
      },
    );
  };
  return plugin;
}
