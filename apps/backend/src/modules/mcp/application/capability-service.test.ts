import { describe, expect, it } from "vitest";
import { createCapabilityService } from "./capability-service.js";
import type { CapabilityClaims } from "@sv-playbook/contracts/mcp";

describe("PKG-104: CapabilityService", () => {
  const key = new TextEncoder().encode("test-secret-32-chars-long-for-hs256!");
  const service = createCapabilityService(key);

  it("mints and validates a capability", async () => {
    const token = await service.mint({
      role: "planner",
      projectId: "00000000-0000-0000-0000-000000000001",
      conversationId: "00000000-0000-0000-0000-000000000002",
      grantId: "00000000-0000-0000-0000-000000000003",
      grantVersion: 1,
      operationIds: ["projects.list", "projects.intent.get"],
      expiresAt: new Date(Date.now() + 3600_000),
    });
    expect(typeof token).toBe("string");
    expect(token.split(".")).toHaveLength(3);

    const claims = await service.validate(token);
    expect(claims.sub).toBe("planner");
    expect(claims.project_id).toBe("00000000-0000-0000-0000-000000000001");
    expect(claims.operation_ids).toEqual(["projects.list", "projects.intent.get"]);
  });

  it("rejects an expired capability", async () => {
    const token = await service.mint({
      role: "planner",
      projectId: "00000000-0000-0000-0000-000000000001",
      conversationId: "00000000-0000-0000-0000-000000000002",
      grantId: "00000000-0000-0000-0000-000000000003",
      grantVersion: 1,
      operationIds: ["projects.list"],
      expiresAt: new Date(Date.now() - 1000),
    });
    await expect(service.validate(token)).rejects.toThrow();
  });

  it("rejects a tampered capability", async () => {
    const token = await service.mint({
      role: "planner",
      projectId: "00000000-0000-0000-0000-000000000001",
      conversationId: "00000000-0000-0000-0000-000000000002",
      grantId: "00000000-0000-0000-0000-000000000003",
      grantVersion: 1,
      operationIds: ["projects.list"],
      expiresAt: new Date(Date.now() + 3600_000),
    });
    const parts = token.split(".");
    parts[1] = parts[1].slice(0, -1) + "X"; // tamper the payload
    await expect(service.validate(parts.join("."))).rejects.toThrow();
  });

  it("rejects a capability signed with a different key", async () => {
    const otherKey = new TextEncoder().encode("other-secret-key-not-the-same-one!");
    const otherService = createCapabilityService(otherKey);
    const token = await otherService.mint({
      role: "implementer",
      projectId: "00000000-0000-0000-0000-000000000001",
      conversationId: "00000000-0000-0000-0000-000000000002",
      grantId: "00000000-0000-0000-0000-000000000003",
      grantVersion: 1,
      operationIds: ["projects.list"],
      expiresAt: new Date(Date.now() + 3600_000),
    });
    await expect(service.validate(token)).rejects.toThrow();
  });
});
