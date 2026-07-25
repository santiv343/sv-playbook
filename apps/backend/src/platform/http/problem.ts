import {
  PROBLEM_TYPES,
  type ProblemDetails,
} from "@sv-playbook/contracts/health";
import type { FastifyReply } from "fastify";

// application/problem+json (RFC 9457) for every error the API emits.
// Details must stay safe: no connection strings, stack traces, file
// contents, or config values.
export function sendProblem(
  reply: FastifyReply,
  problem: ProblemDetails,
): FastifyReply {
  return reply
    .status(problem.status)
    .header("content-type", "application/problem+json")
    .send(problem);
}

export function notFoundProblem(path: string): ProblemDetails {
  return {
    type: PROBLEM_TYPES.notFound,
    title: "Not found",
    status: 404,
    detail: `No route matches ${path}`,
    observedAt: new Date().toISOString(),
  };
}

export function internalProblem(): ProblemDetails {
  return {
    type: PROBLEM_TYPES.internal,
    title: "Internal error",
    status: 500,
    observedAt: new Date().toISOString(),
  };
}
