import {
  PROBLEM_TYPES,
  type HealthChecks,
  type HealthLiveResponse,
  type HealthReadyResponse,
  type ProblemDetails,
} from "@sv-playbook/contracts/health";
import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import Fastify, { type FastifyInstance } from "fastify";

import type { HumanSessionAuthorizer } from "../../modules/identity/index.js";
import { readSessionTokenFromCookieHeader } from "../../modules/identity/index.js";
import type { Environment } from "../config/environment.js";
import {
  redactedInstanceView,
  type InstanceConfigResult,
} from "../config/instance.js";
import type { MigrationStatus } from "../postgres/migrator.js";
import { internalProblem, sendProblem } from "./problem.js";
import { createStaticFrontend, registerStaticFrontend } from "./static.js";

// Probes let the HTTP layer stay free of Kysely/pg: composition (app.ts /
// main.ts) wires the real database; tests inject fakes.
export interface ReadinessProbes {
  databaseReachable(): Promise<boolean>;
  migrationStatus(): Promise<MigrationStatus>;
}

export interface HttpServerDeps {
  environment: Environment;
  configResult: InstanceConfigResult;
  probes: ReadinessProbes;
  // The real PKG-020 session authorizer (wired by the composition root,
  // PKG-029). AC5: every S0 route requires a human session except the
  // health surface and the bootstrap exchange.
  sessionAuthorizer: HumanSessionAuthorizer;
}

async function computeReadiness(
  deps: HttpServerDeps,
): Promise<{ checks: HealthChecks; problem: ProblemDetails | null }> {
  const checks: HealthChecks = {
    config: deps.configResult.ok ? "ok" : "failed",
    database: "failed",
    migrations: "failed",
  };

  const reachable = await deps.probes.databaseReachable().catch(() => false);
  checks.database = reachable ? "ok" : "failed";

  if (reachable) {
    const status = await deps.probes
      .migrationStatus()
      .catch(() => ({ executed: [], pending: ["unknown"] }) as MigrationStatus);
    checks.migrations = status.pending.length === 0 ? "ok" : "failed";
  }

  const observedAt = new Date().toISOString();
  if (!deps.configResult.ok) {
    return {
      checks,
      problem: {
        type: PROBLEM_TYPES.configInvalid,
        title: "Instance configuration is invalid",
        status: 503,
        detail:
          "The committed instance configuration failed schema validation; readiness is blocked until it is fixed.",
        checks,
        observedAt,
      },
    };
  }
  if (checks.database === "failed") {
    return {
      checks,
      problem: {
        type: PROBLEM_TYPES.databaseUnavailable,
        title: "Database unavailable",
        status: 503,
        detail: "PostgreSQL is not reachable.",
        checks,
        observedAt,
      },
    };
  }
  if (checks.migrations === "failed") {
    return {
      checks,
      problem: {
        type: PROBLEM_TYPES.migrationsPending,
        title: "Migrations pending",
        status: 503,
        detail:
          "Database migrations are not current; run the migration runner.",
        checks,
        observedAt,
      },
    };
  }
  return { checks, problem: null };
}

export async function buildHttpServer(
  deps: HttpServerDeps,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info" },
  });

  app.setErrorHandler(async (error, request, reply) => {
    request.log.error({ err: error }, "unhandled error");
    return sendProblem(reply, internalProblem());
  });

  // Liveness: process is up, no dependencies, anonymous (contract §5).
  app.get("/api/health/live", async (): Promise<HealthLiveResponse> => {
    return { status: "live", observedAt: new Date().toISOString() };
  });

  app.get("/api/health/ready", async (request, reply) => {
    const { checks, problem } = await computeReadiness(deps);
    if (problem) {
      request.log.warn({ checks }, "readiness degraded");
      return sendProblem(reply, problem);
    }
    const body: HealthReadyResponse = {
      status: "ready",
      checks,
      observedAt: new Date().toISOString(),
    };
    return reply.send(body);
  });

  // Read-only redacted view of the instance configuration (contract §2).
  // Requires a live human session (AC5; only liveness/readiness and the
  // bootstrap exchange are anonymous).
  app.get("/api/config", async (request, reply) => {
    const authorized = await deps.sessionAuthorizer.authorizeSessionToken(
      readSessionTokenFromCookieHeader(request.headers.cookie),
    );
    if (!authorized.ok) {
      const problem: AuthProblem = {
        type: AUTH_PROBLEM_TYPES.unauthenticated,
        title: "Authentication required",
        status: 401,
        reason: authorized.reason,
        observedAt: new Date().toISOString(),
      };
      return sendProblem(reply, problem);
    }
    if (!deps.configResult.ok) {
      return sendProblem(reply, {
        type: PROBLEM_TYPES.configInvalid,
        title: "Instance configuration is invalid",
        status: 503,
        detail: "Configuration failed schema validation at startup.",
        observedAt: new Date().toISOString(),
      });
    }
    return reply.send(redactedInstanceView(deps.configResult.config));
  });

  const staticFrontend = await createStaticFrontend(
    deps.environment.frontendDistPath,
  );
  if (!staticFrontend.available) {
    app.log.warn(
      { path: deps.environment.frontendDistPath },
      "frontend build not found; serving API only",
    );
  }
  registerStaticFrontend(app, staticFrontend);

  return app;
}
