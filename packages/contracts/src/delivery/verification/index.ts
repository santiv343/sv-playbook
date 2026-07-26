import { z } from "zod";

// ─── Delivery/verification contracts (PKG-301) ──────────────────────────
// `VerificationPort` runs a caller-supplied command against the EXACT
// candidate SHA. No instance-config schema field exists for "the verify
// command" today (checked `platform/config/instance.ts` — only
// `delivery.maxAttempts`/`maxConcurrent` are declared), so the command/
// config is an explicit input from the caller, not a new config field
// invented here.

export const verificationConfigSchema = z.object({
  command: z.string().min(1),
  args: z.array(z.string()),
  cwd: z.string().min(1),
  timeoutMs: z.number().int().min(1),
});
export type VerificationConfig = z.infer<typeof verificationConfigSchema>;

export const verificationOutcomeSchema = z.object({
  candidateSha: z.string().regex(/^[0-9a-f]{40}$/),
  exitCode: z.number().int(),
  passed: z.boolean(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  outputRef: z.string().min(1),
  outputTruncated: z.boolean(),
});
export type VerificationOutcome = z.infer<typeof verificationOutcomeSchema>;
