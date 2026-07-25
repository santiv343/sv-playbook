import { z } from "zod";

import { BOOTSTRAP_TOKEN_MIN_LENGTH } from "../../modules/identity/domain/tokens.js";

// Runtime environment for the backend process. Every default is declared
// exactly once, here in the schema; consumers receive the resolved
// Environment object and never re-declare a literal.
//
// Secret references (contract §2): SVP_DATABASE_URL and SVP_BOOTSTRAP_TOKEN
// arrive only via the process environment — never config/instance.json,
// never argv (shell history), and the loader never echoes their values into
// validation issues. The minimum token length is imported from the identity
// domain, its single authored home.
//
// PKG-109 adds SVP_MCP_SIGNING_KEY for the MCP capability service (PKG-104
// integration). Default to "dev-signing-key-not-for-production" so the
// composition root can create the capability service without a mandatory env
// var in development.
const MCP_SIGNING_KEY_DEFAULT = "dev-signing-key-not-for-production";

const environmentSchema = z.object({
  // Secret reference: the database credential arrives only via this env var,
  // never via config/instance.json.
  SVP_DATABASE_URL: z.string().min(1),
  // Secret reference: the one-use bootstrap token the human redeems for a
  // session (PKG-020). Provisioned into Postgres (hashed) at startup by the
  // composition root.
  SVP_BOOTSTRAP_TOKEN: z.string().min(BOOTSTRAP_TOKEN_MIN_LENGTH),
  // Comma-separated exact Origin values allowed on browser mutations
  // (contract §5). No default: the deployment declares its own origins
  // (Compose declares the canonical local ones).
  SVP_ALLOWED_ORIGINS: z
    .string()
    .min(1)
    .transform((value) =>
      value
        .split(",")
        .map((origin) => origin.trim())
        .filter((origin) => origin.length > 0),
    )
    .refine((origins) => origins.length > 0, {
      message: "at least one allowed origin is required",
    }),
  // Secure cookie attribute: "true" behind TLS (production), "false" for
  // local plain-HTTP development. Declared per deployment, never guessed.
  SVP_SECURE_COOKIES: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  // Human session time-to-live in milliseconds (v1 opinion, 24 h default;
  // graduates to instance config only if evidence shows legitimate
  // per-project variation, PRINCIPLE-013).
  SVP_SESSION_TTL_MS: z.coerce.number().int().min(1000).default(86_400_000),
  // MCP capability signing key (PKG-104). Production deployments MUST set
  // this to a strong secret; the dev default ensures the composition root
  // works without a mandatory env var in development/testing.
  SVP_MCP_SIGNING_KEY: z.string().min(1).default(MCP_SIGNING_KEY_DEFAULT),
  SVP_HOST: z.string().min(1).default("0.0.0.0"),
  SVP_PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  SVP_CONFIG_PATH: z.string().min(1).default("config/instance.json"),
  SVP_FRONTEND_DIST: z.string().min(1).default("apps/frontend/dist"),
});

export interface Environment {
  readonly databaseUrl: string;
  readonly bootstrapToken: string;
  readonly allowedOrigins: readonly string[];
  readonly secureCookies: boolean;
  readonly sessionTtlMs: number;
  readonly mcpSigningKey: string;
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
      bootstrapToken: parsed.data.SVP_BOOTSTRAP_TOKEN,
      allowedOrigins: Object.freeze(parsed.data.SVP_ALLOWED_ORIGINS),
      secureCookies: parsed.data.SVP_SECURE_COOKIES,
      sessionTtlMs: parsed.data.SVP_SESSION_TTL_MS,
      mcpSigningKey: parsed.data.SVP_MCP_SIGNING_KEY,
      host: parsed.data.SVP_HOST,
      port: parsed.data.SVP_PORT,
      configPath: parsed.data.SVP_CONFIG_PATH,
      frontendDistPath: parsed.data.SVP_FRONTEND_DIST,
    }),
  };
}
