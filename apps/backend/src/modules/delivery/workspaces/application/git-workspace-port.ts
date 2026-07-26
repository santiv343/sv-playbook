import type { CleanupEvidence } from "@sv-playbook/contracts/delivery/workspaces";

// GitWorkspacePort (PKG-300, contract §15): the boundary that turns a real
// `git worktree` operation into a durable workspace. `relativeRef` is the
// ONLY identity ever persisted (`.worktrees/<task-id>/<attempt-id>`,
// relative to the project repo root) — this port is the single place that
// resolves it to an absolute path, and it does so from the caller-supplied
// `projectRepoPath`, never from `process.cwd()` (the exact stop-condition
// defect the package spec names).

export interface WorkspaceProvisionInput {
  readonly projectRepoPath: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly baseSha: string;
}

export interface WorkspaceProvisionResult {
  readonly relativeRef: string;
  readonly baseSha: string;
  readonly absolutePath: string;
}

export interface WorkspaceStatusResult {
  readonly exists: boolean;
  readonly currentSha: string | null;
}

export interface GitWorkspacePort {
  provision(input: WorkspaceProvisionInput): Promise<WorkspaceProvisionResult>;
  getStatus(
    projectRepoPath: string,
    relativeRef: string,
  ): Promise<WorkspaceStatusResult>;
  // Leaves the worktree on disk (e.g. for human/evidence inspection after a
  // block) instead of removing it — a no-op at the git level, a status
  // transition at the caller.
  preserve(
    projectRepoPath: string,
    relativeRef: string,
  ): Promise<CleanupEvidence>;
  cleanup(
    projectRepoPath: string,
    relativeRef: string,
  ): Promise<CleanupEvidence>;
}

export function resolveWorkspaceRelativeRef(
  taskId: string,
  attemptId: string,
): string {
  return `.worktrees/${taskId}/${attemptId}`;
}
