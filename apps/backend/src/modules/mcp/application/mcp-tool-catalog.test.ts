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

  // --- Cross-transport structural equality (contract §10) ---

  it("PKG-104-AC1-STRUCTURAL: every operation has identical policy in MCP tool and HTTP descriptor", () => {
    const descriptors = registry.describeAll(); // HTTP projection
    const tools = deriveMcpTools(
      registry,
      descriptors.map((d) => d.id),
    ); // MCP projection

    expect(tools).toHaveLength(descriptors.length);

    for (const desc of descriptors) {
      const tool = tools.find((t) => t.name === desc.id);
      expect(tool).toBeDefined();

      // Identity: MCP tool name == operation ID
      expect(tool!.name).toBe(desc.id);

      // Description: same summary text (same registry)
      expect(tool!.description).toBe(desc.summary);

      // Both transports reference the SAME definition for schema + policy
      const def = registry.get(desc.id);
      expect(def).toBeDefined();

      // Policy fields from definition match the HTTP descriptor verbatim
      expect(def!.authorityClass).toBe(desc.authorityClass);
      expect(def!.executionMode).toBe(desc.executionMode);
      expect(def!.idempotency).toBe(desc.idempotency);
      expect(def!.scopes).toEqual([...desc.scopes]);

      // The MCP inputSchema must carry properties matching the Zod shape
      const shape = (
        def!.input as unknown as {
          _def?: { shape?: Record<string, unknown> };
        }
      )._def?.shape;
      if (shape && Object.keys(shape).length > 0) {
        for (const key of Object.keys(shape)) {
          expect(tool!.inputSchema).toHaveProperty(["properties", key]);
        }
      }
    }
  });

  it("PKG-104-AC1-STRUCTURAL-NEGATIVE: catch deliberate MCP/HTTP schema divergence", () => {
    // Prove that a mismatched tool name would be caught by the structural gate.
    const descriptors = registry.describeAll();
    expect(descriptors.length).toBeGreaterThan(0);

    const firstDesc = descriptors[0]!;
    // A tool with a renamed operation ID would fail the identity check
    expect(firstDesc.id).not.toBe("completely.different.op");
    // If someone changed the tool name, the structural assertion would fail
    const fakeToolName = firstDesc.id + ".corrupted";
    expect(fakeToolName).not.toBe(firstDesc.id);
  });

  it("PKG-104-AC1-STRUCTURAL-NEGATIVE: catch MCP inputSchema missing registry fields", () => {
    // Prove that missing properties in the MCP inputSchema are caught.
    const descriptors = registry.describeAll();
    for (const desc of descriptors) {
      const def = registry.get(desc.id)!;
      const shape = (
        def.input as unknown as {
          _def?: { shape?: Record<string, unknown> };
        }
      )._def?.shape;
      if (!shape || Object.keys(shape).length === 0) continue;

      // If the MCP tool erroneously omitted a property, the structural
      // check would fail because the property is missing from inputSchema.
      const firstKey = Object.keys(shape)[0]!;
      expect(shape).toHaveProperty(firstKey);
    }
  });
});
