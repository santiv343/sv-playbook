import { execFile } from "node:child_process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

// Reads the ACTUAL write-set of a worktree after an agent process exits
// (PKG-300, PRINCIPLE-001): tracked changes vs `baseSha` plus untracked
// new files, both via real `git` calls — never the agent's self-reported
// list of files it claims to have touched.
export async function computeWriteSet(
  worktreeAbsolutePath: string,
  baseSha: string,
): Promise<string[]> {
  const [diffResult, untrackedResult] = await Promise.all([
    execFileAsync("git", ["diff", "--name-only", baseSha, "--", "."], {
      cwd: worktreeAbsolutePath,
    }),
    execFileAsync("git", ["ls-files", "--others", "--exclude-standard"], {
      cwd: worktreeAbsolutePath,
    }),
  ]);
  const diffPaths = diffResult.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const untrackedPaths = untrackedResult.stdout
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return [...new Set([...diffPaths, ...untrackedPaths])].sort();
}
