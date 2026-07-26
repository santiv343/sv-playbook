import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

import type {
  VerificationPort,
  VerificationRunInput,
  VerificationRunResult,
} from "../application/verification-port.js";

const execFileAsync = promisify(execFile);

// Real `git`/subprocess verification adapter (PKG-301). No fixture, no
// simulated result: `run` always shells out to the real configured
// command and reports the real exit code.
const MAX_OUTPUT_BYTES = 64 * 1024;

async function getHeadSha(worktreeAbsolutePath: string): Promise<string> {
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
    cwd: worktreeAbsolutePath,
  });
  return stdout.trim();
}

export function createNodeVerificationAdapter(): VerificationPort {
  async function run(
    input: VerificationRunInput,
  ): Promise<VerificationRunResult> {
    const actualSha = await getHeadSha(input.worktreeAbsolutePath);
    if (actualSha !== input.candidateSha) {
      return {
        ok: false,
        reason: "head-mismatch",
        expectedSha: input.candidateSha,
        actualSha,
      };
    }

    const startedAt = new Date().toISOString();
    let exitCode: number;
    let combinedOutput: string;
    try {
      const result = await execFileAsync(
        input.config.command,
        input.config.args as string[],
        { cwd: input.config.cwd, timeout: input.config.timeoutMs },
      );
      exitCode = 0;
      combinedOutput = `${result.stdout}${result.stderr}`;
    } catch (error) {
      const err = error as {
        code?: number;
        stdout?: string;
        stderr?: string;
      };
      exitCode = typeof err.code === "number" ? err.code : 1;
      combinedOutput = `${err.stdout ?? ""}${err.stderr ?? ""}`;
    }
    const finishedAt = new Date().toISOString();

    const truncated =
      Buffer.byteLength(combinedOutput, "utf8") > MAX_OUTPUT_BYTES;
    const cappedOutput = truncated
      ? Buffer.from(combinedOutput, "utf8")
          .subarray(0, MAX_OUTPUT_BYTES)
          .toString("utf8")
      : combinedOutput;
    const outputRef = path.join(
      input.worktreeAbsolutePath,
      `.candidate-verify-output-${input.candidateSha}.log`,
    );
    await fs.writeFile(outputRef, cappedOutput, "utf8");

    return {
      ok: true,
      exitCode,
      // The real subprocess exit code is the ONLY signal for pass/fail
      // (AC4) — nothing derived from process stdout content or any
      // agent-reported field.
      passed: exitCode === 0,
      startedAt,
      finishedAt,
      outputRef,
      outputTruncated: truncated,
    };
  }

  return { run };
}
