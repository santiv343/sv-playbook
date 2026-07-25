import { Writable } from "node:stream";

import {
  AUTH_PROBLEM_TYPES,
  authProblemSchema,
  bootstrapResponseSchema,
  logoutResponseSchema,
  sessionInfoSchema,
} from "@sv-playbook/contracts/auth";
import Fastify, { type FastifyInstance } from "fastify";
import { describe, expect, it } from "vitest";

import { createIdentityService } from "../application/identity-service.js";
import { createInMemoryIdentityRepository } from "../application/in-memory-identity-repository.js";
import {
  createAuthPlugin,
  SESSION_COOKIE_NAME,
} from "./auth-plugin.js";

// HTTP semantics of the auth plugin (PKG-020), without Postgres: cookie
// attributes, Origin validation, typed problem bodies, and the guarantee
// that no token ever appears in a response body or in logs.

const BOOTSTRAP_TOKEN = "bootstrap-token-with-enough-entropy-0123456789";
const ALLOWED_ORIGIN = "http://localhost:18080";

interface Harness {
  app: FastifyInstance;
  logs: () => string;
}

async function createHarness(options?: {
  secureCookies?: boolean;
  sessionTtlMs?: number;
}): Promise<Harness> {
  let logBuffer = "";
  const logStream = new Writable({
    write(chunk, _encoding, callback) {
      logBuffer += chunk.toString();
      callback();
    },
  });
  const app = Fastify({
    logger: { level: "info", stream: logStream },
  });
  const service = createIdentityService({
    repository: createInMemoryIdentityRepository(),
    now: () => new Date(),
    sessionTtlMs: options?.sessionTtlMs ?? 3_600_000,
  });
  await service.provisionBootstrapToken(BOOTSTRAP_TOKEN);
  await app.register(
    createAuthPlugin({
      service,
      allowedOrigins: [ALLOWED_ORIGIN],
      secureCookies: options?.secureCookies ?? false,
    }),
  );
  return { app, logs: () => logBuffer };
}

function extractSessionCookie(setCookie: string | string[] | undefined): {
  attributes: string;
  token: string;
} {
  const header = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  expect(header).toBeDefined();
  const [pair] = header!.split(";");
  const [name, token] = pair!.split("=");
  expect(name).toBe(SESSION_COOKIE_NAME);
  return { attributes: header!, token: token! };
}

describe("POST /api/auth/bootstrap", () => {
  it("redeems a valid token: 201, session body, HttpOnly SameSite=Strict cookie", async () => {
    const { app } = await createHarness();
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(response.statusCode).toBe(201);
    const body = bootstrapResponseSchema.parse(response.json());
    expect(body.session.status).toBe("active");

    const cookie = extractSessionCookie(response.headers["set-cookie"]);
    expect(cookie.attributes).toContain("HttpOnly");
    expect(cookie.attributes).toContain("SameSite=Strict");
    expect(cookie.attributes).toContain("Path=/");
    expect(cookie.attributes).toMatch(/Max-Age=\d+/);
    expect(cookie.attributes).not.toContain("Secure");

    // The session token never appears in the response body.
    expect(response.body).not.toContain(cookie.token);
  });

  it("marks the cookie Secure when the environment requires it", async () => {
    const { app } = await createHarness({ secureCookies: true });
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(response.statusCode).toBe(201);
    const cookie = extractSessionCookie(response.headers["set-cookie"]);
    expect(cookie.attributes).toContain("Secure");
  });

  it("rejects a replayed or wrong token with 401 and no cookie (AC2)", async () => {
    const { app } = await createHarness();
    const wrong = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: "wrong-token-with-enough-entropy-000000000000" },
    });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.headers["content-type"]).toContain(
      "application/problem+json",
    );
    expect(wrong.headers["set-cookie"]).toBeUndefined();
    const wrongProblem = authProblemSchema.parse(wrong.json());
    expect(wrongProblem.type).toBe(AUTH_PROBLEM_TYPES.unauthenticated);
    expect(wrongProblem.reason).toBe("invalid-bootstrap-token");

    await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    const replay = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(replay.statusCode).toBe(401);
    expect(replay.headers["set-cookie"]).toBeUndefined();
    // Same body for wrong and replayed tokens (modulo the timestamp): no
    // oracle about whether the token ever existed or was already consumed.
    expect({ ...replay.json(), observedAt: null }).toEqual({
      ...wrong.json(),
      observedAt: null,
    });
  });

  it("blocks a disallowed Origin with 403 (AC4)", async () => {
    const { app } = await createHarness();
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: "https://evil.example" },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(response.statusCode).toBe(403);
    const problem = authProblemSchema.parse(response.json());
    expect(problem.type).toBe(AUTH_PROBLEM_TYPES.invalidOrigin);
    expect(problem.reason).toBe("invalid-origin");
    expect(response.headers["set-cookie"]).toBeUndefined();

    // The token stays unconsumed after a blocked mutation.
    const retry = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(retry.statusCode).toBe(201);
  });

  it("rejects a malformed body with 422", async () => {
    const { app } = await createHarness();
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: "" },
    });
    expect(response.statusCode).toBe(422);
    const problem = authProblemSchema.parse(response.json());
    expect(problem.type).toBe(AUTH_PROBLEM_TYPES.invalidRequest);
    expect(problem.reason).toBe("invalid-request");
  });

  it("never logs the bootstrap token or the session token (AC2)", async () => {
    const { app, logs } = await createHarness();
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(response.statusCode).toBe(201);
    const cookie = extractSessionCookie(response.headers["set-cookie"]);
    await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(logs()).not.toContain(BOOTSTRAP_TOKEN);
    expect(logs()).not.toContain(cookie.token);
  });
});

describe("GET /api/auth/session", () => {
  async function bootstrap(app: FastifyInstance): Promise<string> {
    const response = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    expect(response.statusCode).toBe(201);
    return extractSessionCookie(response.headers["set-cookie"]).attributes;
  }

  it("returns 401 with no-session when the cookie is absent (AC3)", async () => {
    const { app } = await createHarness();
    const response = await app.inject({
      method: "GET",
      url: "/api/auth/session",
    });
    expect(response.statusCode).toBe(401);
    const problem = authProblemSchema.parse(response.json());
    expect(problem.type).toBe(AUTH_PROBLEM_TYPES.unauthenticated);
    expect(problem.reason).toBe("no-session");
  });

  it("returns the active session for a valid cookie", async () => {
    const { app } = await createHarness();
    const cookie = await bootstrap(app);
    const response = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(200);
    const session = sessionInfoSchema.parse(response.json());
    expect(session.status).toBe("active");
    expect(response.body).not.toContain(
      extractSessionCookie(cookie).token,
    );
  });

  it("returns 401 session-expired for an expired cookie (AC3)", async () => {
    const { app } = await createHarness({ sessionTtlMs: 1 });
    const cookie = await bootstrap(app);
    await new Promise((resolve) => setTimeout(resolve, 10));
    const response = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(401);
    expect(authProblemSchema.parse(response.json()).reason).toBe(
      "session-expired",
    );
  });

  it("returns 401 session-expired for a revoked cookie (AC3)", async () => {
    const { app } = await createHarness();
    const cookie = await bootstrap(app);
    await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { origin: ALLOWED_ORIGIN, cookie },
    });
    const response = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie },
    });
    expect(response.statusCode).toBe(401);
    expect(authProblemSchema.parse(response.json()).reason).toBe(
      "session-expired",
    );
  });
});

describe("POST /api/auth/logout", () => {
  it("revokes the session and clears the cookie (AC5)", async () => {
    const { app } = await createHarness();
    const bootstrapped = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    const cookie = extractSessionCookie(
      bootstrapped.headers["set-cookie"],
    ).attributes;

    const response = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { origin: ALLOWED_ORIGIN, cookie },
    });
    expect(response.statusCode).toBe(200);
    expect(logoutResponseSchema.parse(response.json())).toEqual({
      status: "revoked",
    });
    const cleared = response.headers["set-cookie"];
    expect(String(cleared)).toContain(`${SESSION_COOKIE_NAME}=`);
    expect(String(cleared)).toMatch(/Max-Age=0/);
  });

  it("requires a session and a valid Origin", async () => {
    const { app } = await createHarness();
    const noSession = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { origin: ALLOWED_ORIGIN },
    });
    expect(noSession.statusCode).toBe(401);

    const bootstrapped = await app.inject({
      method: "POST",
      url: "/api/auth/bootstrap",
      headers: { origin: ALLOWED_ORIGIN },
      payload: { token: BOOTSTRAP_TOKEN },
    });
    const cookie = extractSessionCookie(
      bootstrapped.headers["set-cookie"],
    ).attributes;
    const badOrigin = await app.inject({
      method: "POST",
      url: "/api/auth/logout",
      headers: { origin: "https://evil.example", cookie },
    });
    expect(badOrigin.statusCode).toBe(403);
    expect(authProblemSchema.parse(badOrigin.json()).reason).toBe(
      "invalid-origin",
    );

    // The session survives the blocked mutation.
    const stillActive = await app.inject({
      method: "GET",
      url: "/api/auth/session",
      headers: { cookie },
    });
    expect(stillActive.statusCode).toBe(200);
  });
});
