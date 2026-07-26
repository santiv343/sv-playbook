import { z } from "zod";

// ─── Delivery/workspaces contracts (PKG-300) ────────────────────────────
// Single source for the workspace vocabulary: a workspace is a REAL git
// worktree provisioned for one task attempt. The durable identity is the
// `relativeRef` (contract §15: "Workspace ref durable; nunca cwd
// ambiental") — never an absolute path, never the process cwd. Path
// convention: `.worktrees/<task-id>/<attempt-id>`.

export const WORKSPACE_STATUSES = [
  "provisioning",
  "active",
  "preserved",
  "cleaning",
  "cleaned",
  "cleanup-failed",
] as const;
export type WorkspaceStatus = (typeof WORKSPACE_STATUSES)[number];
export const workspaceStatusSchema = z.enum(WORKSPACE_STATUSES);

// A relativeRef always starts with the worktree root and never contains a
// parent-traversal segment — this is the exact defect class the package
// spec calls out by name (stop condition): "Workspace path deriva de cwd o
// un root comun en lugar del relativeRef durable en la tabla workspaces".
export const RELATIVE_REF_PATTERN = /^\.worktrees\/[^./][^/]*\/[^./][^/]*$/;
export const relativeRefSchema = z
  .string()
  .regex(
    RELATIVE_REF_PATTERN,
    "relativeRef must match .worktrees/<task-id>/<attempt-id> with no path traversal",
  );

export const cleanupEvidenceSchema = z.object({
  removed: z.boolean(),
  detail: z.string().min(1),
  at: z.string().datetime(),
});
export type CleanupEvidence = z.infer<typeof cleanupEvidenceSchema>;

export const workspaceRecordSchema = z.object({
  id: z.string().uuid(),
  taskId: z.string().uuid(),
  attemptId: z.string().uuid(),
  jobId: z.string().uuid(),
  relativeRef: relativeRefSchema,
  baseSha: z.string().regex(/^[0-9a-f]{40}$/),
  targetSha: z
    .string()
    .regex(/^[0-9a-f]{40}$/)
    .nullable(),
  status: workspaceStatusSchema,
  leaseOwner: z.string().nullable(),
  leaseExpiresAt: z.string().datetime().nullable(),
  cleanupEvidence: cleanupEvidenceSchema.nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});
export type WorkspaceRecord = z.infer<typeof workspaceRecordSchema>;
