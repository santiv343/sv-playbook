import { describe, expect, it } from "vitest";

import { loadEnvironment } from "./environment.js";

const BASE_ENV = {
  SVP_DATABASE_URL: "postgres://svp:svp@localhost:5432/svp",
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
});
