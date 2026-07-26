import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createNodeGitWorkspaceAdapter } from "./node-git-workspace-adapter.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

// Real git worktree provisioning (PKG-300, AC2/AC4): every test here drives
// an ACTUAL git repository and ACTUAL `git worktree` commands, never a
// simulated path. Cleanup runs in `afterEach` (not just happy path) so a
// failing assertion never leaks a temp repo.

describe("createNodeGitWorkspaceAdapter (real git)", () => {
  let projectRepoPath: string;
  let baseSha: string;

  beforeEach(async () => {
    projectRepoPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "svp-pkg300-repo-"),
    );
    await git(projectRepoPath, ["init", "-q"]);
    await git(projectRepoPath, ["config", "user.email", "test@example.com"]);
    await git(projectRepoPath, ["config", "user.name", "Test"]);
    await fs.writeFile(
      path.join(projectRepoPath, "README.md"),
      "hello\n",
      "utf8",
    );
    await git(projectRepoPath, ["add", "."]);
    await git(projectRepoPath, ["commit", "-q", "-m", "initial"]);
    baseSha = await git(projectRepoPath, ["rev-parse", "HEAD"]);
  });

  afterEach(async () => {
    await fs.rm(projectRepoPath, { recursive: true, force: true });
  });

  it("provisions a real worktree at .worktrees/<task>/<attempt>", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const taskId = "task-alpha";
    const attemptId = "attempt-1";

    const result = await adapter.provision({
      projectRepoPath,
      taskId,
      attemptId,
      baseSha,
    });

    expect(result.relativeRef).toBe(`.worktrees/${taskId}/${attemptId}`);
    const stat = await fs.stat(result.absolutePath);
    expect(stat.isDirectory()).toBe(true);
    // Prove it is a REAL git worktree, not a plain directory copy: HEAD in
    // the worktree resolves via git itself.
    const worktreeHead = await git(result.absolutePath, ["rev-parse", "HEAD"]);
    expect(worktreeHead).toBe(baseSha);

    const list = await git(projectRepoPath, ["worktree", "list"]);
    expect(list).toContain(result.relativeRef);
  });

  it("getStatus reports exists=true and the current HEAD for a provisioned worktree", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const provisioned = await adapter.provision({
      projectRepoPath,
      taskId: "task-beta",
      attemptId: "attempt-1",
      baseSha,
    });

    const status = await adapter.getStatus(
      projectRepoPath,
      provisioned.relativeRef,
    );
    expect(status.exists).toBe(true);
    expect(status.currentSha).toBe(baseSha);
  });

  it("getStatus reports exists=false for a ref that was never provisioned", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const status = await adapter.getStatus(
      projectRepoPath,
      ".worktrees/never/provisioned",
    );
    expect(status.exists).toBe(false);
    expect(status.currentSha).toBeNull();
  });

  it("cleanup really removes the worktree via `git worktree remove`", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const provisioned = await adapter.provision({
      projectRepoPath,
      taskId: "task-gamma",
      attemptId: "attempt-1",
      baseSha,
    });

    const evidence = await adapter.cleanup(
      projectRepoPath,
      provisioned.relativeRef,
    );
    expect(evidence.removed).toBe(true);

    const list = await git(projectRepoPath, ["worktree", "list"]);
    expect(list).not.toContain(provisioned.relativeRef);
    await expect(fs.stat(provisioned.absolutePath)).rejects.toThrow();
  });

  it("cleanup returns removed=false with evidence when the worktree does not exist", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const evidence = await adapter.cleanup(
      projectRepoPath,
      ".worktrees/never/provisioned",
    );
    expect(evidence.removed).toBe(false);
    expect(evidence.detail).toContain("never/provisioned");
  });

  it("preserve leaves the worktree on disk and records why", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const provisioned = await adapter.provision({
      projectRepoPath,
      taskId: "task-delta",
      attemptId: "attempt-1",
      baseSha,
    });

    const evidence = await adapter.preserve(
      projectRepoPath,
      provisioned.relativeRef,
    );
    expect(evidence.removed).toBe(false);
    const stat = await fs.stat(provisioned.absolutePath);
    expect(stat.isDirectory()).toBe(true);

    // Cleanup for real so the temp dir doesn't leak.
    await adapter.cleanup(projectRepoPath, provisioned.relativeRef);
  });
});
