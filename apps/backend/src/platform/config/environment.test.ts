import { describe, expect, it } from "vitest";

import { loadEnvironment } from "./environment.js";

const BASE_ENV = {
  SVP_DATABASE_URL: "postgres://svp:svp@localhost:5432/svp",
  SVP_BOOTSTRAP_TOKEN: "bootstrap-token-with-at-least-32-characters",
  SVP_ALLOWED_ORIGINS: "http://localhost:18080,http://localhost:5173",
};

describe("loadEnvironment", () => {
  it("requires SVP_DATABASE_URL", () => {
    const result = loadEnvironment({});
    expect(result.ok).toBe(false);
  });

  it("applies declared defaults exactly once", () => {
    const result = loadEnvironment(BASE_ENV);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.environment.host).toBe("0.0.0.0");
    expect(result.environment.port).toBe(8080);
    expect(result.environment.configPath).toBe("config/instance.json");
    expect(result.environment.frontendDistPath).toBe("apps/frontend/dist");
  });

  it("honours explicit overrides", () => {
    const result = loadEnvironment({
      ...BASE_ENV,
      SVP_PORT: "9090",
      SVP_HOST: "127.0.0.1",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.environment.port).toBe(9090);
    expect(result.environment.host).toBe("127.0.0.1");
  });

  it("rejects a non-numeric port", () => {
    expect(loadEnvironment({ ...BASE_ENV, SVP_PORT: "abc" }).ok).toBe(false);
  });

  it("never exposes the database URL in the error view", () => {
    const result = loadEnvironment({ SVP_DATABASE_URL: 123 as never });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(JSON.stringify(result.issues)).not.toContain("postgres://");
  });

  it("requires the bootstrap token secret reference (PKG-029)", () => {
    const withoutToken = Object.fromEntries(
      Object.entries(BASE_ENV).filter(([key]) => key !== "SVP_BOOTSTRAP_TOKEN"),
    );
    const result = loadEnvironment(withoutToken);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The issue names the variable, never a token value.
    expect(result.issues.join(" ")).toContain("SVP_BOOTSTRAP_TOKEN");
  });

  it("rejects a weak bootstrap token without echoing it", () => {
    const result = loadEnvironment({
      ...BASE_ENV,
      SVP_BOOTSTRAP_TOKEN: "weak",
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(JSON.stringify(result.issues)).not.toContain("weak");
  });

  it("requires allowed origins and parses them as a list", () => {
    const result = loadEnvironment(BASE_ENV);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.environment.allowedOrigins).toEqual([
      "http://localhost:18080",
      "http://localhost:5173",
    ]);
    const withoutOrigins = Object.fromEntries(
      Object.entries(BASE_ENV).filter(([key]) => key !== "SVP_ALLOWED_ORIGINS"),
    );
    expect(loadEnvironment(withoutOrigins).ok).toBe(false);
  });

  it("applies auth wiring defaults exactly once (PKG-029)", () => {
    const result = loadEnvironment(BASE_ENV);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.environment.secureCookies).toBe(false);
    expect(result.environment.sessionTtlMs).toBe(86_400_000);
  });

  it("honours explicit auth wiring overrides", () => {
    const result = loadEnvironment({
      ...BASE_ENV,
      SVP_SECURE_COOKIES: "true",
      SVP_SESSION_TTL_MS: "3600000",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.environment.secureCookies).toBe(true);
    expect(result.environment.sessionTtlMs).toBe(3_600_000);
  });

  it("applies the MCP signing key default (PKG-109)", () => {
    const result = loadEnvironment(BASE_ENV);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.environment.mcpSigningKey).toBe(
      "dev-signing-key-not-for-production",
    );
  });

  it("honours an explicit MCP signing key override (PKG-109)", () => {
    const result = loadEnvironment({
      ...BASE_ENV,
      SVP_MCP_SIGNING_KEY: "custom-key-for-tests",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.environment.mcpSigningKey).toBe("custom-key-for-tests");
  });

  it("never exposes the bootstrap token in the error view", () => {
    const result = loadEnvironment({
      ...BASE_ENV,
      SVP_ALLOWED_ORIGINS: 123 as never,
    });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(JSON.stringify(result.issues)).not.toContain(
      "bootstrap-token-with-at-least-32-characters",
    );
  });
});
