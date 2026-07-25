import {
  AUTH_PROBLEM_TYPES,
  type AuthProblem,
} from "@sv-playbook/contracts/auth";
import {
  INTENT_CONFLICT_RECOVERY_HINT,
  PROJECTS_PROBLEM_TYPES,
  type IntentConflictProblem,
} from "@sv-playbook/contracts/projects";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { HumanSessionAuthorizer } from "../../identity/index.js";
import { SESSION_COOKIE_NAME } from "../../identity/index.js";
import type { ActiveSession } from "../../identity/index.js";
import {
  createInMemoryProjectsRepository,
  createInMemoryMutationRunner,
} from "../application/in-memory-projects-repository.js";
import { createProjectsService } from "../application/projects-service.js";
import { createProjectsPlugin } from "./projects-plugin.js";

// HTTP surface tests for the projects plugin (PKG-021) with in-memory
// adapters and a fake authorizer: status codes, problem bodies and the
// authority boundary (401/403/404/409/422 — contract §11). The real-Postgres
// AC evidence lives in the companion integration test.

const SESSION_ID = "22222222-2222-4222-8222-222222222222";
const GOOD_TOKEN = "good-session-token";
const ALLOWED_ORIGIN = "http://localhost:18080";

const activeSession: ActiveSession = {
  id: SESSION_ID,
  createdAt: new Date(Date.UTC(2026, 6, 25, 10)),
  expiresAt: new Date(Date.UTC(2026, 6, 25, 14)),
};

const authorizer: HumanSessionAuthorizer = {
  async authorizeSessionToken(token) {
    if (token === GOOD_TOKEN) {
      return { ok: true, session: activeSession };
    }
    return {
      ok: false,
      reason: token === undefined ? "no-session" : "session-expired",
    };
  },
};

function cookieHeader(token: string): string {
  return `${SESSION_COOKIE_NAME}=${token}`;
}

const INTENT_V1 = { goal: "Ship the S0 slice", context: "local-first" };

describe("projects plugin (http surface)", () => {
  let app: FastifyInstance;
  let service: ReturnType<typeof createProjectsService>;

  beforeEach(async () => {
    const repository = createInMemoryProjectsRepository();
    const { runner } = createInMemoryMutationRunner();
    service = createProjectsService({
      repository,
      runner,
      now: () => new Date(Date.UTC(2026, 6, 25, 12)),
      createId: () => "11111111-1111-4111-8111-111111111111",
    });
    app = Fastify({ logger: false });
    await app.register(
      createProjectsPlugin({
        service,
        authorizer,
        allowedOrigins: [ALLOWED_ORIGIN],
      }),
    );
  });

  afterEach(async () => {
    await app.close();
  });

  async function createProject() {
    const response = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: cookieHeader(GOOD_TOKEN), origin: ALLOWED_ORIGIN },
      payload: { name: "sv-playbook", intent: INTENT_V1 },
    });
    expect(response.statusCode).toBe(201);
    return response.json() as {
      project: { id: string; activeIntentVersion: number };
      intent: { digest: string };
    };
  }

  it("PKG-021-AC6: no cookie, forged or expired session -> 401 problem+json", async () => {
    for (const headers of [
      {},
      { cookie: cookieHeader("forged") },
      { cookie: "other=1" },
    ]) {
      const response = await app.inject({
        method: "GET",
        url: "/api/projects",
        headers,
      });
      expect(response.statusCode).toBe(401);
      expect(response.headers["content-type"]).toContain(
        "application/problem+json",
      );
      const problem = response.json() as AuthProblem;
      expect(problem.type).toBe(AUTH_PROBLEM_TYPES.unauthenticated);
    }
  });

  it("mutations from a disallowed Origin get 403 and change nothing", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers: {
        cookie: cookieHeader(GOOD_TOKEN),
        origin: "https://evil.example",
      },
      payload: { name: "sv-playbook", intent: INTENT_V1 },
    });
    expect(response.statusCode).toBe(403);
    expect(await service.listProjects()).toHaveLength(0);
  });

  it("creates a project (201) authored by the session and resumes it", async () => {
    const created = await createProject();
    expect(created.project.activeIntentVersion).toBe(1);
    expect(created.intent.digest).toMatch(/^[0-9a-f]{64}$/);

    const resumed = await app.inject({
      method: "GET",
      url: `/api/projects/${created.project.id}`,
      headers: { cookie: cookieHeader(GOOD_TOKEN) },
    });
    expect(resumed.statusCode).toBe(200);
    const body = resumed.json() as typeof created;
    expect(body.intent.digest).toBe(created.intent.digest);

    const intent = await app.inject({
      method: "GET",
      url: `/api/projects/${created.project.id}/intent`,
      headers: { cookie: cookieHeader(GOOD_TOKEN) },
    });
    expect(intent.statusCode).toBe(200);
  });

  it("invalid create body -> 422 typed problem", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/projects",
      headers: { cookie: cookieHeader(GOOD_TOKEN), origin: ALLOWED_ORIGIN },
      payload: { name: "", intent: INTENT_V1 },
    });
    expect(response.statusCode).toBe(422);
    const problem = response.json() as { type: string };
    expect(problem.type).toBe(PROJECTS_PROBLEM_TYPES.invalidRequest);
  });

  it("resume of an unknown project -> 404 typed problem", async () => {
    const response = await app.inject({
      method: "GET",
      url: "/api/projects/99999999-9999-4999-8999-999999999999",
      headers: { cookie: cookieHeader(GOOD_TOKEN) },
    });
    expect(response.statusCode).toBe(404);
    const problem = response.json() as { type: string };
    expect(problem.type).toBe(PROJECTS_PROBLEM_TYPES.projectNotFound);
  });

  it("amend without expectedVersion -> 422; happy path -> 201 previous+current", async () => {
    const created = await createProject();
    const missing = await app.inject({
      method: "POST",
      url: `/api/projects/${created.project.id}/intent/amendments`,
      headers: { cookie: cookieHeader(GOOD_TOKEN), origin: ALLOWED_ORIGIN },
      payload: { payload: INTENT_V1, reason: "r" },
    });
    expect(missing.statusCode).toBe(422);

    const amended = await app.inject({
      method: "POST",
      url: `/api/projects/${created.project.id}/intent/amendments`,
      headers: { cookie: cookieHeader(GOOD_TOKEN), origin: ALLOWED_ORIGIN },
      payload: {
        expectedVersion: 1,
        payload: { goal: "v2" },
        reason: "tighten scope",
      },
    });
    expect(amended.statusCode).toBe(201);
    const body = amended.json() as {
      previous: { version: number };
      current: { version: number; authorSessionId: string };
    };
    expect(body.previous.version).toBe(1);
    expect(body.current.version).toBe(2);
    expect(body.current.authorSessionId).toBe(SESSION_ID);
  });

  it("stale expectedVersion -> 409 with current version, digest, payload and hint", async () => {
    const created = await createProject();
    const response = await app.inject({
      method: "POST",
      url: `/api/projects/${created.project.id}/intent/amendments`,
      headers: { cookie: cookieHeader(GOOD_TOKEN), origin: ALLOWED_ORIGIN },
      payload: {
        expectedVersion: 7,
        payload: { goal: "v2" },
        reason: "tighten scope",
      },
    });
    expect(response.statusCode).toBe(409);
    expect(response.headers["content-type"]).toContain(
      "application/problem+json",
    );
    const problem = response.json() as IntentConflictProblem;
    expect(problem.type).toBe(PROJECTS_PROBLEM_TYPES.intentConflict);
    expect(problem.currentVersion).toBe(1);
    expect(problem.currentDigest).toBe(created.intent.digest);
    expect(problem.currentPayload).toEqual(INTENT_V1);
    expect(problem.recoveryHint).toBe(INTENT_CONFLICT_RECOVERY_HINT);
  });

  it("amend on an unknown project -> 404", async () => {
    const response = await app.inject({
      method: "POST",
      url: "/api/projects/99999999-9999-4999-8999-999999999999/intent/amendments",
      headers: { cookie: cookieHeader(GOOD_TOKEN), origin: ALLOWED_ORIGIN },
      payload: {
        expectedVersion: 1,
        payload: { goal: "v2" },
        reason: "r",
      },
    });
    expect(response.statusCode).toBe(404);
  });
});
