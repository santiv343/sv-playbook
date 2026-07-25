import { describe, expect, it, vi } from "vitest";
import fastify from "fastify";
import { z } from "zod";

import {
  createOperationRegistry,
  type OperationRegistry,
} from "../../authority/application/operation-registry.js";
import type {
  AuthorityService,
  ExecuteOperationResult,
} from "../../authority/application/authority-service.js";
import type { OperationDefinition } from "../../authority/domain/operation-definition.js";
import { createCapabilityService } from "../application/capability-service.js";
import { createMcpPlugin } from "./mcp-plugin.js";

describe("PKG-104: MCP plugin", () => {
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
  const secretKey = new TextEncoder().encode("test-secret-32-chars-long-for-hs256!");
  const capabilityService = createCapabilityService(secretKey);

  function createFakeAuthorityService(
    executeOperation?: AuthorityService["executeOperation"],
  ): AuthorityService {
    return {
      createGrant: async () => ({ ok: false } as never),
      revokeGrant: async () => ({ ok: false } as never),
      executeOperation:
        executeOperation ??
        (async () => ({
          ok: true,
          kind: "executed",
          output: { projects: [] },
        })),
      listProposals: async () => [],
      getProposalDetail: async () => ({ ok: false } as never),
      confirmProposal: async () => ({ ok: false } as never),
      rejectProposal: async () => ({ ok: false } as never),
    };
  }

  async function buildMcpApp(
    overrides?: {
      executeOperation?: AuthorityService["executeOperation"];
    },
  ) {
    const app = fastify();
    await app.register(
      createMcpPlugin({
        registry,
        authorityService: createFakeAuthorityService(overrides?.executeOperation),
        capabilityService,
      }),
    );
    await app.ready();
    return app;
  }

  async function mcpRequest(
    app: Awaited<ReturnType<typeof buildMcpApp>>,
    token: string | null,
    body: Record<string, unknown>,
  ) {
    const headers: Record<string, string> = {
      "content-type": "application/json",
    };
    if (token) {
      headers.authorization = `Bearer ${token}`;
    }
    return app.inject({
      method: "POST",
      url: "/mcp",
      headers,
      body,
    });
  }

  it("PKG-104-AC3: returns 403 without a capability", async () => {
    const app = await buildMcpApp();
    try {
      const res = await mcpRequest(app, null, {
        jsonrpc: "2.0",
        id: "1",
        method: "tools/list",
        params: {},
      });
      expect(res.statusCode).toBe(403);
      expect(res.headers["content-type"]).toContain("application/problem+json");
    } finally {
      await app.close();
    }
  });

  it("PKG-104-AC3: returns 403 with an expired capability", async () => {
    const app = await buildMcpApp();
    try {
      const expiredToken = await capabilityService.mint({
        role: "planner",
        projectId: "00000000-0000-0000-0000-000000000001",
        conversationId: "00000000-0000-0000-0000-000000000002",
        grantId: "00000000-0000-0000-0000-000000000003",
        grantVersion: 1,
        operationIds: ["projects.list"],
        expiresAt: new Date(Date.now() - 1000),
      });
      const res = await mcpRequest(app, expiredToken, {
        jsonrpc: "2.0",
        id: "1",
        method: "tools/list",
        params: {},
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("PKG-104-AC3: returns 403 with a forged capability", async () => {
    const app = await buildMcpApp();
    try {
      const res = await mcpRequest(app, "forged.token.here", {
        jsonrpc: "2.0",
        id: "1",
        method: "tools/list",
        params: {},
      });
      expect(res.statusCode).toBe(403);
    } finally {
      await app.close();
    }
  });

  it("PKG-104-AC1: tools/list returns tools", async () => {
    const app = await buildMcpApp();
    try {
      const token = await capabilityService.mint({
        role: "planner",
        projectId: "00000000-0000-0000-0000-000000000001",
        conversationId: "00000000-0000-0000-0000-000000000002",
        grantId: "00000000-0000-0000-0000-000000000003",
        grantVersion: 1,
        operationIds: ["projects.list", "projects.intent.amend"],
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const res = await mcpRequest(app, token, {
        jsonrpc: "2.0",
        id: "1",
        method: "tools/list",
        params: {},
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.jsonrpc).toBe("2.0");
      expect(body.result).toBeDefined();
      expect(body.result.tools).toHaveLength(2);
      const names = body.result.tools.map(
        (t: { name: string }) => t.name,
      );
      expect(names).toEqual(["projects.intent.amend", "projects.list"]);
    } finally {
      await app.close();
    }
  });

  it("PKG-104-AC2: tools/call on human-required creates a proposal", async () => {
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
        payload: {},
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
    const app = await buildMcpApp({ executeOperation });
    try {
      const token = await capabilityService.mint({
        role: "planner",
        projectId: "00000000-0000-0000-0000-000000000001",
        conversationId: "00000000-0000-0000-0000-000000000002",
        grantId: "00000000-0000-0000-0000-000000000003",
        grantVersion: 1,
        operationIds: ["projects.list", "projects.intent.amend"],
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const res = await mcpRequest(app, token, {
        jsonrpc: "2.0",
        id: "2",
        method: "tools/call",
        params: {
          name: "projects.intent.amend",
          arguments: {
            projectId: "00000000-0000-0000-0000-000000000001",
            expectedVersion: 1,
            payload: { title: "test" },
          },
        },
      });
      expect(res.statusCode).toBe(200);
      const body = res.json();
      expect(body.result.isError).toBe(false);
      expect(body.result.content[0].text).toContain("proposal");
    } finally {
      await app.close();
    }
  });

  it("PKG-104-AC4: tools/list scopes tools to capability operation IDs", async () => {
    const app = await buildMcpApp();
    try {
      const token = await capabilityService.mint({
        role: "planner",
        projectId: "00000000-0000-0000-0000-000000000001",
        conversationId: "00000000-0000-0000-0000-000000000002",
        grantId: "00000000-0000-0000-0000-000000000003",
        grantVersion: 1,
        operationIds: ["projects.list"],
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const res = await mcpRequest(app, token, {
        jsonrpc: "2.0",
        id: "1",
        method: "tools/list",
        params: {},
      });
      const body = res.json();
      expect(body.result.tools).toHaveLength(1);
      expect(body.result.tools[0].name).toBe("projects.list");
    } finally {
      await app.close();
    }
  });

  it("returns error for unsupported JSON-RPC method", async () => {
    const app = await buildMcpApp();
    try {
      const token = await capabilityService.mint({
        role: "planner",
        projectId: "00000000-0000-0000-0000-000000000001",
        conversationId: "00000000-0000-0000-0000-000000000002",
        grantId: "00000000-0000-0000-0000-000000000003",
        grantVersion: 1,
        operationIds: ["projects.list"],
        expiresAt: new Date(Date.now() + 3600_000),
      });
      const res = await mcpRequest(app, token, {
        jsonrpc: "2.0",
        id: "1",
        method: "resources/list",
        params: {},
      });
      const body = res.json();
      expect(body.error).toBeDefined();
      expect(body.error.code).toBe(-32601);
    } finally {
      await app.close();
    }
  });

  it("returns 200 OK for GET without auth (liveness)", async () => {
    const app = await buildMcpApp();
    try {
      const res = await app.inject({
        method: "GET",
        url: "/mcp",
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });
});
