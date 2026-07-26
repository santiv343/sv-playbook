import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import {
  buildApp,
  type AppDeps,
  type AuthWiring,
  type AuthorityModule,
} from "./app.js";
import {
  createInitialOperationDefinitions,
  createOperationRegistry,
  type AuthorityService,
} from "./modules/authority/index.js";
import type { ArtifactsService } from "./modules/artifacts/index.js";
import type { ConversationsService } from "./modules/conversations/index.js";
import type { HumanInterfaceService } from "./modules/human-interface/index.js";
import type { ActiveSession } from "./modules/identity/domain/session.js";
import type { IdentityService } from "./modules/identity/index.js";
import type { JobEngine } from "./modules/jobs/index.js";
import type { CapabilityService } from "./modules/mcp/index.js";
import type { PlannerService } from "./modules/planning/planner/index.js";
import type { TasksService } from "./modules/tasks/index.js";
import type {
  ProjectsService,
  ProjectWithIntent,
} from "./modules/projects/index.js";
import type { Environment } from "./platform/config/environment.js";
import type { InstanceConfig } from "./platform/config/instance.js";
import { createDatabase } from "./platform/postgres/connection.js";

// Composition-root tests (PKG-029): the S0 slice registers the auth,
// projects and event-stream plugins on the production app and every S0
// route requires a human session except the health surface and the
// bootstrap exchange itself (AC5). These tests use fake services; the
// Postgres-backed wiring is proven in app.composition.integration.test.ts.

const ENVIRONMENT: Environment = Object.freeze({
  databaseUrl: "postgres://unused",
  host: "127.0.0.1",
  port: 8080,
  configPath: "unused",
  frontendDistPath: fileURLToPath(
    new URL("./platform/http/fixtures/frontend-build", import.meta.url),
  ),
  bootstrapToken: "unit-test-bootstrap-token-32-chars-xx",
  allowedOrigins: ["http://localhost:18080"],
  secureCookies: false,
  sessionTtlMs: 86_400_000,
  mcpSigningKey: "test-signing-key",
});

const VALID_CONFIG: InstanceConfig = {
  schemaVersion: 1,
  tier: "TIER-2",
  delivery: { maxConcurrent: 1, maxAttempts: 3 },
  agent: { noObservableProgressSeconds: 600 },
  integration: { strategy: "fast-forward-only" },
};

const GOOD_TOKEN = "good-session-token";
const BOOTSTRAP_TOKEN = "unit-test-bootstrap-token-32-chars-xx";

const ACTIVE_SESSION: ActiveSession = {
  id: "session-1",
  createdAt: new Date("2026-07-25T00:00:00.000Z"),
  expiresAt: new Date("2026-07-26T00:00:00.000Z"),
};

function fakeIdentityService(): IdentityService {
  return {
    provisionBootstrapToken: async () => ({ ok: true, status: "provisioned" }),
    redeemBootstrapToken: async (token) =>
      token === BOOTSTRAP_TOKEN
        ? { ok: true, sessionToken: GOOD_TOKEN, session: ACTIVE_SESSION }
        : { ok: false },
    authorizeSessionToken: async (sessionToken) =>
      sessionToken === GOOD_TOKEN
        ? { ok: true, session: ACTIVE_SESSION }
        : { ok: false, reason: "no-session" },
    logoutSession: async (sessionToken) =>
      sessionToken === GOOD_TOKEN
        ? { ok: true }
        : { ok: false, reason: "no-session" },
  };
}

const CREATED: ProjectWithIntent = {
  project: {
    id: "project-1",
    name: "demo",
    createdAt: new Date("2026-07-25T00:00:00.000Z"),
    activeIntentVersion: 1,
  },
  intent: {
    projectId: "project-1",
    version: 1,
    parentVersion: null,
    authorSessionId: "session-1",
    digest: "a".repeat(64),
    reason: "Project created",
    payload: { goal: "ship" },
    createdAt: new Date("2026-07-25T00:00:00.000Z"),
  },
};

function fakeProjectsService(): ProjectsService {
  return {
    createProject: async () => CREATED,
    listProjects: async () => [],
    resumeProject: async () => CREATED,
    getIntent: async () => CREATED.intent,
    amendIntent: async () => ({
      ok: true,
      previous: CREATED.intent,
      current: { ...CREATED.intent, version: 2, parentVersion: 1 },
    }),
  };
}

const AUTH: AuthWiring = {
  bootstrapToken: BOOTSTRAP_TOKEN,
  allowedOrigins: ["http://localhost:18080"],
  secureCookies: false,
  sessionTtlMs: 86_400_000,
  mcpSigningKey: "test-signing-key",
  provisionRetryMs: 10,
};

// PKG-100: the real registry (cheap, keeps the projection honest) with a
// stub service — proposal behavior is covered by the authority module's own
// tests against real Postgres.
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

// Conversations stub for composition tests — returns empty/safe defaults.
const FAKE_CONVERSATIONS: ConversationsService = {
  createConversation: notExercised,
  listConversations: async () => [],
  getConversation: async () => null,
  appendHumanMessage: notExercised,
  appendAgentMessage: notExercised,
  appendToolMessage: notExercised,
  listMessages: async () => null,
};

// Capability service is not exercised by these composition tests.
const FAKE_CAPABILITIES: CapabilityService = {
  mint: notExercised,
  validate: notExercised,
};

// HumanInterface is not exercised by these composition tests.
const FAKE_HUMAN_INTERFACE: HumanInterfaceService = {
  sendHumanInterfaceTurn: notExercised,
};

// S2 (PKG-209) modules — not exercised by these composition tests.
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
      // Never connects: every path exercised here is answered before any
      // database access (401s) or uses a fake service.
      database: createDatabase("postgres://unused"),
      identity: fakeIdentityService(),
      projects: fakeProjectsService(),
      authority: FAKE_AUTHORITY,
      jobs: FAKE_JOBS,
      conversations: FAKE_CONVERSATIONS,
      mcpCapabilities: FAKE_CAPABILITIES,
      humanInterface: FAKE_HUMAN_INTERFACE,
      artifacts: FAKE_ARTIFACTS,
      planner: FAKE_PLANNER,
      tasks: FAKE_TASKS,
      auth: AUTH,
    },
    ...overrides,
  };
}

describe("S0 route registration (PKG-029)", () => {
  it("runs the anonymous bootstrap exchange and sets the session cookie", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const res = await app.inject({
        method: "POST",
        url: "/api/auth/bootstrap",
        payload: { token: BOOTSTRAP_TOKEN },
      });
      expect(res.statusCode).toBe(201);
      expect(res.headers["set-cookie"]).toContain("svp_session=");
      expect(res.headers["set-cookie"]).toContain("HttpOnly");
    } finally {
      await shutdown();
    }
  });

  it("serves project reads and mutations to a live session", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const list = await app.inject({
        method: "GET",
        url: "/api/projects",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
      });
      expect(list.statusCode).toBe(200);

      const create = await app.inject({
        method: "POST",
        url: "/api/projects",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
        payload: { name: "demo", intent: { goal: "ship" } },
      });
      expect(create.statusCode).toBe(201);
    } finally {
      await shutdown();
    }
  });

  it("PKG-100: serves the operations projection and the proposal inbox to a live session", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const operations = await app.inject({
        method: "GET",
        url: "/api/operations",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
      });
      expect(operations.statusCode).toBe(200);
      expect(
        operations.json().operations.map((o: { id: string }) => o.id),
      ).toEqual([
        "projects.intent.amend",
        "projects.intent.get",
        "projects.list",
        "projects.resume",
      ]);

      const inbox = await app.inject({
        method: "GET",
        url: "/api/human-proposals",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
      });
      expect(inbox.statusCode).toBe(200);
      expect(inbox.json().proposals).toEqual([]);
    } finally {
      await shutdown();
    }
  });

  it("PKG-102: serves conversations routes to a live session", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const list = await app.inject({
        method: "GET",
        url: "/api/projects/project-1/conversations",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
      });
      expect(list.statusCode).toBe(200);
    } finally {
      await shutdown();
    }
  });

  it("PKG-104: MCP GET /mcp serves liveness anonymously", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const res = await app.inject({ method: "GET", url: "/mcp" });
      expect(res.statusCode).toBe(200);
      expect(res.json().status).toBe("mcp-ready");
    } finally {
      await shutdown();
    }
  });
});

describe("PKG-029-AC5: no S0 route works without a human session except health", () => {
  // method, url, and whether a body is needed to reach the auth check.
  const PROTECTED_ROUTES: Array<[string, string]> = [
    ["GET", "/api/auth/session"],
    ["POST", "/api/auth/logout"],
    ["GET", "/api/projects"],
    ["POST", "/api/projects"],
    ["GET", "/api/projects/project-1"],
    ["GET", "/api/projects/project-1/intent"],
    ["POST", "/api/projects/project-1/intent/amendments"],
    ["GET", "/api/jobs"],
    ["GET", "/api/jobs/11111111-1111-4111-8111-111111111111"],
    ["GET", "/api/jobs/11111111-1111-4111-8111-111111111111/events"],
    // PKG-102: conversations routes
    ["GET", "/api/projects/project-1/conversations"],
    ["GET", "/api/projects/project-1/conversations/conv-1"],
    ["GET", "/api/projects/project-1/conversations/conv-1/messages"],
    ["GET", "/api/events"],
    ["GET", "/api/config"],
    ["GET", "/api/operations"],
    ["GET", "/api/human-proposals"],
    ["GET", "/api/human-proposals/proposal-1"],
    ["POST", "/api/human-proposals/proposal-1/confirm"],
    ["POST", "/api/human-proposals/proposal-1/reject"],
  ];

  it("every protected route answers 401 problem+json without a cookie", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      for (const [method, url] of PROTECTED_ROUTES) {
        const res = await app.inject({ method, url } as never);
        expect(`${method} ${url} -> ${res.statusCode}`).toBe(
          `${method} ${url} -> 401`,
        );
        expect(res.headers["content-type"]).toContain(
          "application/problem+json",
        );
      }
    } finally {
      await shutdown();
    }
  });

  it("every protected route answers 401 with a forged cookie", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      for (const [method, url] of PROTECTED_ROUTES) {
        const res = await app.inject({
          method,
          url,
          headers: { cookie: "svp_session=forged-token" },
        } as never);
        expect(`${method} ${url} -> ${res.statusCode}`).toBe(
          `${method} ${url} -> 401`,
        );
      }
    } finally {
      await shutdown();
    }
  });

  it("health live and ready stay anonymous (contract §5 liveness + compose healthcheck)", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const live = await app.inject({ method: "GET", url: "/api/health/live" });
      expect(live.statusCode).toBe(200);
      const ready = await app.inject({
        method: "GET",
        url: "/api/health/ready",
      });
      expect(ready.statusCode).toBe(200);
    } finally {
      await shutdown();
    }
  });

  it("/api/config serves the redacted view to a live session", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const res = await app.inject({
        method: "GET",
        url: "/api/config",
        headers: { cookie: `svp_session=${GOOD_TOKEN}` },
      });
      expect(res.statusCode).toBe(200);
      expect(res.json().tier).toBe("TIER-2");
    } finally {
      await shutdown();
    }
  });
});
