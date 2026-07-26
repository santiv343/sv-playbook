import { fileURLToPath } from "node:url";

import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
  PROBLEM_TYPES,
  problemDetailsSchema,
} from "@sv-playbook/contracts/health";
import { describe, expect, it } from "vitest";

import { buildApp, type AppDeps, type AuthorityModule } from "./app.js";
import {
  createInitialOperationDefinitions,
  createOperationRegistry,
  type AuthorityService,
} from "./modules/authority/index.js";
import type { ConversationsService } from "./modules/conversations/index.js";
import type { ArtifactsService } from "./modules/artifacts/index.js";
import type { HumanInterfaceService } from "./modules/human-interface/index.js";
import type { IdentityService } from "./modules/identity/index.js";
import type { JobEngine } from "./modules/jobs/index.js";
import type { CapabilityService } from "./modules/mcp/index.js";
import type { PlannerService } from "./modules/planning/planner/index.js";
import type { ProjectsService } from "./modules/projects/index.js";
import type { TasksService } from "./modules/tasks/index.js";
import type { Environment } from "./platform/config/environment.js";
import type { InstanceConfig } from "./platform/config/instance.js";
import { createDatabase } from "./platform/postgres/connection.js";

const ENVIRONMENT: Environment = Object.freeze({
  databaseUrl: "postgres://unused",
  bootstrapToken: "app-test-bootstrap-token-with-32-chars",
  allowedOrigins: ["http://localhost:18080"],
  secureCookies: false,
  sessionTtlMs: 3_600_000,
  mcpSigningKey: "test-signing-key",
  host: "127.0.0.1",
  port: 8080,
  configPath: "unused",
  frontendDistPath: fileURLToPath(
    new URL("./platform/http/fixtures/frontend-build", import.meta.url),
  ),
});

const VALID_CONFIG: InstanceConfig = {
  schemaVersion: 1,
  tier: "TIER-2",
  delivery: { maxConcurrent: 1, maxAttempts: 3 },
  agent: { noObservableProgressSeconds: 600 },
  integration: { strategy: "fast-forward-only" },
};

const GOOD_TOKEN = "good-session-token";

const ACTIVE_SESSION = {
  id: "session-1",
  createdAt: new Date("2026-07-25T00:00:00.000Z"),
  expiresAt: new Date("2026-07-26T00:00:00.000Z"),
};

// Minimal fakes for the module wiring (PKG-029 composition): enough for the
// health/config/static surface these tests exercise. The full behavioral
// matrix lives in app.composition.test.ts.
function fakeIdentityService(): IdentityService {
  return {
    provisionBootstrapToken: async () => ({ ok: true, status: "provisioned" }),
    redeemBootstrapToken: async () => ({ ok: false }),
    authorizeSessionToken: async (sessionToken) =>
      sessionToken === GOOD_TOKEN
        ? { ok: true, session: ACTIVE_SESSION }
        : { ok: false, reason: "no-session" },
    logoutSession: async () => ({ ok: false, reason: "no-session" }),
  };
}

const FAKE_PROJECTS: ProjectsService = {
  createProject: () => {
    throw new Error("not exercised by these tests");
  },
  listProjects: async () => [],
  resumeProject: async () => null,
  getIntent: async () => null,
  amendIntent: () => {
    throw new Error("not exercised by these tests");
  },
};

// Authority is not exercised by these health/config tests; the real registry
// is cheap and keeps the projection honest, the service stays a stub.
const FAKE_AUTHORITY: AuthorityModule = {
  service: {
    createGrant: notExercised,
    revokeGrant: notExercised,
    executeOperation: notExercised,
    listProposals: async () => [],
    getProposalDetail: notExercised,
    confirmProposal: notExercised,
    rejectProposal: notExercised,
  } as unknown as AuthorityService,
  registry: createOperationRegistry(createInitialOperationDefinitions()),
};

function notExercised(): never {
  throw new Error("not exercised by these tests");
}

// The worker loop polls the engine; the fake answers "no work" so the loop
// idles for the lifetime of the test app.
const FAKE_JOBS: JobEngine = {
  createJob: () => {
    throw new Error("not exercised by these tests");
  },
  getJob: async () => null,
  getJobWithSteps: async () => null,
  listJobs: async () => [],
  listJobEvents: async () => [],
  claimNextStep: async () => null,
  executeClaimedStep: () => {
    throw new Error("not exercised by these tests");
  },
  heartbeatStep: async () => false,
  recoverExpiredLeases: async () => 0,
  cancelJob: () => {
    throw new Error("not exercised by these tests");
  },
};

// Conversations is not exercised by these health/config tests.
const FAKE_CONVERSATIONS: ConversationsService = {
  createConversation: notExercised,
  listConversations: notExercised,
  getConversation: notExercised,
  appendHumanMessage: notExercised,
  appendAgentMessage: notExercised,
  appendToolMessage: notExercised,
  listMessages: notExercised,
};

// Capability service is not exercised by these health/config tests.
const FAKE_CAPABILITIES: CapabilityService = {
  mint: notExercised,
  validate: notExercised,
};

// HumanInterface is not exercised by these health/config tests.
const FAKE_HUMAN_INTERFACE: HumanInterfaceService = {
  sendHumanInterfaceTurn: notExercised,
};

// S2 (PKG-209) modules — not exercised by these health/config tests.
const FAKE_ARTIFACTS: ArtifactsService = {
  createArtifact: notExercised,
  getArtifact: notExercised,
  listByProject: notExercised,
  verifyLineage: notExercised,
  isStale: notExercised,
};
const FAKE_PLANNER: PlannerService = {
  requestPlanning: notExercised,
  handlePlannerResult: notExercised,
};
const FAKE_TASKS: TasksService = {
  materializeSprintAndTasks: notExercised,
  getSprintBoard: notExercised,
};

function deps(overrides: Partial<AppDeps> = {}): AppDeps {
  return {
    environment: ENVIRONMENT,
    configResult: { ok: true, config: VALID_CONFIG },
    probes: {
      databaseReachable: async () => true,
      migrationStatus: async () => ({
        executed: ["0001_foundation"],
        pending: [],
      }),
    },
    onShutdown: [],
    modules: {
      database: createDatabase("postgres://unused"),
      identity: fakeIdentityService(),
      projects: FAKE_PROJECTS,
      authority: FAKE_AUTHORITY,
      jobs: FAKE_JOBS,
      conversations: FAKE_CONVERSATIONS,
      mcpCapabilities: FAKE_CAPABILITIES,
      humanInterface: FAKE_HUMAN_INTERFACE,
      artifacts: FAKE_ARTIFACTS,
      planner: FAKE_PLANNER,
      tasks: FAKE_TASKS,
      auth: {
        bootstrapToken: ENVIRONMENT.bootstrapToken,
        allowedOrigins: ENVIRONMENT.allowedOrigins,
        secureCookies: ENVIRONMENT.secureCookies,
        sessionTtlMs: ENVIRONMENT.sessionTtlMs,
        mcpSigningKey: ENVIRONMENT.mcpSigningKey,
        provisionRetryMs: 10,
      },
    },
    ...overrides,
  };
}

describe("GET /api/health/live", () => {
  it("answers live even with database down and invalid config", async () => {
    const { app, shutdown } = await buildApp(
      deps({
        configResult: { ok: false, issues: ["tier: invalid"] },
        probes: {
          databaseReachable: async () => false,
          migrationStatus: async () => {
            throw new Error("unreachable");
          },
        },
      }),
    );
    try {
      const res = await app.inject({ method: "GET", url: "/api/health/live" });
      expect(res.statusCode).toBe(200);
      expect(healthLiveResponseSchema.parse(res.json()).status).toBe("live");
    } finally {
      await shutdown();
    }
  });
});

describe("GET /api/health/ready", () => {
  it("answers ready when config, database and migrations are ok", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const res = await app.inject({ method: "GET", url: "/api/health/ready" });
      expect(res.statusCode).toBe(200);
      const body = healthReadyResponseSchema.parse(res.json());
      expect(body.checks).toEqual({
        config: "ok",
        database: "ok",
        migrations: "ok",
      });
    } finally {
      await shutdown();
    }
  });

  it("fails with a safe problem when the database is down", async () => {
    const { app, shutdown } = await buildApp(
      deps({
        probes: {
          databaseReachable: async () => false,
          migrationStatus: async () => {
            throw new Error("connection refused");
          },
        },
      }),
    );
    try {
      const res = await app.inject({ method: "GET", url: "/api/health/ready" });
      expect(res.statusCode).toBe(503);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      const body = problemDetailsSchema.parse(res.json());
      expect(body.type).toBe(PROBLEM_TYPES.databaseUnavailable);
      expect(body.checks?.database).toBe("failed");
      expect(JSON.stringify(body)).not.toContain("connection refused");
    } finally {
      await shutdown();
    }
  });

  it("fails with migrations-pending when a migration has not run", async () => {
    const { app, shutdown } = await buildApp(
      deps({
        probes: {
          databaseReachable: async () => true,
          migrationStatus: async () => ({
            executed: [],
            pending: ["0001_foundation"],
          }),
        },
      }),
    );
    try {
      const res = await app.inject({ method: "GET", url: "/api/health/ready" });
      expect(res.statusCode).toBe(503);
      const body = problemDetailsSchema.parse(res.json());
      expect(body.type).toBe(PROBLEM_TYPES.migrationsPending);
      expect(body.checks?.migrations).toBe("failed");
    } finally {
      await shutdown();
    }
  });

  it("fails with config-invalid and blocks readiness when config is invalid", async () => {
    const { app, shutdown } = await buildApp(
      deps({
        configResult: { ok: false, issues: ["tier: Invalid enum value"] },
      }),
    );
    try {
      const res = await app.inject({ method: "GET", url: "/api/health/ready" });
      expect(res.statusCode).toBe(503);
      const body = problemDetailsSchema.parse(res.json());
      expect(body.type).toBe(PROBLEM_TYPES.configInvalid);
      expect(body.checks?.config).toBe("failed");
    } finally {
      await shutdown();
    }
  });
});

describe("GET /api/config", () => {
  it("exposes the read-only redacted instance view to a live session", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/config",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().tier).toBe("TIER-2");
      expect(JSON.stringify(res.json())).not.toContain("postgres://");
    } finally {
      await shutdown();
    }
  });

  it("answers a problem when config is invalid", async () => {
    const { app, shutdown } = await buildApp(
      deps({
        configResult: { ok: false, issues: ["tier: Invalid enum value"] },
      }),
    );
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/config",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
      });
      expect(res.statusCode).toBe(503);
      expect(res.headers["content-type"]).toContain("application/problem+json");
    } finally {
      await shutdown();
    }
  });
});

describe("static frontend serving", () => {
  it("serves index.html at / and asset files with content type", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const index = await app.inject({ method: "GET", url: "/" });
      expect(index.statusCode).toBe(200);
      expect(index.headers["content-type"]).toContain("text/html");
      expect(index.body).toContain("sv-playbook");

      const asset = await app.inject({ method: "GET", url: "/assets/app.js" });
      expect(asset.statusCode).toBe(200);
      expect(asset.headers["content-type"]).toContain("javascript");
    } finally {
      await shutdown();
    }
  });

  it("falls back to index.html for SPA routes and blocks traversal", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const spa = await app.inject({ method: "GET", url: "/health" });
      expect(spa.statusCode).toBe(200);
      expect(spa.body).toContain("sv-playbook");

      const traversal = await app.inject({
        method: "GET",
        url: "/assets/..%2f..%2f..%2f..%2fpackage.json",
      });
      expect(traversal.body).not.toContain("@sv-playbook/backend");

      const collapsed = await app.inject({
        method: "GET",
        url: "/..%2f..%2fpackage.json",
      });
      expect(collapsed.body).not.toContain("@sv-playbook/backend");
    } finally {
      await shutdown();
    }
  });

  it("answers a problem for unknown /api routes", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const res = await app.inject({ method: "GET", url: "/api/nope" });
      expect(res.statusCode).toBe(404);
      expect(res.headers["content-type"]).toContain("application/problem+json");
      expect(problemDetailsSchema.parse(res.json()).type).toBe(
        PROBLEM_TYPES.notFound,
      );
    } finally {
      await shutdown();
    }
  });
});

describe("graceful shutdown", () => {
  it("closes HTTP, stops the worker loop and runs shutdown hooks", async () => {
    const stopped: string[] = [];
    const { app, shutdown } = await buildApp(
      deps({
        onShutdown: [
          async () => {
            stopped.push("db");
          },
        ],
      }),
    );
    await app.listen({ host: "127.0.0.1", port: 0 });
    const address = app.server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    expect(port).toBeGreaterThan(0);

    await shutdown();
    expect(stopped).toEqual(["db"]);

    const reachableAfter = await fetch(
      `http://127.0.0.1:${port}/api/health/live`,
    )
      .then(() => true)
      .catch(() => false);
    expect(reachableAfter).toBe(false);
  });
});
