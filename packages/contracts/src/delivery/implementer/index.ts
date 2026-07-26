import { z } from "zod";

// ─── Delivery/implementer contracts (PKG-300) ───────────────────────────
// The implementer role's context pack (single digest mechanism, same shape
// as planner/refuter §7 packs — PRINCIPLE-011), the escape-detection
// vocabulary, and the honest, non-adversarial security-limitation
// statement (HJ-009, AC7).

export const ESCAPE_REASONS = [
  "path-traversal",
  "sibling-directory",
  "out-of-scope",
] as const;
export type EscapeReason = (typeof ESCAPE_REASONS)[number];
export const escapeReasonSchema = z.enum(ESCAPE_REASONS);

export const writeScopeViolationSchema = z.object({
  path: z.string().min(1),
  reason: escapeReasonSchema,
});
export type WriteScopeViolation = z.infer<typeof writeScopeViolationSchema>;

export const writeScopeCheckResultSchema = z.object({
  ok: z.boolean(),
  changedPaths: z.array(z.string()),
  violations: z.array(writeScopeViolationSchema),
});
export type WriteScopeCheckResult = z.infer<typeof writeScopeCheckResultSchema>;

export const implementerContextPackSchema = z.object({
  role: z.literal("implementer"),
  contextDigest: z.string().regex(/^[0-9a-f]{64}$/),
  content: z.object({
    task: z.object({
      id: z.string().uuid(),
      title: z.string().min(1),
      objective: z.string().min(1),
      requirements: z.array(z.string()),
      acceptance: z.string(),
      writeScope: z.array(z.string()),
    }),
    intent: z.object({
      version: z.number().int().positive(),
      digest: z.string().regex(/^[0-9a-f]{64}$/),
    }),
    plan: z.object({
      sprintId: z.string().uuid(),
      decidedArtifactId: z.string().uuid(),
    }),
    allowedOperations: z.array(z.string()),
  }),
});
export type ImplementerContextPack = z.infer<
  typeof implementerContextPackSchema
>;

// HJ-009: never equate a decided/implemented capability with an active
// guarantee. This package delivers operational isolation (a dedicated git
// worktree + a deterministic post-hoc write-set check) and DETECTION of
// out-of-scope writes. It explicitly does NOT provide adversarial
// containment — a malicious or compromised agent process is not sandboxed
// against escaping the filesystem, network, or host by other means. The
// contract (§15) requires a separate ExecutionSandboxPort adapter before
// untrusted/external harnesses are allowed. This string is the single
// source for that statement; UI/API/receipt evidence must reference it,
// never restate or embellish it.
export const NON_ADVERSARIAL_SECURITY_LIMITATION =
  "V1 delivery offers operational isolation and detection (a dedicated " +
  "git worktree per attempt, plus a deterministic post-hoc write-set " +
  "check against the task's declared write scope). It does NOT provide " +
  "adversarial containment: a malicious or compromised implementer " +
  "process is not sandboxed against escaping by means other than the " +
  "filesystem write-set this package inspects. Untrusted/external " +
  "harnesses require a separate ExecutionSandboxPort adapter first.";
