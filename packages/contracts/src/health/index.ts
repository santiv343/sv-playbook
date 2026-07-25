import { z } from "zod";

// Health feature contracts (PKG-010). Single authored source for the shape of
// /api/health/* responses and the application/problem+json error body.
// Backend uses these types at compile time and validates live responses
// against these schemas in contract tests; frontend parses with them.

export const healthCheckStateSchema = z.enum(["ok", "failed"]);
export type HealthCheckState = z.infer<typeof healthCheckStateSchema>;

export const healthCheckNameSchema = z.enum([
  "config",
  "database",
  "migrations",
]);
export type HealthCheckName = z.infer<typeof healthCheckNameSchema>;

export const healthChecksSchema = z.object({
  config: healthCheckStateSchema,
  database: healthCheckStateSchema,
  migrations: healthCheckStateSchema,
});
export type HealthChecks = z.infer<typeof healthChecksSchema>;

export const healthLiveResponseSchema = z.object({
  status: z.literal("live"),
  observedAt: z.iso.datetime(),
});
export type HealthLiveResponse = z.infer<typeof healthLiveResponseSchema>;

// A ready response may only report "ok" checks; a degraded dependency must
// surface as a problem details body, never as a successful readiness payload.
export const healthReadyResponseSchema = z
  .object({
    status: z.literal("ready"),
    checks: healthChecksSchema,
    observedAt: z.iso.datetime(),
  })
  .refine((value) => Object.values(value.checks).every((s) => s === "ok"), {
    message: "ready status requires all checks to be ok",
  });
export type HealthReadyResponse = z.infer<typeof healthReadyResponseSchema>;

// RFC 9457 problem details. `checks` is an extension member that lets a
// readiness failure report which dependency failed without leaking internals
// (no connection strings, stack traces, or config values).
export const problemDetailsSchema = z.object({
  type: z.string(),
  title: z.string(),
  status: z.number().int(),
  detail: z.string().optional(),
  checks: healthChecksSchema.optional(),
  observedAt: z.iso.datetime().optional(),
});
export type ProblemDetails = z.infer<typeof problemDetailsSchema>;

// Problem type URNs emitted by the health foundation. Authored once here.
export const PROBLEM_TYPES = {
  configInvalid: "urn:sv-playbook:problem:config-invalid",
  databaseUnavailable: "urn:sv-playbook:problem:database-unavailable",
  migrationsPending: "urn:sv-playbook:problem:migrations-pending",
  notFound: "urn:sv-playbook:problem:not-found",
  internal: "urn:sv-playbook:problem:internal",
} as const;
export type ProblemType = (typeof PROBLEM_TYPES)[keyof typeof PROBLEM_TYPES];
