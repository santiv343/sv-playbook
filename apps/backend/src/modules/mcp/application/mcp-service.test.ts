import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type {
  AuthorityService,
  ExecuteOperationResult,
} from "../../authority/application/authority-service.js";
import { createOperationRegistry } from "../../authority/application/operation-registry.js";
import type { OperationDefinition } from "../../authority/domain/operation-definition.js";
import { createMcpService } from "./mcp-service.js";
import type { CapabilityClaims } from "@sv-playbook/contracts/mcp";

const UUID = {
  project: "550e8400-e29b-41d4-a716-446655440000",
  conversation: "550e8400-e29b-41d4-a716-446655440001",
  grant: "550e8400-e29b-41d4-a716-446655440002",
};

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
      createGrant: async () => ({ ok: false }) as never,
      revokeGrant: async () => ({ ok: false }) as never,
      executeOperation: vi.fn(),
      listProposals: async () => [],
      getProposalDetail: async () => ({ ok: false }) as never,
      confirmProposal: async () => ({ ok: false }) as never,
      rejectProposal: async () => ({ ok: false }) as never,
      ...overrides,
    };
  }

  const validClaims: CapabilityClaims = {
    sub: "planner",
    project_id: UUID.project,
    conversation_id: UUID.conversation,
    grant_id: UUID.grant,
    grant_version: 1,
    operation_ids: ["projects.list", "projects.intent.amend"],
    iat: Math.floor(Date.now() / 1000) - 100,
    exp: Math.floor(Date.now() / 1000) + 3600,
  };

  it("PKG-104-AC1: calls executeOperation for a delegable operation", async () => {
    const executeOperation = vi.fn(
      async (): Promise<ExecuteOperationResult> => ({
        ok: true,
        kind: "executed",
        output: { projects: [] },
      }),
    );

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});

    expect(result.isError).toBe(false);
    expect(result.content[0]!).toMatchObject({ type: "text" });
    expect(executeOperation).toHaveBeenCalledWith({
      principal: {
        kind: "agent",
        role: "planner",
        projectId: UUID.project,
        conversationId: UUID.conversation,
        grantId: UUID.grant,
      },
      operationId: "projects.list",
      input: {},
    });
  });

  it("PKG-104-AC2: human-required via MCP only creates a proposal", async () => {
    const executeOperation = vi.fn(
      async (): Promise<ExecuteOperationResult> => ({
        ok: true,
        kind: "proposal-created",
        proposal: {
          id: "proposal-1",
          operationId: "projects.intent.amend",
          projectId: UUID.project,
          conversationId: UUID.conversation,
          grantId: "grant-1",
          grantVersion: 1,
          proposerRole: "planner",
          payload: { projectId: UUID.project, expectedVersion: 1, payload: {} },
          digest:
            "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
          expectedVersion: 1,
          status: "pending",
          createdAt: new Date(),
          expiresAt: new Date(Date.now() + 86400000),
          decidedAt: null,
          decidedBySessionId: null,
          decisionReason: null,
        },
      }),
    );

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(
      validClaims,
      "projects.intent.amend",
      {
        projectId: UUID.project,
        expectedVersion: 1,
        payload: { title: "New intent" },
      },
    );

    expect(result.isError).toBe(false);
    expect(result.content[0]!.text).toContain("proposal-created");
  });

  it("PKG-104-AC3: returns error for unknown operation", async () => {
    const service = createMcpService({
      registry,
      authorityService: createFakeService(),
    });

    const result = await service.callTool(validClaims, "unknown.op", {});
    expect(result.isError).toBe(true);
    expect(result.content[0]!.text).toContain("unknown");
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
    const executeOperation = vi.fn(
      async (): Promise<ExecuteOperationResult> => ({
        ok: false,
        reason: "forbidden",
        authorityClass: "system-only",
      }),
    );

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});
    expect(result.isError).toBe(true);
  });

  it("PKG-104-AC5: truncates large output", async () => {
    const executeOperation = vi.fn(
      async (): Promise<ExecuteOperationResult> => ({
        ok: true,
        kind: "executed",
        output: { bigData: "x".repeat(200_000) },
      }),
    );

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});
    expect(result.content[0]!.text.length).toBeLessThan(150_000);
  });

  it("PKG-104-AC5: redacts secrets from output", async () => {
    const executeOperation = vi.fn(
      async (): Promise<ExecuteOperationResult> => ({
        ok: true,
        kind: "executed",
        output: {
          data: "some content",
          apiKey: "sk-abc123",
          dbUrl: "postgres://user:pass@localhost/db",
        },
      }),
    );

    const service = createMcpService({
      registry,
      authorityService: createFakeService({ executeOperation }),
    });

    const result = await service.callTool(validClaims, "projects.list", {});
    const text = result.content[0]!.text;
    expect(text).not.toContain("sk-abc123");
    expect(text).not.toContain("user:pass");
  });
});
