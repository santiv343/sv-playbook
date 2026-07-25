import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import {
  amendIntentRequestSchema,
  createProjectRequestSchema,
  INTENT_CONFLICT_RECOVERY_HINT,
  PROJECTS_PROBLEM_TYPES,
  type AmendIntentResponse,
  type CreateProjectResponse,
  type GetIntentResponse,
  type IntentConflictProblem,
  type ListProjectsResponse,
} from "@sv-playbook/contracts/projects";
import type {
  FastifyPluginAsync,
  FastifyReply,
  FastifyRequest,
} from "fastify";

import { sendProblem } from "../../../platform/http/problem.js";
import {
  SESSION_COOKIE_NAME,
  type HumanSessionAuthorizer,
} from "../../identity/index.js";
import type {
  IntentVersionRecord,
  ProjectRecord,
  ProjectsService,
} from "../application/projects-service.js";

// HTTP adapter for the projects module (PKG-021). Self-contained plugin: the
// slice integration package (PKG-029) registers it on the app; this package
// never touches global routes. Authority: every route requires a live human
// session (401 otherwise); mutations additionally enforce the Origin
// allowlist (403), mirroring the auth plugin (contract §5/§11). S0 lets the
// human amend directly; S1 reuses the same use case behind HumanProposal —
// no parallel route exists here.

export interface ProjectsPluginDeps {
  readonly service: ProjectsService;
  // The PKG-020 session authorizer, injected. The plugin never interprets
  // sessions itself.
  readonly authorizer: HumanSessionAuthorizer;
  readonly allowedOrigins: readonly string[];
}

function toProjectView(project: ProjectRecord) {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt.toISOString(),
    activeIntentVersion: project.activeIntentVersion,
  };
}

function toIntentView(intent: IntentVersionRecord) {
  return {
    projectId: intent.projectId,
    version: intent.version,
    parentVersion: intent.parentVersion,
    authorSessionId: intent.authorSessionId,
    digest: intent.digest,
    reason: intent.reason,
    payload: intent.payload,
    createdAt: intent.createdAt.toISOString(),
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

function readSessionToken(request: FastifyRequest): string | undefined {
  // Session-cookie parsing, local to this plugin: the auth plugin owns its
  // own copy privately. PKG-029 should extract a shared helper when it wires
  // the composition root (declared seam, same class as the schema casts).
  const header = request.headers.cookie;
  if (!header) {
    return undefined;
  }
  for (const part of header.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE_NAME) {
      return rest.join("=");
    }
  }
  return undefined;
}

export function createProjectsPlugin(
  deps: ProjectsPluginDeps,
): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
    function isOriginAllowed(request: FastifyRequest): boolean {
      const origin = request.headers.origin;
      if (origin === undefined) {
        // Non-browser client; SameSite=Strict already blocks cross-site
        // browser sends (same rule as the auth plugin).
        return true;
      }
      return deps.allowedOrigins.includes(origin);
    }

    async function requireSession(
      request: FastifyRequest,
      reply: FastifyReply,
    ): Promise<{ sessionId: string } | null> {
      const authorized = await deps.authorizer.authorizeSessionToken(
        readSessionToken(request),
      );
      if (!authorized.ok) {
        await sendAuthProblem(reply, authorized.reason);
        return null;
      }
      return { sessionId: authorized.session.id };
    }

    function sendInvalidRequest(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: PROJECTS_PROBLEM_TYPES.invalidRequest,
        title: "Invalid request",
        status: 422,
        observedAt: new Date().toISOString(),
      });
    }

    function sendNotFound(reply: FastifyReply): FastifyReply {
      return sendProblem(reply, {
        type: PROJECTS_PROBLEM_TYPES.projectNotFound,
        title: "Project not found",
        status: 404,
        observedAt: new Date().toISOString(),
      });
    }

    app.post("/api/projects", async (request, reply) => {
      if (!isOriginAllowed(request)) {
        return sendProblem(reply, {
          type: AUTH_PROBLEM_TYPES.invalidOrigin,
          title: "Origin not allowed",
          status: 403,
          observedAt: new Date().toISOString(),
        });
      }
      const session = await requireSession(request, reply);
      if (!session) {
        return reply;
      }
      const parsed = createProjectRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        return sendInvalidRequest(reply);
      }
      const created = await deps.service.createProject({
        name: parsed.data.name,
        intent: parsed.data.intent,
        reason: parsed.data.reason,
        authorSessionId: session.sessionId,
      });
      const body: CreateProjectResponse = {
        project: toProjectView(created.project),
        intent: toIntentView(created.intent),
      };
      return reply.status(201).send(body);
    });

    app.get("/api/projects", async (request, reply) => {
      const session = await requireSession(request, reply);
      if (!session) {
        return reply;
      }
      const projects = await deps.service.listProjects();
      const body: ListProjectsResponse = {
        projects: projects.map((project) => ({
          id: project.id,
          name: project.name,
          createdAt: project.createdAt.toISOString(),
          activeIntentVersion: project.activeIntentVersion,
          activeIntentDigest: project.activeIntentDigest,
        })),
      };
      return reply.send(body);
    });

    app.get("/api/projects/:projectId", async (request, reply) => {
      const session = await requireSession(request, reply);
      if (!session) {
        return reply;
      }
      const { projectId } = request.params as { projectId: string };
      const resumed = await deps.service.resumeProject(projectId);
      if (!resumed) {
        return sendNotFound(reply);
      }
      const body: CreateProjectResponse = {
        project: toProjectView(resumed.project),
        intent: toIntentView(resumed.intent),
      };
      return reply.send(body);
    });

    app.get("/api/projects/:projectId/intent", async (request, reply) => {
      const session = await requireSession(request, reply);
      if (!session) {
        return reply;
      }
      const { projectId } = request.params as { projectId: string };
      const intent = await deps.service.getIntent(projectId);
      if (!intent) {
        return sendNotFound(reply);
      }
      const body: GetIntentResponse = { intent: toIntentView(intent) };
      return reply.send(body);
    });

    app.post(
      "/api/projects/:projectId/intent/amendments",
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
        if (!session) {
          return reply;
        }
        const { projectId } = request.params as { projectId: string };
        const parsed = amendIntentRequestSchema.safeParse(request.body);
        if (!parsed.success) {
          return sendInvalidRequest(reply);
        }
        const amended = await deps.service.amendIntent({
          projectId,
          expectedVersion: parsed.data.expectedVersion,
          payload: parsed.data.payload,
          reason: parsed.data.reason,
          authorSessionId: session.sessionId,
        });
        if (!amended.ok && amended.reason === "not-found") {
          return sendNotFound(reply);
        }
        if (!amended.ok) {
          const problem: IntentConflictProblem = {
            type: PROJECTS_PROBLEM_TYPES.intentConflict,
            title: "Intent version conflict",
            status: 409,
            detail:
              "The active intent version moved while you were editing. Your draft was not applied.",
            currentVersion: amended.currentVersion,
            currentDigest: amended.currentDigest,
            currentPayload: amended.currentPayload,
            recoveryHint: INTENT_CONFLICT_RECOVERY_HINT,
            observedAt: new Date().toISOString(),
          };
          return sendProblem(reply, problem);
        }
        const body: AmendIntentResponse = {
          previous: toIntentView(amended.previous),
          current: toIntentView(amended.current),
        };
        return reply.status(201).send(body);
      },
    );
  };
  return plugin;
}
