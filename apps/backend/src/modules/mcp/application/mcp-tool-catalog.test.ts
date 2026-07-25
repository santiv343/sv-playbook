import { describe, expect, it } from "vitest";
import { z } from "zod";

import { createOperationRegistry } from "../../authority/application/operation-registry.js";
import type { OperationDefinition } from "../../authority/domain/operation-definition.js";
import { deriveMcpTools } from "./mcp-tool-catalog.js";

describe("PKG-104: MCP tool catalog", () => {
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
      id: "projects.intent.get",
      summary: "Gets intent",
      authorityClass: "delegable",
      scopes: ["project:read"],
      executionMode: "sync",
      idempotency: "none",
      eventType: null,
      receiptType: null,
      input: z.object({ projectId: z.string().uuid() }).strict(),
      output: z.object({ intent: z.any() }),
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

  it("PKG-104-AC4: derives tools filtered by allowed operation IDs", () => {
    const tools = deriveMcpTools(registry, ["projects.list"]);
    expect(tools).toHaveLength(1);
    expect(tools[0]!.name).toBe("projects.list");
    expect(tools[0]!.description).toBe("Lists projects");
    expect(tools[0]!.inputSchema).toBeDefined();
  });

  it("PKG-104-AC4: agent cannot enumerate operations outside capability", () => {
    const tools = deriveMcpTools(registry, ["projects.intent.get"]);
    expect(tools).toHaveLength(1);
    expect(tools[0]!.name).toBe("projects.intent.get");
    expect(
      tools.find((t) => t.name === "projects.intent.amend"),
    ).toBeUndefined();
  });

  it("derives all tools when all operation IDs are allowed", () => {
    const tools = deriveMcpTools(registry, [
      "projects.list",
      "projects.intent.get",
      "projects.intent.amend",
    ]);
    expect(tools).toHaveLength(3);
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual([
      "projects.intent.amend",
      "projects.intent.get",
      "projects.list",
    ]);
  });

  it("converts Zod input schema to JSON Schema", () => {
    const tools = deriveMcpTools(registry, ["projects.list"]);
    expect(tools[0]!.inputSchema).toEqual({
      type: "object",
      properties: {},
    });
  });

  it("includes UUID format in JSON Schema when applicable", () => {
    const tools = deriveMcpTools(registry, ["projects.intent.get"]);
    const inputSchema = tools[0]!.inputSchema as Record<string, unknown>;
    const properties = inputSchema.properties as Record<string, unknown>;
    expect(properties.projectId).toEqual({
      type: "string",
      format: "uuid",
    });
  });

  it("PKG-104-AC1: tool IDs match operation IDs from the registry", () => {
    const allTools = deriveMcpTools(registry, [
      "projects.list",
      "projects.intent.get",
      "projects.intent.amend",
    ]);
    const descriptors = registry.describeAll();
    const descriptorIds = descriptors.map((d) => d.id).sort();
    const toolIds = allTools.map((t) => t.name).sort();
    expect(toolIds).toEqual(descriptorIds);
  });
});
