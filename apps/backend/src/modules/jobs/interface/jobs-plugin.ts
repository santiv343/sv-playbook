import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import {
  JOBS_PROBLEM_TYPES,
  JOBS_SIGNAL_SOURCE,
  type GetJobResponse,
  type JobEventView,
  type JobStepView,
  type JobSummary,
  type ListJobEventsResponse,
  type ListJobsResponse,
} from "@sv-playbook/contracts/jobs";
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";

import { sendProblem } from "../../../platform/http/problem.js";
import {
  readSessionTokenFromCookieHeader,
  type HumanSessionAuthorizer,
} from "../../identity/index.js";
import type {
  JobEngine,
  JobEventRecord,
  JobRecord,
  JobStepRecord,
} from "../application/job-engine.js";

// HTTP adapter for the jobs module (PKG-101): the read API for jobs, steps
// and audit events (contract §11 /api/jobs/*). Self-contained plugin — the
// composition root registers it. Authority: every route requires a live
// human session (401 otherwise); job creation/cancellation are system-only
// capabilities and are NOT exposed here (contract §4). Every response
// declares its signal source and observation time (REQ-027); an unknown or
// malformed id answers a typed problem, never invented data.

export interface JobsPluginDeps {
  readonly engine: JobEngine;
  // The PKG-020 session authorizer, injected. The plugin never interprets
  // sessions itself.
  readonly authorizer: HumanSessionAuthorizer;
}

function toJobSummary(job: JobRecord): JobSummary {
  return {
    id: job.id,
    kind: job.kind,
    status: job.status,
    version: job.version,
    detail: job.detail,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
  };
}

function toJobStepView(step: JobStepRecord): JobStepView {
  return {
    id: step.id,
    jobId: step.jobId,
    seq: step.seq,
    kind: step.kind,
    status: step.status,
    version: step.version,
    effectKey: step.effectKey,
    effectState: step.effectState,
    effectReceipt: step.effectReceipt,
    currentAttempt: step.currentAttempt,
    leaseOwner: step.leaseOwner,
    leaseExpiresAt: step.leaseExpiresAt?.toISOString() ?? null,
    availableAt: step.availableAt.toISOString(),
    createdAt: step.createdAt.toISOString(),
    updatedAt: step.updatedAt.toISOString(),
  };
}

function toJobEventView(event: JobEventRecord): JobEventView {
  return {
    sequence: event.sequence,
    eventId: event.eventId,
    jobId: event.jobId,
    stepId: event.stepId,
    eventType: event.eventType,
    occurredAt: event.occurredAt.toISOString(),
    payload: event.payload,
  };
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

function sendNotFound(reply: FastifyReply): FastifyReply {
  return sendProblem(reply, {
    type: JOBS_PROBLEM_TYPES.jobNotFound,
    title: "Job not found",
    status: 404,
    observedAt: new Date().toISOString(),
  });
}

function sendInvalidId(reply: FastifyReply): FastifyReply {
  return sendProblem(reply, {
    type: JOBS_PROBLEM_TYPES.invalidJobId,
    title: "Invalid job id",
    status: 422,
    observedAt: new Date().toISOString(),
  });
}

export function createJobsPlugin(deps: JobsPluginDeps): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
    async function requireSession(
      request: FastifyRequest,
      reply: FastifyReply,
    ): Promise<boolean> {
      const authorized = await deps.authorizer.authorizeSessionToken(
        readSessionTokenFromCookieHeader(request.headers.cookie),
      );
      if (!authorized.ok) {
        await sendAuthProblem(reply, authorized.reason);
        return false;
      }
      return true;
    }

    app.get("/api/jobs", async (request, reply) => {
      if (!(await requireSession(request, reply))) {
        return reply;
      }
      const jobs = await deps.engine.listJobs();
      const body: ListJobsResponse = {
        source: JOBS_SIGNAL_SOURCE,
        observedAt: new Date().toISOString(),
        jobs: jobs.map(toJobSummary),
      };
      return reply.send(body);
    });

    app.get("/api/jobs/:jobId", async (request, reply) => {
      if (!(await requireSession(request, reply))) {
        return reply;
      }
      const { jobId } = request.params as { jobId: string };
      if (!z.uuid().safeParse(jobId).success) {
        return sendInvalidId(reply);
      }
      const withSteps = await deps.engine.getJobWithSteps(jobId);
      if (!withSteps) {
        return sendNotFound(reply);
      }
      const body: GetJobResponse = {
        source: JOBS_SIGNAL_SOURCE,
        observedAt: new Date().toISOString(),
        job: {
          ...toJobSummary(withSteps.job),
          input: withSteps.job.input,
          result: withSteps.job.result,
          steps: withSteps.steps.map(toJobStepView),
        },
      };
      return reply.send(body);
    });

    app.get("/api/jobs/:jobId/events", async (request, reply) => {
      if (!(await requireSession(request, reply))) {
        return reply;
      }
      const { jobId } = request.params as { jobId: string };
      if (!z.uuid().safeParse(jobId).success) {
        return sendInvalidId(reply);
      }
      const job = await deps.engine.getJob(jobId);
      if (!job) {
        return sendNotFound(reply);
      }
      const events = await deps.engine.listJobEvents(jobId);
      const body: ListJobEventsResponse = {
        source: JOBS_SIGNAL_SOURCE,
        observedAt: new Date().toISOString(),
        events: events.map(toJobEventView),
      };
      return reply.send(body);
    });
  };
  return plugin;
}
