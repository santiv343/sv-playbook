import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createNodeGitWorkspaceAdapter } from "../infrastructure/node-git-workspace-adapter.js";
import { cleanupAndVerify } from "./verify-cleanup.js";

const execFileAsync = promisify(execFile);
async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

// AC4 (process cleanup verified at cancel/timeout), proven against a REAL
// worktree: cleanup is not just attempted, it is confirmed gone.
describe("cleanupAndVerify (real git)", () => {
  let projectRepoPath: string;
  let baseSha: string;

  beforeEach(async () => {
    projectRepoPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "svp-pkg300-verify-cleanup-"),
    );
    await git(projectRepoPath, ["init", "-q"]);
    await git(projectRepoPath, ["config", "user.email", "test@example.com"]);
    await git(projectRepoPath, ["config", "user.name", "Test"]);
    await fs.writeFile(path.join(projectRepoPath, "f.txt"), "x\n", "utf8");
    await git(projectRepoPath, ["add", "."]);
    await git(projectRepoPath, ["commit", "-q", "-m", "initial"]);
    baseSha = await git(projectRepoPath, ["rev-parse", "HEAD"]);
  });

  afterEach(async () => {
    await fs.rm(projectRepoPath, { recursive: true, force: true });
  });

  it("verifies removal actually happened (getStatus confirms exists=false)", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const provisioned = await adapter.provision({
      projectRepoPath,
      taskId: "task-cancel",
      attemptId: "attempt-1",
      baseSha,
    });

    const result = await cleanupAndVerify(
      adapter,
      projectRepoPath,
      provisioned.relativeRef,
    );

    expect(result.evidence.removed).toBe(true);
    expect(result.verified).toBe(true);
  });

  it("reports verified=false when cleanup itself failed (nothing to verify)", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const result = await cleanupAndVerify(
      adapter,
      projectRepoPath,
      ".worktrees/never/provisioned",
    );
    expect(result.evidence.removed).toBe(false);
    expect(result.verified).toBe(false);
  });
});
