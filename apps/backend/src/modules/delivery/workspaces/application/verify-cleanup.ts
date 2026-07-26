import type { CleanupEvidence } from "@sv-playbook/contracts/delivery/workspaces";

import type { GitWorkspacePort } from "./git-workspace-port.js";

// AC4: process cleanup is VERIFIED at cancel/timeout, not merely
// attempted. `cleanup()` alone tells you whether the `git worktree remove`
// call itself succeeded; this wraps it with a real post-condition check
// (`getStatus` must report `exists: false`) so a partial removal (e.g. a
// stale lock file left the directory in place) is never silently reported
// as cleaned.
export interface VerifiedCleanupResult {
  readonly evidence: CleanupEvidence;
  readonly verified: boolean;
}

export async function cleanupAndVerify(
  port: GitWorkspacePort,
  projectRepoPath: string,
  relativeRef: string,
): Promise<VerifiedCleanupResult> {
  const evidence = await port.cleanup(projectRepoPath, relativeRef);
  if (!evidence.removed) {
    return { evidence, verified: false };
  }
  const status = await port.getStatus(projectRepoPath, relativeRef);
  return { evidence, verified: !status.exists };
}
