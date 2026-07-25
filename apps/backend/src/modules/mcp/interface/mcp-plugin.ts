import type { FastifyPluginAsync } from "fastify";

import { MCP_PROBLEM_TYPES } from "@sv-playbook/contracts/mcp";

import type { AuthorityService } from "../../authority/application/authority-service.js";
import type { OperationRegistry } from "../../authority/application/operation-registry.js";
import { sendProblem } from "../../../platform/http/problem.js";
import type { CapabilityService } from "../application/capability-service.js";
import { createMcpService } from "../application/mcp-service.js";

// MCP Streamable HTTP plugin (PKG-104, contract §11/§15). Self-contained
// Fastify plugin: registers POST /mcp (JSON-RPC 2.0) and GET /mcp (liveness).
// The integration package registers this on the app; this file never touches
// global routes or composition roots.
//
// Auth: the agent presents a signed bearer capability in the Authorization
// header (contract §5). Only liveness (GET) is anonymous.
//
// Error format: application/problem+json for auth failures (contract §11:
// 403), JSON-RPC error objects for tool-level errors.

export interface McpPluginDeps {
  readonly registry: OperationRegistry;
  readonly authorityService: AuthorityService;
  readonly capabilityService: CapabilityService;
}

export function createMcpPlugin(deps: McpPluginDeps): FastifyPluginAsync {
  const plugin: FastifyPluginAsync = async (app) => {
    const mcpService = createMcpService({
      registry: deps.registry,
      authorityService: deps.authorityService,
    });

    // Liveness: anonymous (contract §5: "Sólo liveness es anónima").
    app.get("/mcp", async (_request, reply) => {
      return reply.status(200).send({ status: "mcp-ready" });
    });

    // Main MCP Streamable HTTP endpoint: accepts JSON-RPC 2.0 POST requests.
    app.post("/mcp", async (request, reply) => {
      // Extract and validate bearer capability (AC3).
      const authHeader = request.headers.authorization;
      if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return sendProblem(reply, {
          type: MCP_PROBLEM_TYPES.capabilityInvalid,
          title: "Missing or invalid bearer capability",
          status: 403,
          detail:
            "Present a signed capability in the Authorization: Bearer <token> header.",
          observedAt: new Date().toISOString(),
        });
      }

      const token = authHeader.slice("Bearer ".length).trim();
      let claims;
      try {
        claims = await deps.capabilityService.validate(token);
      } catch {
        return sendProblem(reply, {
          type: MCP_PROBLEM_TYPES.capabilityInvalid,
          title: "Capability is invalid, tampered, or expired",
          status: 403,
          detail:
            "Obtain a fresh capability from the application. A revoked grant also invalidates the capability.",
          observedAt: new Date().toISOString(),
        });
      }

      // Check expiry at the claims level as well (belt-and-suspenders).
      const now = Math.floor(Date.now() / 1000);
      if (claims.exp < now) {
        return sendProblem(reply, {
          type: MCP_PROBLEM_TYPES.capabilityExpired,
          title: "Capability has expired",
          status: 403,
          detail: "Obtain a fresh capability from the application.",
          observedAt: new Date().toISOString(),
        });
      }

      // Parse JSON-RPC 2.0 request body.
      const body = request.body as Record<string, unknown> | undefined;
      if (!body || body.jsonrpc !== "2.0" || typeof body.method !== "string") {
        return reply.status(200).send({
          jsonrpc: "2.0",
          id: null,
          error: {
            code: -32600,
            message: "Invalid JSON-RPC request",
          },
        });
      }

      const jsonrpcId = body.id !== undefined ? body.id : null;
      const method = body.method as string;
      const params = (body.params as Record<string, unknown>) ?? {};

      // Dispatch JSON-RPC methods.
      switch (method) {
        case "tools/list": {
          const tools = mcpService.listTools(claims);
          return reply.status(200).send({
            jsonrpc: "2.0",
            id: jsonrpcId,
            result: { tools },
          });
        }

        case "tools/call": {
          const toolName = params.name as string | undefined;
          const arguments_ = (params.arguments ?? {}) as Record<
            string,
            unknown
          >;

          if (!toolName) {
            return reply.status(200).send({
              jsonrpc: "2.0",
              id: jsonrpcId,
              error: {
                code: -32602,
                message: "Missing tool name in tools/call params",
              },
            });
          }

          const toolResult = await mcpService.callTool(
            claims,
            toolName,
            arguments_,
          );
          return reply.status(200).send({
            jsonrpc: "2.0",
            id: jsonrpcId,
            result: {
              content: toolResult.content,
              isError: toolResult.isError,
            },
          });
        }

        default: {
          return reply.status(200).send({
            jsonrpc: "2.0",
            id: jsonrpcId,
            error: {
              code: -32601,
              message: `Method not found: ${method}`,
            },
          });
        }
      }
    });
  };
  return plugin;
}
