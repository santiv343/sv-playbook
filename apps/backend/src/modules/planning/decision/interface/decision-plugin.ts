import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import { PLANNING_DECISION_OPERATION_IDS } from "@sv-playbook/contracts/planning/decision";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";

import type { AuthorityService } from "../../../authority/index.js";
import {
  readSessionTokenFromCookieHeader,
  type HumanSessionAuthorizer,
} from "../../../identity/index.js";
import { sendProblem } from "../../../../platform/http/problem.js";

// HTTP adapter for the human decision on a plan bundle (PKG-209 glue —
// PKG-203 built the operation handlers/definitions only). A human decides
// directly (contract §4: human principal calling a human-required operation
// executes immediately, no HumanProposal detour — that detour exists only
// for an AGENT trying to reach a human-required op). Origin-checked like
// every other mutation route in the slice.

export interface DecisionPluginDeps {
  readonly authority: AuthorityService;
  readonly authorizer: HumanSessionAuthorizer;
  readonly allowedOrigins: readonly string[];
}

const OUTCOME_TO_OPERATION_ID: Record<"accept" | "reject" | "amend", string> = {
  accept: PLANNING_DECISION_OPERATION_IDS.acceptPlan,
  reject: PLANNING_DECISION_OPERATION_IDS.rejectPlan,
  amend: PLANNING_DECISION_OPERATION_IDS.amendPlan,
};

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

export function createDecisionPlugin(
  deps: DecisionPluginDeps,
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

    app.post<{
      Params: { projectId: string; outcome: "accept" | "reject" | "amend" };
    }>("/api/plans/:projectId/decisions/:outcome", async (request, reply) => {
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

      const operationId = OUTCOME_TO_OPERATION_ID[request.params.outcome];
      if (!operationId) {
        return reply.status(404).send({
          type: "urn:sv-playbook:problem:decision-outcome-not-found",
          title: "Unknown decision outcome",
          status: 404,
        });
      }

      const body = (request.body ?? {}) as Record<string, unknown>;
      const result = await deps.authority.executeOperation({
        principal: { kind: "human", sessionId: session.sessionId },
        operationId,
        input: { ...body, projectId: request.params.projectId },
      });

      if (!result.ok) {
        return reply.status(409).send({
          type: "urn:sv-playbook:problem:decision-not-executed",
          title: "The decision could not be executed",
          status: 409,
          reason: result.reason,
        });
      }
      if (result.kind !== "executed") {
        // A human principal always executes human-required operations
        // directly (contract §4) — "proposal-created" is only reachable
        // for an agent principal, never here.
        return reply.status(500).send({
          type: "urn:sv-playbook:problem:unexpected-proposal",
          title: "Unexpected proposal instead of direct execution",
          status: 500,
        });
      }
      return reply.send({ output: result.output });
    });
  };
  return plugin;
}
