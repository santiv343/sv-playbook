import {
  AUTH_PROBLEM_TYPES,
  bootstrapRequestSchema,
  type AuthProblem,
  type AuthProblemReason,
  type BootstrapResponse,
  type LogoutResponse,
  type SessionInfo,
} from "@sv-playbook/contracts/auth";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";

import { sendProblem } from "../../../platform/http/problem.js";
import type { ActiveSession } from "../domain/session.js";
import type { IdentityService } from "../application/identity-service.js";

// HTTP adapter for the identity module (PKG-020). Self-contained plugin: the
// slice integration package (PKG-029) registers it on the app; this package
// never touches global routes. The session credential travels only in the
// HttpOnly cookie — never in a response body, never in logs.

export const SESSION_COOKIE_NAME = "svp_session";

export interface AuthPluginDeps {
  readonly service: IdentityService;
  // Browser mutations must carry one of these exact Origin header values.
  // Requests without an Origin header are non-browser clients and pass;
  // SameSite=Strict already blocks cross-site browser sends.
  readonly allowedOrigins: readonly string[];
  // Secure cookie attribute: on behind TLS (production), off for local
  // plain-HTTP development. Declared by the composition root from the
  // environment, never guessed here.
  readonly secureCookies: boolean;
}

function toSessionInfo(session: ActiveSession): SessionInfo {
  return {
    status: "active",
    createdAt: session.createdAt.toISOString(),
    expiresAt: session.expiresAt.toISOString(),
  };
}

function sendAuthProblem(
  reply: FastifyReply,
  status: number,
  type: string,
  title: string,
  reason: AuthProblemReason,
): FastifyReply {
  const problem: AuthProblem = {
    type,
    title,
    status,
    reason,
    observedAt: new Date().toISOString(),
  };
  return sendProblem(reply, problem);
}

// The single session-cookie parser (PKG-029 dedup): identity owns the
// cookie name, so identity owns the parsing. The projects plugin and the
// event-stream authorizer adapter consume this — no second copy exists.
export function readSessionTokenFromCookieHeader(
  cookieHeader: string | undefined,
): string | undefined {
  if (!cookieHeader) {
    return undefined;
  }
  for (const part of cookieHeader.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE_NAME) {
      return rest.join("=");
    }
  }
  return undefined;
}

function readSessionToken(request: FastifyRequest): string | undefined {
  return readSessionTokenFromCookieHeader(request.headers.cookie);
}

function serializeSessionCookie(
  token: string,
  maxAgeSeconds: number,
  secure: boolean,
): string {
  const parts = [
    `${SESSION_COOKIE_NAME}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (secure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}

function serializeClearedCookie(secure: boolean): string {
  return serializeSessionCookie("", 0, secure);
}

export function createAuthPlugin(deps: AuthPluginDeps): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
    function isOriginAllowed(request: FastifyRequest): boolean {
      const origin = request.headers.origin;
      if (origin === undefined) {
        return true;
      }
      return deps.allowedOrigins.includes(origin);
    }

    app.post("/api/auth/bootstrap", async (request, reply) => {
      if (!isOriginAllowed(request)) {
        return sendAuthProblem(
          reply,
          403,
          AUTH_PROBLEM_TYPES.invalidOrigin,
          "Origin not allowed",
          "invalid-origin",
        );
      }
      const parsed = bootstrapRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendAuthProblem(
          reply,
          422,
          AUTH_PROBLEM_TYPES.invalidRequest,
          "Invalid request",
          "invalid-request",
        );
      }
      const redeemed = await deps.service.redeemBootstrapToken(
        parsed.data.token,
      );
      if (!redeemed.ok) {
        // Wrong and replayed tokens produce the identical body: no oracle
        // about whether the token ever existed or was already consumed.
        return sendAuthProblem(
          reply,
          401,
          AUTH_PROBLEM_TYPES.unauthenticated,
          "Invalid or already used bootstrap token",
          "invalid-bootstrap-token",
        );
      }
      const maxAgeSeconds = Math.max(
        0,
        Math.floor((redeemed.session.expiresAt.getTime() - Date.now()) / 1000),
      );
      reply.header(
        "set-cookie",
        serializeSessionCookie(
          redeemed.sessionToken,
          maxAgeSeconds,
          deps.secureCookies,
        ),
      );
      const body: BootstrapResponse = {
        session: toSessionInfo(redeemed.session),
      };
      return reply.status(201).send(body);
    });

    app.get("/api/auth/session", async (request, reply) => {
      const authorized = await deps.service.authorizeSessionToken(
        readSessionToken(request),
      );
      if (!authorized.ok) {
        return sendAuthProblem(
          reply,
          401,
          AUTH_PROBLEM_TYPES.unauthenticated,
          "Authentication required",
          authorized.reason,
        );
      }
      return reply.send(toSessionInfo(authorized.session));
    });

    app.post("/api/auth/logout", async (request, reply) => {
      if (!isOriginAllowed(request)) {
        return sendAuthProblem(
          reply,
          403,
          AUTH_PROBLEM_TYPES.invalidOrigin,
          "Origin not allowed",
          "invalid-origin",
        );
      }
      const loggedOut = await deps.service.logoutSession(
        readSessionToken(request),
      );
      if (!loggedOut.ok) {
        return sendAuthProblem(
          reply,
          401,
          AUTH_PROBLEM_TYPES.unauthenticated,
          "Authentication required",
          loggedOut.reason,
        );
      }
      reply.header("set-cookie", serializeClearedCookie(deps.secureCookies));
      const body: LogoutResponse = { status: "revoked" };
      return reply.send(body);
    });
  };
  return plugin;
}
