import { z } from "zod";

// Runtime environment for the backend process. Every default is declared
// exactly once, here in the schema; consumers receive the resolved
// Environment object and never re-declare a literal.
const environmentSchema = z.object({
  // Secret reference: the database credential arrives only via this env var,
  // never via config/instance.json.
  SVP_DATABASE_URL: z.string().min(1),
  SVP_HOST: z.string().min(1).default("0.0.0.0"),
  SVP_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  SVP_CONFIG_PATH: z.string().min(1).default("config/instance.json"),
  SVP_FRONTEND_DIST: z.string().min(1).default("apps/frontend/dist"),
});

export interface Environment {
  readonly databaseUrl: string;
  readonly host: string;
  readonly port: number;
  readonly configPath: string;
  readonly frontendDistPath: string;
}

export type EnvironmentResult =
  | { readonly ok: true; readonly environment: Environment }
  | { readonly ok: false; readonly issues: readonly string[] };

export function loadEnvironment(
  env: Record<string, unknown>,
): EnvironmentResult {
  const parsed = environmentSchema.safeParse(env);
  if (!parsed.success) {
    return {
      ok: false,
      issues: parsed.error.issues.map(
        (issue) => `${issue.path.join(".")}: ${issue.message}`,
      ),
    };
  }
  return {
    ok: true,
    environment: Object.freeze({
      databaseUrl: parsed.data.SVP_DATABASE_URL,
      host: parsed.data.SVP_HOST,
      port: parsed.data.SVP_PORT,
      configPath: parsed.data.SVP_CONFIG_PATH,
      frontendDistPath: parsed.data.SVP_FRONTEND_DIST,
    }),
  };
}
