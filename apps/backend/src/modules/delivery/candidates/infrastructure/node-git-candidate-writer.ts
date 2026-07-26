import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import {
  CANDIDATE_COMMIT_IDENTITY,
  type GitCandidateWriterInput,
  type GitCandidateWriterPort,
  type GitCandidateWriterResult,
} from "../application/git-candidate-writer.js";

const execFileAsync = promisify(execFile);

async function git(
  cwd: string,
  args: readonly string[],
  env?: NodeJS.ProcessEnv,
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync("git", args as string[], {
    cwd,
    env: env ? { ...process.env, ...env } : process.env,
    maxBuffer: 16 * 1024 * 1024,
  });
}

// Real `git add -A` + `git commit` with a fixed system identity (PKG-301).
// The agent process never runs this — only the runtime, from this adapter.
export function createNodeGitCandidateWriter(): GitCandidateWriterPort {
  async function createCommit(
    input: GitCandidateWriterInput,
  ): Promise<GitCandidateWriterResult> {
    await git(input.worktreeAbsolutePath, ["add", "-A"]);
    const identityEnv = {
      GIT_AUTHOR_NAME: CANDIDATE_COMMIT_IDENTITY.name,
      GIT_AUTHOR_EMAIL: CANDIDATE_COMMIT_IDENTITY.email,
      GIT_COMMITTER_NAME: CANDIDATE_COMMIT_IDENTITY.name,
      GIT_COMMITTER_EMAIL: CANDIDATE_COMMIT_IDENTITY.email,
    };
    await git(
      input.worktreeAbsolutePath,
      ["commit", "--no-verify", "--allow-empty", "-m", input.message],
      identityEnv,
    );
    const { stdout: shaOut } = await git(input.worktreeAbsolutePath, [
      "rev-parse",
      "HEAD",
    ]);
    const candidateSha = shaOut.trim();
    const { stdout: diffOut } = await git(input.worktreeAbsolutePath, [
      "diff",
      "--binary",
      input.baseSha,
      candidateSha,
    ]);
    const diffDigest = createHash("sha256")
      .update(diffOut, "utf8")
      .digest("hex");
    return { candidateSha, diffDigest };
  }

  return { createCommit };
}
