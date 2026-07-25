import { z } from "zod";

// Capability JWT claims (contract §5): the agent presents this bearer token
// to authenticate operations via MCP. Stateless: revocation is derived from
// grant state checked LIVE by executeOperation. The agent obtains this token
// from the application (minted by the capability service) and presents it on
// every MCP request. No DB credential, human cookie or admin secret travels
// inside the capability.
export const capabilityClaimsSchema = z.object({
  // Agent role identifier (e.g. "planner", "implementer" — validated when
  // executeOperation checks the grant).
  sub: z.string(),
  project_id: z.string().uuid(),
  conversation_id: z.string().uuid(),
  grant_id: z.string().uuid(),
  grant_version: z.number().int().positive(),
  operation_ids: z.array(z.string()).min(1),
  iat: z.number().int().positive(),
  exp: z.number().int().positive(),
});
export type CapabilityClaims = z.infer<typeof capabilityClaimsSchema>;

// MCP problem type URNs emitted by the MCP route (contract §11: 403
// application/problem+json).
export const MCP_PROBLEM_TYPES = {
  capabilityInvalid: "urn:sv-playbook:problem:mcp-capability-invalid",
  capabilityExpired: "urn:sv-playbook:problem:mcp-capability-expired",
} as const;
export type McpProblemType =
  (typeof MCP_PROBLEM_TYPES)[keyof typeof MCP_PROBLEM_TYPES];

// Tool-call receipt (secured in job/app events): links the agent principal
// to the exact operation input/output digests so audit can trace every
// operation back to the agent that invoked it without storing raw content.
export const MCP_TOOL_CALL_RECEIPT_TYPE = "mcp-tool-call-receipt-v1";
export const mcpToolCallReceiptSchema = z.object({
  receiptType: z.literal(MCP_TOOL_CALL_RECEIPT_TYPE),
  operationId: z.string(),
  principal: z.object({
    kind: z.literal("agent"),
    role: z.string(),
    grantId: z.string(),
    conversationId: z.string(),
  }),
  inputDigest: z.string(),
  outputDigest: z.string().nullable(),
  executedAt: z.iso.datetime(),
  outcomeKind: z.enum([
    "executed",
    "proposal-created",
    "forbidden",
    "invalid",
    "error",
  ]),
});
export type McpToolCallReceipt = z.infer<typeof mcpToolCallReceiptSchema>;
