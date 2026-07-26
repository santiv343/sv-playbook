import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkWriteScope } from "./write-scope-checker.js";
import { computeWriteSet } from "./git-write-set.js";
import { createNodeGitWorkspaceAdapter } from "../../workspaces/infrastructure/node-git-workspace-adapter.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

// End-to-end escape detection against a REAL git worktree (PKG-300, AC5):
// provision a real worktree, make real filesystem changes (in-scope,
// out-of-scope and sibling-directory), read the real write-set via git,
// and check it against the declared scope. No fakes for the git layer.

describe("computeWriteSet + checkWriteScope (real git worktree)", () => {
  let projectRepoPath: string;
  let baseSha: string;

  beforeEach(async () => {
    projectRepoPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "svp-pkg300-writeset-"),
    );
    await git(projectRepoPath, ["init", "-q"]);
    await git(projectRepoPath, ["config", "user.email", "test@example.com"]);
    await git(projectRepoPath, ["config", "user.name", "Test"]);
    await fs.mkdir(path.join(projectRepoPath, "apps", "backend"), {
      recursive: true,
    });
    await fs.mkdir(path.join(projectRepoPath, "apps", "frontend"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(projectRepoPath, "apps", "backend", "existing.ts"),
      "// existing\n",
      "utf8",
    );
    await git(projectRepoPath, ["add", "."]);
    await git(projectRepoPath, ["commit", "-q", "-m", "initial"]);
    baseSha = await git(projectRepoPath, ["rev-parse", "HEAD"]);
  });

  afterEach(async () => {
    await fs.rm(projectRepoPath, { recursive: true, force: true });
  });

  it("an in-scope change alone passes", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const provisioned = await adapter.provision({
      projectRepoPath,
      taskId: "task-inscope",
      attemptId: "attempt-1",
      baseSha,
    });

    await fs.writeFile(
      path.join(provisioned.absolutePath, "apps", "backend", "new-file.ts"),
      "// new\n",
      "utf8",
    );

    const writeSet = await computeWriteSet(provisioned.absolutePath, baseSha);
    expect(writeSet).toContain("apps/backend/new-file.ts");

    const result = checkWriteScope(writeSet, ["apps/backend"]);
    expect(result.ok).toBe(true);

    await adapter.cleanup(projectRepoPath, provisioned.relativeRef);
  });

  it("a sibling-directory escape is detected with evidence, blocking the change", async () => {
    const adapter = createNodeGitWorkspaceAdapter();
    const provisioned = await adapter.provision({
      projectRepoPath,
      taskId: "task-escape",
      attemptId: "attempt-1",
      baseSha,
    });

    // The task's write scope is apps/backend only; the (mis)behaving
    // implementer process also writes into apps/frontend.
    await fs.writeFile(
      path.join(provisioned.absolutePath, "apps", "backend", "ok.ts"),
      "// ok\n",
      "utf8",
    );
    await fs.mkdir(path.join(provisioned.absolutePath, "apps", "frontend"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(provisioned.absolutePath, "apps", "frontend", "escape.ts"),
      "// escape\n",
      "utf8",
    );

    const writeSet = await computeWriteSet(provisioned.absolutePath, baseSha);
    const result = checkWriteScope(writeSet, ["apps/backend"]);

    expect(result.ok).toBe(false);
    expect(result.violations).toEqual([
      { path: "apps/frontend/escape.ts", reason: "sibling-directory" },
    ]);
    // Evidence proves the in-scope file was still seen (not silently
    // dropped) even though the overall check blocks the delivery.
    expect(result.changedPaths).toContain("apps/backend/ok.ts");

    await adapter.cleanup(projectRepoPath, provisioned.relativeRef);
  });
});
