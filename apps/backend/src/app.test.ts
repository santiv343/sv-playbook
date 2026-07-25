import { fileURLToPath } from "node:url";

import {
  healthLiveResponseSchema,
  healthReadyResponseSchema,
  PROBLEM_TYPES,
  problemDetailsSchema,
} from "@sv-playbook/contracts/health";
import { describe, expect, it } from "vitest";

import { buildApp, type AppDeps } from "./app.js";
import type { Environment } from "./platform/config/environment.js";
import type { InstanceConfig } from "./platform/config/instance.js";

const ENVIRONMENT: Environment = Object.freeze({
  databaseUrl: "postgres://unused",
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
  it("exposes the read-only redacted instance view", async () => {
    const { app, shutdown } = await buildApp(deps());
    try {
      const res = await app.inject({ method: "GET", url: "/api/config" });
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
      const res = await app.inject({ method: "GET", url: "/api/config" });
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
  it("closes HTTP, stops the worker placeholder and runs shutdown hooks", async () => {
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
