import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";

import { sendProblem } from "../../../platform/http/problem.js";
import {
  readSessionTokenFromCookieHeader,
  type HumanSessionAuthorizer,
} from "../../identity/index.js";
import type { TasksService } from "../application/tasks-service.js";

// Read-only HTTP adapter for the sprint/task board (PKG-209 glue — PKG-203
// built the materialization service only; no HTTP surface existed for it).
// GET /api/projects/:projectId/sprint-board — the latest materialized
// sprint for the project, with its tasks in `position` order (contract
// §15). No mutation route: no reorder/drag in v1.

export interface TasksPluginDeps {
  readonly service: TasksService;
  readonly authorizer: HumanSessionAuthorizer;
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

export function createTasksPlugin(deps: TasksPluginDeps): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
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

    app.get<{ Params: { projectId: string } }>(
      "/api/projects/:projectId/sprint-board",
      async (request, reply) => {
        const session = await requireSession(request, reply);
        if (!session) return reply;

        const board = await deps.service.getSprintBoard(
          request.params.projectId,
        );
        if (!board) {
          return reply.status(404).send({
            type: "urn:sv-playbook:problem:sprint-not-found",
            title: "No materialized sprint for this project",
            status: 404,
          });
        }
        return reply.send({
          sprint: {
            id: board.sprint.id,
            status: board.sprint.status,
            decidedArtifactId: board.sprint.decidedArtifactId,
          },
          tasks: board.tasks.map((t) => ({
            id: t.id,
            sprintId: t.sprintId,
            title: t.title,
            objective: t.objective,
            status: t.status,
            position: t.position,
            dependsOn: t.dependsOnProposalTaskIds,
          })),
        });
      },
    );
  };
  return plugin;
}
