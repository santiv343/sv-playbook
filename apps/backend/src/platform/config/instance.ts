import { readFile } from "node:fs/promises";

import { z } from "zod";

// Zod schema for config/instance.json, the single committed source of
// operational opinions (implementation-contract §2). Unknown keys are
// stripped at parse time, so a secret-looking key can never flow into the
// redacted read-only view.
export const instanceConfigSchema = z.object({
  schemaVersion: z.literal(1),
  tier: z.enum(["TIER-1", "TIER-2", "TIER-3"]),
  delivery: z.object({
    maxConcurrent: z.number().int().min(1),
    maxAttempts: z.number().int().min(1),
  }),
  agent: z.object({
    noObservableProgressSeconds: z.number().int().min(1),
  }),
  integration: z.object({
    strategy: z.literal("fast-forward-only"),
  }),
});

export type InstanceConfig = z.infer<typeof instanceConfigSchema>;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object" && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) {
      deepFreeze(child);
    }
    Object.freeze(value);
  }
  return value;
}

export type InstanceConfigResult =
  | { readonly ok: true; readonly config: InstanceConfig }
  | { readonly ok: false; readonly issues: readonly string[] };

export async function loadInstanceConfig(
  path: string,
): Promise<InstanceConfigResult> {
  let raw: string;
  try {
    raw = await readFile(path, "utf8");
  } catch {
    return { ok: false, issues: [`config file unreadable: ${path}`] };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, issues: ["config file is not valid JSON"] };
  }
  const parsed = instanceConfigSchema.safeParse(json);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      ),
    };
  }
  return { ok: true, config: deepFreeze(parsed.data) };
}

// Read-only redacted view of the instance config. Redaction is structural:
// the Zod schema strips every key it does not declare, and the view is
// deep-frozen so consumers cannot mutate shared state.
export function redactedInstanceView(
  config: InstanceConfig,
): Readonly<InstanceConfig> {
  return deepFreeze(structuredClone(config));
}
