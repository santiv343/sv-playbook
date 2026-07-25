import type { ZodType } from "zod";

import type { OperationRegistry } from "../../authority/application/operation-registry.js";

// MCP tool descriptor, matching the @modelcontextprotocol/sdk Tool shape.
// Derives name and inputSchema from the Operation Registry — never declares
// a schema or policy separately (PRINCIPLE-011/012).
export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

function getShape(schema: ZodType): Record<string, ZodType> | null {
  const def = (
    schema as unknown as { _def: { shape?: Record<string, ZodType> } }
  )._def;
  return def?.shape ?? null;
}

function getDef(schema: ZodType): Record<string, unknown> {
  return (schema as unknown as { _def: Record<string, unknown> })._def ?? {};
}

function isZodOptional(schema: ZodType): boolean {
  return (
    (schema as unknown as { constructor: { name: string } }).constructor
      .name === "ZodOptional"
  );
}

function unwrapZod(schema: ZodType): ZodType {
  const s = schema as unknown as { unwrap?: () => ZodType };
  return s.unwrap ? s.unwrap() : schema;
}

// Converts a Zod schema to a basic JSON Schema for MCP tool input.
function zodToJsonSchema(
  schema: ZodType,
  visited?: Set<ZodType>,
): Record<string, unknown> {
  if (!visited) visited = new Set();
  if (visited.has(schema)) return {};
  visited.add(schema);

  const def = getDef(schema);
  const typeName = def.type as string | undefined;

  if (typeName === "object") {
    const shape = getShape(schema);
    if (shape) return objectToJsonSchema(schema, shape, visited);
  }

  const ctor = (schema as unknown as { constructor: { name: string } })
    .constructor.name;

  switch (ctor) {
    case "ZodString": {
      const result: Record<string, unknown> = { type: "string" };
      const checks = (def.checks ?? []) as Array<{ def?: { format?: string } }>;
      for (const check of checks) {
        if (check?.def?.format === "uuid") result.format = "uuid";
      }
      return result;
    }
    case "ZodNumber":
      return { type: def.isInteger ? "integer" : "number" };
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodArray": {
      const items = (def.value ?? def.items ?? null) as ZodType | null;
      return {
        type: "array",
        items: items
          ? zodToJsonSchema(items, visited)
          : ({} as Record<string, unknown>),
      };
    }
    case "ZodObject": {
      const shape = getShape(schema);
      return shape
        ? objectToJsonSchema(schema, shape, visited)
        : { type: "object", properties: {} as Record<string, unknown> };
    }
    case "ZodOptional":
      return zodToJsonSchema(unwrapZod(schema), visited);
    case "ZodNull":
    case "ZodNullable":
      return zodToJsonSchema(unwrapZod(schema), visited);
    case "ZodRecord":
      return { type: "object" };
    case "ZodLiteral": {
      const val = (schema as unknown as { value: unknown }).value;
      return { enum: [val] };
    }
    default:
      return {};
  }
}

function objectToJsonSchema(
  _schema: ZodType,
  shape: Record<string, ZodType>,
  visited: Set<ZodType>,
): Record<string, unknown> {
  const properties: Record<string, unknown> = {};
  const required: string[] = [];

  for (const key of Object.keys(shape)) {
    const field = shape[key];
    if (!field) continue;
    const isOptional = isZodOptional(field);
    properties[key] = zodToJsonSchema(field, visited);
    if (!isOptional) {
      required.push(key);
    }
  }

  const result: Record<string, unknown> = {
    type: "object",
    properties,
  };
  if (required.length > 0) result.required = required;
  return result;
}

// Derives a list of MCP tool descriptors from the Operation Registry,
// filtered to the operation IDs the agent's capability allows (AC4).
export function deriveMcpTools(
  registry: OperationRegistry,
  allowedOperationIds: readonly string[],
): McpTool[] {
  const allowed = new Set(allowedOperationIds);
  const descriptors = registry.describeAll();

  return descriptors
    .filter((d) => allowed.has(d.id))
    .map((d) => {
      const definition = registry.get(d.id);
      const inputSchema = definition
        ? zodToJsonSchema(definition.input)
        : { type: "object", properties: {} as Record<string, unknown> };

      return {
        name: d.id,
        description: d.summary,
        inputSchema,
      };
    });
}
