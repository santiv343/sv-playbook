import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type {
  AuthorityService,
  ExecuteOperationResult,
} from "../../authority/application/authority-service.js";
import type { OperationRegistry } from "../../authority/application/operation-registry.js";
import { createOperationRegistry } from "../../authority/application/operation-registry.js";
import type { OperationDefinition } from "../../authority/domain/operation-definition.js";
import { createMcpService } from "./mcp-service.js";
import type { CapabilityClaims } from "@sv-playbook/contracts/mcp";

describe("PKG-104: MCP service", () => {
  const definitions: OperationDefinition[] = [
    {
      id: "projects.list",
      summary: "Lists projects",
      authorityClass: "delegable",
      scopes: ["project:read"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: z.object({}).strict(),
      output: z.object({ projects: z.array(z.any()) }),
      problems: [],
    },
    {
      id: "projects.intent.amend",
      summary: "Amends intent",
      authorityClass: "human-required",
      scopes: ["project:intent"],
      executionMode: "sync",
      idempotency: "cas",
      eventType: "IntentAmended",
      receiptType: "human-proposal-receipt-v1",
      input: z.object({
        projectId: z.string().uuid(),
        expectedVersion: z.number().int().positive(),
        payload: z.any(),
      }),
      output: z.object({ version: z.number().int().positive() }),
      problems: [],
    },
  ];

  const registry = createOperationRegistry(definitions);

  function createFakeService(
    overrides?: Partial<AuthorityService>,
  ): AuthorityService {
    return {
      createGrant: async () => ({ ok: false } as never),
      revokeGrant: async () => ({ ok: false } as never),
      executeOperation: vi.fn(),
      listProposals: async () => [],
      getProposalDetail: async () => ({ ok: false } as never),
      confirmProposal: async () => ({ ok: false } as never),
      rejectProposal: async () => ({ ok: false } as never),
      ...overrides,
    };
  }

  const validClaims: CapabilityClaims = {
    sub: "planner",
    project_id: "00000000-0000-0000-0000-000000000001",
    conversation_id: "00000000-0000-0000-0000-000000000002",
    grant_id: "00000000-0000-0000-0000-000000000003",
    grant_version: 1,
    operation_ids: ["projects.list", "projects.intent.amend"],
    iat: Math.floor(Date.now() / 1000) - 100,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };

  it("PKG-104-AC1: calls executeOperation for a delegable operation", async () => {
    const executeOperation = vi.fn<
      Parameters<AuthorityService["executeOperation"]>,
      Promise<ExecuteOperationResult>
    >(async () => ({
      ok: true,
      kind: "executed",
      output: { projects: [] },
    }));

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});

    expect(result.isError).toBe(false);
    expect(result.content[0]).toMatchObject({ type: "text" });
    expect(executeOperation).toHaveBeenCalledWith({
      principal: {
        kind: "agent",
        role: "planner",
        projectId: validClaims.project_id,
        conversationId: validClaims.conversation_id,
        grantId: validClaims.grant_id,
      },
      operationId: "projects.list",
      input: {},
    });
  });

  it("PKG-104-AC2: human-required via MCP only creates a proposal", async () => {
    const executeOperation = vi.fn(async () => ({
      ok: true,
      kind: "proposal-created" as const,
      proposal: {
        id: "proposal-1",
        operationId: "projects.intent.amend",
        projectId: "00000000-0000-0000-0000-000000000001",
        conversationId: "00000000-0000-0000-0000-000000000002",
        grantId: "grant-1",
        grantVersion: 1,
        proposerRole: "planner",
        payload: { projectId: "...", expectedVersion: 1, payload: {} },
        digest: "a".repeat(64),
        expectedVersion: 1,
        status: "pending",
        createdAt: new Date(),
        expiresAt: new Date(Date.now() + 86400000),
        decidedAt: null,
        decidedBySessionId: null,
        decisionReason: null,
      },
    }));

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(
      validClaims,
      "projects.intent.amend",
      {
        projectId: "00000000-0000-0000-0000-000000000001",
        expectedVersion: 1,
        payload: { title: "New intent" },
      },
    );

    expect(result.isError).toBe(false);
    expect(result.content[0].text).toContain("proposal");
  });

  it("PKG-104-AC3: returns error for unknown operation", async () => {
    const service = createMcpService({
      registry,
      authorityService: createFakeService(),
    });

    const result = await service.callTool(validClaims, "unknown.op", {});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("unknown");
  });

  it("PKG-104-AC3: returns error for operation not in capability", async () => {
    const limitedClaims: CapabilityClaims = {
      ...validClaims,
      operation_ids: ["projects.list"],
    };

    const service = createMcpService({
      registry,
      authorityService: createFakeService(),
    });

    const result = await service.callTool(
      limitedClaims,
      "projects.intent.amend",
      {},
    );
    expect(result.isError).toBe(true);
  });

  it("PKG-104-AC3: propagates forbidden from executeOperation", async () => {
    const executeOperation = vi.fn(async () => ({
      ok: false,
      reason: "forbidden" as const,
      authorityClass: "system-only" as const,
    }));

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});
    expect(result.isError).toBe(true);
  });

  it("PKG-104-AC5: truncates large output", async () => {
    const executeOperation = vi.fn(async () => ({
      ok: true,
      kind: "executed" as const,
      output: { bigData: "x".repeat(200_000) },
    }));

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});
    expect(result.content[0].text.length).toBeLessThan(150_000);
  });

  it("PKG-104-AC5: redacts secrets from output", async () => {
    const executeOperation = vi.fn(async () => ({
      ok: true,
      kind: "executed" as const,
      output: {
        data: "some content",
        secretKey: "sk-abc123",
        dbUrl: "postgres://user:pass@localhost/db",
      },
    }));

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});
    expect(result.content[0].text).not.toContain("sk-abc123");
    expect(result.content[0].text).not.toContain("postgres://user:pass");
  });
});
