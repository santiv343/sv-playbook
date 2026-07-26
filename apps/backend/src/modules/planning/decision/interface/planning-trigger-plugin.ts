import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import { PLANNING_OPERATION_IDS } from "@sv-playbook/contracts/planning/planner";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";

import type { AuthorityService } from "../../../authority/index.js";
import { START_REFUTATION_OPERATION_ID } from "../../refuter/index.js";
import {
  readSessionTokenFromCookieHeader,
  type HumanSessionAuthorizer,
} from "../../../identity/index.js";
import { sendProblem } from "../../../../platform/http/problem.js";

// HTTP adapter that lets a human directly trigger planning/refutation
// (PKG-209 glue). `planning.requestPlanning` and
// `planning.refuter.start-refutation-v1` are "delegable" — per contract §4
// AND `AuthorityService.executeOperation`'s own routing, a delegable
// operation is NOT restricted to an agent-held grant: a human principal
// executes ANY non-agent-owned operation directly (only `agent-owned`
// operations are forbidden to a human; only `human-required` operations
// route an AGENT into the HumanProposal detour). This mirrors exactly how
// `projects-plugin.ts`'s direct intent-amend route and human-interface's
// own agent-delegated call both reach the SAME handler through the SAME
// registry — no second write path, no weakened gate (PRINCIPLE-011).
//
// Product framing: this is the literal "Start planning" / "Start
// refutation" UI action a human can take from the project's plan page,
// the same way they can amend an intent directly without going through an
// agent.

export interface PlanningTriggerPluginDeps {
  readonly authority: AuthorityService;
  readonly authorizer: HumanSessionAuthorizer;
  readonly allowedOrigins: readonly string[];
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

export function createPlanningTriggerPlugin(
  deps: PlanningTriggerPluginDeps,
): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
    function isOriginAllowed(request: FastifyRequest): boolean {
      const origin = request.headers.origin;
      if (origin === undefined) return true;
      return deps.allowedOrigins.includes(origin);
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

    app.post<{ Params: { projectId: string } }>(
      "/api/plans/:projectId/request-planning",
      async (request, reply) => {
        if (!isOriginAllowed(request)) {
          return sendProblem(reply, {
            type: AUTH_PROBLEM_TYPES.invalidOrigin,
            title: "Origin not allowed",
            status: 403,
            observedAt: new Date().toISOString(),
          });
        }
        const session = await requireSession(request, reply);
        if (!session) return reply;
        const body = (request.body ?? {}) as {
          intentVersion: number;
          intentDigest: string;
        };
        const result = await deps.authority.executeOperation({
          principal: { kind: "human", sessionId: session.sessionId },
          operationId: PLANNING_OPERATION_IDS.requestPlanning,
          input: {
            projectId: request.params.projectId,
            intentVersion: body.intentVersion,
            intentDigest: body.intentDigest,
          },
        });
        if (!result.ok || result.kind !== "executed") {
          return reply.status(409).send({
            type: "urn:sv-playbook:problem:request-planning-failed",
            title: "Could not start planning",
            status: 409,
          });
        }
        return reply.status(202).send({ output: result.output });
      },
    );

    app.post<{ Params: { projectId: string } }>(
      "/api/plans/:projectId/start-refutation",
      async (request, reply) => {
        if (!isOriginAllowed(request)) {
          return sendProblem(reply, {
            type: AUTH_PROBLEM_TYPES.invalidOrigin,
            title: "Origin not allowed",
            status: 403,
            observedAt: new Date().toISOString(),
          });
        }
        const session = await requireSession(request, reply);
        if (!session) return reply;
        const body = (request.body ?? {}) as { plannedArtifactId: string };
        const result = await deps.authority.executeOperation({
          principal: { kind: "human", sessionId: session.sessionId },
          operationId: START_REFUTATION_OPERATION_ID,
          input: {
            projectId: request.params.projectId,
            plannedArtifactId: body.plannedArtifactId,
          },
        });
        if (!result.ok || result.kind !== "executed") {
          return reply.status(409).send({
            type: "urn:sv-playbook:problem:start-refutation-failed",
            title: "Could not start refutation",
            status: 409,
          });
        }
        return reply.status(202).send({ output: result.output });
      },
    );
  };
  return plugin;
}
