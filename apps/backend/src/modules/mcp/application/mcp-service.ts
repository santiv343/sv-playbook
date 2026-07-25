import type { CapabilityClaims } from "@sv-playbook/contracts/mcp";

import type {
  AuthorityService,
  OperationPrincipal,
} from "../../authority/application/authority-service.js";
import type { OperationRegistry } from "../../authority/application/operation-registry.js";
import { deriveMcpTools, type McpTool } from "./mcp-tool-catalog.js";

// MCP service: bridges JSON-RPC tool calls from the MCP transport to the
// AuthorityService (PRINCIPLE-012: the application boundary is the only
// authority — MCP never imports repositories, never duplicates rules).
// Tools are derived from the same OperationRegistry that HTTP uses (AC1).

export interface McpService {
  /** Returns the list of tools the caller is authorized to use (AC4). */
  listTools(claims: CapabilityClaims): McpTool[];

  /** Executes one tool call via AuthorityService.executeOperation. */
  callTool(
    claims: CapabilityClaims,
    operationId: string,
    input: Record<string, unknown>,
  ): Promise<{
    content: Array<{ type: "text"; text: string }>;
    isError: boolean;
  }>;
}

export interface McpServiceDeps {
  readonly registry: OperationRegistry;
  readonly authorityService: AuthorityService;
}

// Output limits (AC5): max response text length before truncation.
const MAX_OUTPUT_LENGTH = 100_000;

// Patterns redacted from MCP responses (AC5): DB URLs, API keys, tokens.
const REDACT_PATTERNS = [
  /(?:postgres|mysql|mongodb|redis):\/\/[^\s"'})]+/gi,
  /(?:sk|pk|rk)-[a-zA-Z0-9]{4,}/g,
  /(?:api[_-]?key|secret|token|password)\s*[:=]\s*['"][^'"]+['"]/gi,
  /bearer\s+[a-zA-Z0-9._-]{10,}/gi,
];

function redactOutput(text: string): string {
  let result = text;
  for (const pattern of REDACT_PATTERNS) {
    result = result.replace(pattern, (match) => {
      if (pattern.source.startsWith("(?:api")) {
        const prefix = match.split(/[:=]/)[0];
        return `${prefix}: "***"`;
      }
      return match.slice(0, 8) + "***" + match.slice(-4);
    });
  }
  return result;
}

function truncateOutput(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen) + "\n... [truncated]";
}

export function createMcpService(deps: McpServiceDeps): McpService {
  function makePrincipal(claims: CapabilityClaims): OperationPrincipal {
    return {
      kind: "agent",
      role: claims.sub as import("@sv-playbook/contracts/authority").AgentRole,
      projectId: claims.project_id,
      conversationId: claims.conversation_id,
      grantId: claims.grant_id,
    };
  }

  return {
    listTools(claims) {
      return deriveMcpTools(deps.registry, claims.operation_ids);
    },

    async callTool(claims, operationId, input) {
      if (!claims.operation_ids.includes(operationId)) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: `Operation ${operationId} is not in the capability scope`,
                code: "forbidden",
              }),
            },
          ],
          isError: true,
        };
      }

      const definition = deps.registry.get(operationId);
      if (!definition) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: `Unknown operation: ${operationId}`,
                code: "unknown-operation",
              }),
            },
          ],
          isError: true,
        };
      }

      const parsed = definition.input.safeParse(input);
      if (!parsed.success) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({
                error: "Invalid operation input",
                code: "invalid-input",
                details: parsed.error.issues,
              }),
            },
          ],
          isError: true,
        };
      }

      const result = await deps.authorityService.executeOperation({
        principal: makePrincipal(claims),
        operationId,
        input: parsed.data,
      });

      if (!result.ok) {
        let message: string;
        switch (result.reason) {
          case "forbidden":
            message = `Forbidden: operation ${operationId} requires authority class ${result.authorityClass}`;
            break;
          case "grant-invalid":
            message = "Grant is invalid, expired, or revoked";
            break;
          case "unknown-operation":
            message = `Unknown operation: ${operationId}`;
            break;
          case "invalid-input":
            message = "Invalid operation input";
            break;
          case "not-found":
            message = "Target resource not found";
            break;
          case "stale":
            message = `Version conflict: current version is ${result.currentVersion}`;
            break;
          default:
            message = "Operation execution failed";
        }
        return {
          content: [{ type: "text", text: message }],
          isError: true,
        };
      }

      if (result.kind === "proposal-created") {
        return {
          content: [
            {
              type: "text",
              text: redactOutput(
                truncateOutput(
                  JSON.stringify({
                    outcome: "proposal-created",
                    proposalId: result.proposal.id,
                    operationId: result.proposal.operationId,
                    digest: result.proposal.digest,
                  }),
                  MAX_OUTPUT_LENGTH,
                ),
              ),
            },
          ],
          isError: false,
        };
      }

      const rawOutput = JSON.stringify(result.output);
      const safeOutput = redactOutput(
        truncateOutput(rawOutput, MAX_OUTPUT_LENGTH),
      );

      return {
        content: [{ type: "text", text: safeOutput }],
        isError: false,
      };
    },
  };
}
