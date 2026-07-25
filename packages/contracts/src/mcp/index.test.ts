import { describe, expect, it } from "vitest";
import {
  capabilityClaimsSchema,
  mcpToolCallReceiptSchema,
  MCP_PROBLEM_TYPES,
} from "./index.js";

describe("PKG-104: MCP contracts", () => {
  it("validates capability claims", () => {
    const valid = {
      sub: "planner",
      project_id: "550e8400-e29b-41d4-a716-446655440000",
      conversation_id: "550e8400-e29b-41d4-a716-446655440001",
      grant_id: "550e8400-e29b-41d4-a716-446655440002",
      grant_version: 1,
      operation_ids: ["projects.list", "projects.intent.get"],
      iat: 1700000000,
      exp: 1800000000,
    };
    expect(capabilityClaimsSchema.parse(valid)).toEqual(valid);
  });

  it("rejects capability claims with missing fields", () => {
    const result = capabilityClaimsSchema.safeParse({
      sub: "planner",
    });
    expect(result.success).toBe(false);
  });

  it("validates tool call receipt", () => {
    const receipt = {
      receiptType: "mcp-tool-call-receipt-v1",
      operationId: "projects.list",
      principal: {
        kind: "agent" as const,
        role: "planner",
        grantId: "550e8400-e29b-41d4-a716-446655440002",
        conversationId: "550e8400-e29b-41d4-a716-446655440001",
      },
      inputDigest: "a".repeat(64),
      outputDigest: "b".repeat(64),
      executedAt: "2026-07-25T00:00:00.000Z",
      outcomeKind: "executed",
    };
    expect(mcpToolCallReceiptSchema.parse(receipt)).toEqual(receipt);
  });

  it("has well-formed problem type URNs", () => {
    for (const [key, urn] of Object.entries(MCP_PROBLEM_TYPES)) {
      expect(urn).toMatch(/^urn:sv-playbook:problem:/);
      expect(key).toMatch(/^[a-z]+/);
    }
  });
});
