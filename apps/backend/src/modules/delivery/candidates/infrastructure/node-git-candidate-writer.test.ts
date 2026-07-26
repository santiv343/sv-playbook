import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { CANDIDATE_COMMIT_IDENTITY } from "../application/git-candidate-writer.js";
import { createNodeGitCandidateWriter } from "./node-git-candidate-writer.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

// AC1: the candidate SHA/diff are produced by a REAL git commit, with a
// fixed SYSTEM identity — never anything the agent controls (the package's
// named stop condition).
describe("createNodeGitCandidateWriter (real git)", () => {
  let repoPath: string;
  let baseSha: string;

  beforeEach(async () => {
    repoPath = await fs.mkdtemp(path.join(os.tmpdir(), "svp-pkg301-writer-"));
    await git(repoPath, ["init", "-q"]);
    await git(repoPath, ["config", "user.email", "agent@example.com"]);
    await git(repoPath, ["config", "user.name", "Agent Persona"]);
    await fs.writeFile(
      path.join(repoPath, "existing.txt"),
      "// base\n",
      "utf8",
    );
    await git(repoPath, ["add", "."]);
    await git(repoPath, ["commit", "-q", "-m", "initial"]);
    baseSha = await git(repoPath, ["rev-parse", "HEAD"]);
  });

  afterEach(async () => {
    await fs.rm(repoPath, { recursive: true, force: true });
  });

  it("creates a real commit whose SHA differs from base, with the SYSTEM identity, never the agent's", async () => {
    await fs.writeFile(path.join(repoPath, "new-file.txt"), "// new\n", "utf8");

    const writer = createNodeGitCandidateWriter();
    const result = await writer.createCommit({
      worktreeAbsolutePath: repoPath,
      baseSha,
      message: "candidate commit",
    });

    expect(result.candidateSha).toMatch(/^[0-9a-f]{40}$/);
    expect(result.candidateSha).not.toBe(baseSha);

    const authorLine = await git(repoPath, [
      "log",
      "-1",
      "--format=%an <%ae>",
      result.candidateSha,
    ]);
    // The commit identity is the fixed runtime identity — NOT the
    // repo-local "Agent Persona" identity configured above, proving the
    // commit is never attributed to whatever identity the agent process
    // might have configured.
    expect(authorLine).toBe(
      `${CANDIDATE_COMMIT_IDENTITY.name} <${CANDIDATE_COMMIT_IDENTITY.email}>`,
    );

    const headSha = await git(repoPath, ["rev-parse", "HEAD"]);
    expect(headSha).toBe(result.candidateSha);
  });

  it("produces a diff digest that reproduces the actual authorized change (AC1) and is deterministic for the same diff", async () => {
    await fs.writeFile(path.join(repoPath, "new-file.txt"), "// new\n", "utf8");
    const writer = createNodeGitCandidateWriter();
    const first = await writer.createCommit({
      worktreeAbsolutePath: repoPath,
      baseSha,
      message: "candidate commit",
    });

    // A second, independent repo with the identical base + identical
    // change must produce the identical diff digest (the digest reflects
    // the actual diff content, not incidental commit metadata).
    const repoPath2 = await fs.mkdtemp(
      path.join(os.tmpdir(), "svp-pkg301-writer-2-"),
    );
    try {
      await git(repoPath2, ["init", "-q"]);
      await git(repoPath2, ["config", "user.email", "x@example.com"]);
      await git(repoPath2, ["config", "user.name", "X"]);
      await fs.writeFile(
        path.join(repoPath2, "existing.txt"),
        "// base\n",
        "utf8",
      );
      await git(repoPath2, ["add", "."]);
      await git(repoPath2, ["commit", "-q", "-m", "initial"]);
      const baseSha2 = await git(repoPath2, ["rev-parse", "HEAD"]);
      await fs.writeFile(
        path.join(repoPath2, "new-file.txt"),
        "// new\n",
        "utf8",
      );
      const second = await writer.createCommit({
        worktreeAbsolutePath: repoPath2,
        baseSha: baseSha2,
        message: "candidate commit",
      });
      expect(second.diffDigest).toBe(first.diffDigest);
    } finally {
      await fs.rm(repoPath2, { recursive: true, force: true });
    }
  });
});
