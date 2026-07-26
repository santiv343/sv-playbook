import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import type { CleanupEvidence } from "@sv-playbook/contracts/delivery/workspaces";

import type {
  GitWorkspacePort,
  WorkspaceProvisionInput,
  WorkspaceProvisionResult,
  WorkspaceStatusResult,
} from "../application/git-workspace-port.js";
import { resolveWorkspaceRelativeRef } from "../application/git-workspace-port.js";

const execFileAsync = promisify(execFile);

async function git(
  cwd: string,
  args: readonly string[],
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args as string[], { cwd });
}

// Real `git worktree` provisioning (PKG-300) — NOT a simulated path. The
// worktree lives at `<projectRepoPath>/.worktrees/<taskId>/<attemptId>`;
// only the relative half of that ever reaches storage (the port's caller
// persists `relativeRef`, never `absolutePath`).
export function createNodeGitWorkspaceAdapter(): GitWorkspacePort {
  async function provision(
    input: WorkspaceProvisionInput,
  ): Promise<WorkspaceProvisionResult> {
    const relativeRef = resolveWorkspaceRelativeRef(
      input.taskId,
      input.attemptId,
    );
    const absolutePath = path.join(input.projectRepoPath, relativeRef);
    await fs.mkdir(path.dirname(absolutePath), { recursive: true });
    await git(input.projectRepoPath, [
      "worktree",
      "add",
      "--detach",
      absolutePath,
      input.baseSha,
    ]);
    return { relativeRef, baseSha: input.baseSha, absolutePath };
  }

  async function getStatus(
    projectRepoPath: string,
    relativeRef: string,
  ): Promise<WorkspaceStatusResult> {
    const absolutePath = path.join(projectRepoPath, relativeRef);
    try {
      const { stdout } = await git(absolutePath, ["rev-parse", "HEAD"]);
      return { exists: true, currentSha: stdout.trim() };
    } catch {
      return { exists: false, currentSha: null };
    }
  }

  async function cleanup(
    projectRepoPath: string,
    relativeRef: string,
  ): Promise<CleanupEvidence> {
    const absolutePath = path.join(projectRepoPath, relativeRef);
    try {
      await git(projectRepoPath, [
        "worktree",
        "remove",
        "--force",
        absolutePath,
      ]);
      await git(projectRepoPath, ["worktree", "prune"]);
      return {
        removed: true,
        detail: `worktree removed at ${relativeRef}`,
        at: new Date().toISOString(),
      };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        removed: false,
        detail: `cleanup failed for ${relativeRef}: ${message}`,
        at: new Date().toISOString(),
      };
    }
  }

  async function preserve(
    _projectRepoPath: string,
    relativeRef: string,
  ): Promise<CleanupEvidence> {
    // Preserve is deliberately a no-op at the git level (AC-blocked evidence
    // review needs the worktree left on disk); the caller records the
    // status transition. The evidence still records WHY nothing was
    // removed, so a reviewer never confuses "preserved" with "forgotten".
    return {
      removed: false,
      detail: `worktree preserved at ${relativeRef} for evidence review`,
      at: new Date().toISOString(),
    };
  }

  return { provision, getStatus, preserve, cleanup };
}
