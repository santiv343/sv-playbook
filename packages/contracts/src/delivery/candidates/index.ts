import { z } from "zod";

// ─── Delivery/candidates contracts (PKG-301) ────────────────────────────
// A candidate is an IMMUTABLE record of one real git commit produced by the
// runtime (never the agent) from a provisioned workspace (PKG-300). The row
// also carries the verify receipt for that exact SHA (contract §15 — this
// package's spec explicitly forbids a second table just for verify
// receipts: "Requiere tabla separada de verify receipts" is a stop
// condition), so the verify fields live on the same row.

// A candidate row is only ever inserted AFTER its commit exists and verify
// has already run against that exact SHA (application code, before any DB
// write) — so there is no "pending-verify" state in storage.
export const CANDIDATE_STATUSES = ["verified", "verify-failed"] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];
export const candidateStatusSchema = z.enum(CANDIDATE_STATUSES);

const shaSchema = z.string().regex(/^[0-9a-f]{40}$/);
const digestSchema = z.string().regex(/^[0-9a-f]{64}$/);

export const verifyReceiptSchema = z.object({
  command: z.string().min(1),
  configDigest: digestSchema,
  candidateSha: shaSchema,
  exitCode: z.number().int(),
  startedAt: z.string().datetime(),
  finishedAt: z.string().datetime(),
  // Reference to a sanitized, size-capped copy of process output — never
  // raw unbounded output persisted verbatim (contract §15 / PKG-304's read
  // side already assumes this cap on the other end of this contract).
  outputRef: z.string().min(1),
  outputTruncated: z.boolean(),
});
export type VerifyReceipt = z.infer<typeof verifyReceiptSchema>;

export const candidateRecordSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid(),
  attemptId: z.string().uuid(),
  taskVersion: z.number().int(),
  intentVersion: z.number().int(),
  intentDigest: digestSchema,
  planArtifactId: z.string().uuid(),
  baseSha: shaSchema,
  expectedTargetSha: shaSchema.nullable(),
  candidateSha: shaSchema,
  diffDigest: digestSchema,
  workspaceRelativeRef: z.string().min(1),
  producerAttemptId: z.string().uuid(),
  producerSessionId: z.string().min(1),
  status: candidateStatusSchema,
  verifyReceipt: verifyReceiptSchema,
  createdAt: z.string().datetime(),
});
export type CandidateRecord = z.infer<typeof candidateRecordSchema>;

// The honest maturity statement for this package (HJ-009): a candidate SHA
// proves the runtime — not the agent — created the commit and ran verify
// against it. It does NOT prove the change is semantically correct; that is
// PKG-303/reviewer territory.
export const CANDIDATE_MATURITY_STATEMENT =
  "A verified candidate means the runtime created the commit with a system " +
  "identity and executed the configured verify command against that exact " +
  "SHA with a real subprocess. It does not mean a human or reviewer has " +
  "judged the change; agent-reported success is never substituted for this " +
  "receipt.";
