import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createNodeVerificationAdapter } from "./node-verification-adapter.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

// AC3/AC4: verify must run with HEAD=candidate SHA, and the ONLY signal
// for pass/fail is the real subprocess exit code — never anything an
// agent could claim.
describe("createNodeVerificationAdapter (real git + real subprocess)", () => {
  let repoPath: string;
  let candidateSha: string;

  beforeEach(async () => {
    repoPath = await fs.mkdtemp(path.join(os.tmpdir(), "svp-pkg301-verify-"));
    await git(repoPath, ["init", "-q"]);
    await git(repoPath, ["config", "user.email", "test@example.com"]);
    await git(repoPath, ["config", "user.name", "Test"]);
    await fs.writeFile(path.join(repoPath, "file.txt"), "content\n", "utf8");
    await git(repoPath, ["add", "."]);
    await git(repoPath, ["commit", "-q", "-m", "candidate"]);
    candidateSha = await git(repoPath, ["rev-parse", "HEAD"]);
  });

  afterEach(async () => {
    await fs.rm(repoPath, { recursive: true, force: true });
  });

  it("AC3: refuses to run when HEAD is not the exact candidate SHA (stop-condition guard)", async () => {
    // Move HEAD away from the candidate (simulating a live working tree
    // that drifted, or the wrong SHA being passed in).
    await fs.writeFile(path.join(repoPath, "file2.txt"), "more\n", "utf8");
    await git(repoPath, ["add", "."]);
    await git(repoPath, ["commit", "-q", "-m", "drifted"]);

    const adapter = createNodeVerificationAdapter();
    const result = await adapter.run({
      worktreeAbsolutePath: repoPath,
      candidateSha, // stale — HEAD has moved past it
      config: {
        command: "node",
        args: ["-e", "process.exit(0)"],
        cwd: repoPath,
        timeoutMs: 10_000,
      },
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("head-mismatch");
      expect(result.expectedSha).toBe(candidateSha);
    }
  });

  it("AC4: a real zero exit code passes, regardless of what stdout claims", async () => {
    const adapter = createNodeVerificationAdapter();
    const result = await adapter.run({
      worktreeAbsolutePath: repoPath,
      candidateSha,
      config: {
        command: "node",
        args: ["-e", "console.log('all good'); process.exit(0)"],
        cwd: repoPath,
        timeoutMs: 10_000,
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.exitCode).toBe(0);
      expect(result.passed).toBe(true);
    }
  });

  it("AC4: agent-reported success in stdout does NOT count — a nonzero real exit code always fails", async () => {
    const adapter = createNodeVerificationAdapter();
    const result = await adapter.run({
      worktreeAbsolutePath: repoPath,
      candidateSha,
      config: {
        command: "node",
        // Prints a claim of success, but the REAL exit code is 1 — the
        // exact defect class AC4 forbids trusting.
        args: [
          "-e",
          "console.log(JSON.stringify({ agentReportedSuccess: true })); process.exit(1)",
        ],
        cwd: repoPath,
        timeoutMs: 10_000,
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.exitCode).toBe(1);
      expect(result.passed).toBe(false);
    }
  });

  it("writes a size-capped output reference file next to the workspace", async () => {
    const adapter = createNodeVerificationAdapter();
    const result = await adapter.run({
      worktreeAbsolutePath: repoPath,
      candidateSha,
      config: {
        command: "node",
        args: ["-e", "console.log('hello'); process.exit(0)"],
        cwd: repoPath,
        timeoutMs: 10_000,
      },
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      const contents = await fs.readFile(result.outputRef, "utf8");
      expect(contents).toContain("hello");
      expect(result.outputTruncated).toBe(false);
    }
  });
});
