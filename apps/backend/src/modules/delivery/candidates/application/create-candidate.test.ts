import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { GitCandidateWriterPort } from "./git-candidate-writer.js";
import type { VerificationPort } from "../../verification/application/verification-port.js";
import type {
  CandidatesRepository,
  CreateCandidateAndAdvanceTaskResult,
} from "./candidates-repository.js";
import {
  createCandidate,
  type CreateCandidateInput,
} from "./create-candidate.js";

const execFileAsync = promisify(execFile);

async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

function fakeWriter(candidateSha: string): GitCandidateWriterPort {
  return {
    async createCommit() {
      return { candidateSha, diffDigest: "d".repeat(64) };
    },
  };
}

function fakeVerification(passed: boolean): VerificationPort {
  return {
    async run() {
      return {
        ok: true,
        exitCode: passed ? 0 : 1,
        passed,
        startedAt: "2026-07-26T00:00:00.000Z",
        finishedAt: "2026-07-26T00:00:01.000Z",
        outputRef: "/tmp/out.log",
        outputTruncated: false,
      };
    },
  };
}

function fakeRepository(): CandidatesRepository & {
  calls: Array<{ taskStatus: string; status: string }>;
} {
  const calls: Array<{ taskStatus: string; status: string }> = [];
  return {
    calls,
    async createCandidateAndAdvanceTask(input) {
      calls.push({
        taskStatus: input.taskStatus,
        status: input.candidate.status,
      });
      const result: CreateCandidateAndAdvanceTaskResult = {
        ok: true,
        candidate: {
          id: input.candidate.id,
          taskId: input.candidate.taskId,
          attemptId: input.candidate.attemptId,
          taskVersion: input.candidate.taskVersion,
          intentVersion: input.candidate.intentVersion,
          intentDigest: input.candidate.intentDigest,
          planArtifactId: input.candidate.planArtifactId,
          baseSha: input.candidate.baseSha,
          expectedTargetSha: input.candidate.expectedTargetSha,
          candidateSha: input.candidate.candidateSha,
          diffDigest: input.candidate.diffDigest,
          workspaceRelativeRef: input.candidate.workspaceRelativeRef,
          producerAttemptId: input.candidate.producerAttemptId,
          producerSessionId: input.candidate.producerSessionId,
          status: input.candidate.status,
          verifyReceipt: {
            command: input.candidate.verifyCommand,
            configDigest: input.candidate.verifyConfigDigest,
            candidateSha: input.candidate.candidateSha,
            exitCode: input.candidate.verifyExitCode,
            startedAt: input.candidate.verifyStartedAt,
            finishedAt: input.candidate.verifyFinishedAt,
            outputRef: input.candidate.verifyOutputRef,
            outputTruncated: input.candidate.verifyOutputTruncated,
          },
          createdAt: input.candidate.createdAt,
        },
        taskStatus: input.taskStatus,
      };
      return result;
    },
    async getCandidate() {
      return null;
    },
    async listCandidatesForTask() {
      return [];
    },
  };
}

describe("createCandidate", () => {
  let repoPath: string;
  let baseSha: string;

  beforeEach(async () => {
    repoPath = await fs.mkdtemp(path.join(os.tmpdir(), "svp-pkg301-create-"));
    await git(repoPath, ["init", "-q"]);
    await git(repoPath, ["config", "user.email", "test@example.com"]);
    await git(repoPath, ["config", "user.name", "Test"]);
    await fs.mkdir(path.join(repoPath, "apps", "backend"), { recursive: true });
    await fs.writeFile(
      path.join(repoPath, "apps", "backend", "existing.ts"),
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

  function baseInput(
    overrides: Partial<CreateCandidateInput> = {},
  ): CreateCandidateInput {
    return {
      candidateId: crypto.randomUUID(),
      taskId: crypto.randomUUID(),
      attemptId: crypto.randomUUID(),
      taskVersion: 1,
      intentVersion: 1,
      intentDigest: "b".repeat(64),
      planArtifactId: crypto.randomUUID(),
      baseSha,
      expectedTargetSha: null,
      workspaceAbsolutePath: repoPath,
      workspaceRelativeRef: ".worktrees/task/attempt",
      writeScope: ["apps/backend"],
      producerAttemptId: crypto.randomUUID(),
      producerSessionId: "session-1",
      commitMessage: "candidate",
      attemptsUsed: 0,
      maxAttempts: 3,
      verificationConfig: {
        command: "true",
        args: [],
        cwd: repoPath,
        timeoutMs: 5000,
      },
      configDigest: "e".repeat(64),
      ...overrides,
    };
  }

  it("AC2: an out-of-scope change blocks candidate creation BEFORE any commit is made", async () => {
    await fs.mkdir(path.join(repoPath, "apps", "frontend"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(repoPath, "apps", "frontend", "escape.ts"),
      "// escape\n",
      "utf8",
    );

    const repository = fakeRepository();
    const outcome = await createCandidate(
      {
        gitCandidateWriter: fakeWriter("c".repeat(40)),
        verificationPort: fakeVerification(true),
        candidatesRepository: repository,
      },
      baseInput(),
    );

    expect(outcome.kind).toBe("write-scope-violation");
    expect(repository.calls).toHaveLength(0);
    // No commit was made — HEAD is still base.
    expect(await git(repoPath, ["rev-parse", "HEAD"])).toBe(baseSha);
  });

  it("AC3/AC7: a passing verify moves the task straight to review, atomically with the candidate", async () => {
    const repository = fakeRepository();
    const outcome = await createCandidate(
      {
        gitCandidateWriter: fakeWriter("c".repeat(40)),
        verificationPort: fakeVerification(true),
        candidatesRepository: repository,
      },
      baseInput(),
    );

    expect(outcome.kind).toBe("verified");
    expect(repository.calls).toEqual([
      { taskStatus: "review", status: "verified" },
    ]);
  });

  it("AC8/AC9: a failing verify with retry budget remaining returns the task to ready, never to review", async () => {
    const repository = fakeRepository();
    const outcome = await createCandidate(
      {
        gitCandidateWriter: fakeWriter("c".repeat(40)),
        verificationPort: fakeVerification(false),
        candidatesRepository: repository,
      },
      baseInput({ attemptsUsed: 0, maxAttempts: 3 }),
    );

    expect(outcome.kind).toBe("verify-failed-retry");
    expect(repository.calls).toEqual([
      { taskStatus: "ready", status: "verify-failed" },
    ]);
  });

  it("AC9: attempts exhausted blocks the task with a stable 'attempts-exhausted' reason code", async () => {
    const repository = fakeRepository();
    const outcome = await createCandidate(
      {
        gitCandidateWriter: fakeWriter("c".repeat(40)),
        verificationPort: fakeVerification(false),
        candidatesRepository: repository,
      },
      baseInput({ attemptsUsed: 3, maxAttempts: 3 }),
    );

    expect(outcome.kind).toBe("verify-failed-blocked");
    if (outcome.kind === "verify-failed-blocked") {
      expect(outcome.reasonCode).toBe("attempts-exhausted");
      expect(outcome.detail).toMatch(/attempt budget exhausted/);
    }
    expect(repository.calls).toEqual([
      { taskStatus: "blocked", status: "verify-failed" },
    ]);
  });
});
