import type { WriteScopeCheckResult } from "@sv-playbook/contracts/delivery/implementer";
import type { VerificationConfig } from "@sv-playbook/contracts/delivery/verification";

import { computeWriteSet } from "../../implementer/application/git-write-set.js";
import { checkWriteScope } from "../../implementer/application/write-scope-checker.js";
import {
  decideRetryOrBlock,
  type RetryOrBlockDecision,
} from "../../implementer/application/retry-policy.js";
import type { GitCandidateWriterPort } from "./git-candidate-writer.js";
import type { VerificationPort } from "../../verification/application/verification-port.js";
import type {
  CandidateInsert,
  CandidatesRepository,
  CreateCandidateAndAdvanceTaskResult,
} from "./candidates-repository.js";

// createCandidate (PKG-301): the single orchestration path from "workspace
// with changes" to a durable, verified (or verify-failed) candidate row,
// reusing PKG-300's write-set/scope-check and retry-policy machinery
// rather than re-implementing any of it (PRINCIPLE-011). This is the ONLY
// call site that ever runs a git commit for delivery — the agent process
// never reaches this function.

export interface CreateCandidateInput {
  readonly candidateId: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly taskVersion: number;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly planArtifactId: string;
  readonly baseSha: string;
  readonly expectedTargetSha: string | null;
  readonly workspaceAbsolutePath: string;
  readonly workspaceRelativeRef: string;
  readonly writeScope: readonly string[];
  readonly producerAttemptId: string;
  readonly producerSessionId: string;
  readonly commitMessage: string;
  readonly attemptsUsed: number;
  readonly maxAttempts: number;
  readonly verificationConfig: VerificationConfig;
  readonly configDigest: string;
  readonly now?: () => Date;
}

export type CreateCandidateOutcome =
  | {
      readonly kind: "write-scope-violation";
      readonly result: WriteScopeCheckResult;
    }
  | {
      readonly kind: "verified";
      readonly write: CreateCandidateAndAdvanceTaskResult;
    }
  | {
      readonly kind: "verify-failed-retry";
      readonly retry: Extract<RetryOrBlockDecision, { outcome: "retry" }>;
      readonly write: CreateCandidateAndAdvanceTaskResult;
    }
  | {
      readonly kind: "verify-failed-blocked";
      readonly reasonCode: "attempts-exhausted";
      readonly detail: string;
      readonly write: CreateCandidateAndAdvanceTaskResult;
    }
  | {
      readonly kind: "verify-head-mismatch";
      readonly expectedSha: string;
      readonly actualSha: string;
    };

export interface CreateCandidateDeps {
  readonly gitCandidateWriter: GitCandidateWriterPort;
  readonly verificationPort: VerificationPort;
  readonly candidatesRepository: CandidatesRepository;
}

export async function createCandidate(
  deps: CreateCandidateDeps,
  input: CreateCandidateInput,
): Promise<CreateCandidateOutcome> {
  const now = input.now ?? (() => new Date());

  // AC2: out-of-scope/dirty/untracked paths block candidate creation
  // BEFORE any commit is made — reusing PKG-300's real-git write-set
  // reader and normalized scope checker, never a second diff parser.
  const changedPaths = await computeWriteSet(
    input.workspaceAbsolutePath,
    input.baseSha,
  );
  const scopeResult = checkWriteScope(changedPaths, input.writeScope);
  if (!scopeResult.ok) {
    return { kind: "write-scope-violation", result: scopeResult };
  }

  // AC1: the real commit and its diff digest, produced by the runtime with
  // a system identity — never the agent.
  const { candidateSha, diffDigest } =
    await deps.gitCandidateWriter.createCommit({
      worktreeAbsolutePath: input.workspaceAbsolutePath,
      baseSha: input.baseSha,
      message: input.commitMessage,
    });

  // AC3/AC4: verify runs against the workspace's git state, which the
  // commit above just moved to `candidateSha` — the adapter re-checks HEAD
  // itself and never trusts anything but the real subprocess exit code.
  const verifyResult = await deps.verificationPort.run({
    worktreeAbsolutePath: input.workspaceAbsolutePath,
    candidateSha,
    config: input.verificationConfig,
  });
  if (!verifyResult.ok) {
    return {
      kind: "verify-head-mismatch",
      expectedSha: verifyResult.expectedSha,
      actualSha: verifyResult.actualSha,
    };
  }

  const candidate: CandidateInsert = {
    id: input.candidateId,
    taskId: input.taskId,
    attemptId: input.attemptId,
    taskVersion: input.taskVersion,
    intentVersion: input.intentVersion,
    intentDigest: input.intentDigest,
    planArtifactId: input.planArtifactId,
    baseSha: input.baseSha,
    expectedTargetSha: input.expectedTargetSha,
    candidateSha,
    diffDigest,
    workspaceRelativeRef: input.workspaceRelativeRef,
    producerAttemptId: input.producerAttemptId,
    producerSessionId: input.producerSessionId,
    status: verifyResult.passed ? "verified" : "verify-failed",
    verifyCommand: input.verificationConfig.command,
    verifyConfigDigest: input.configDigest,
    verifyExitCode: verifyResult.exitCode,
    verifyStartedAt: verifyResult.startedAt,
    verifyFinishedAt: verifyResult.finishedAt,
    verifyOutputRef: verifyResult.outputRef,
    verifyOutputTruncated: verifyResult.outputTruncated,
    createdAt: now().toISOString(),
  };

  if (verifyResult.passed) {
    // AC7: candidate insert and running->review happen in ONE transaction.
    const write = await deps.candidatesRepository.createCandidateAndAdvanceTask(
      {
        candidate,
        expectedTaskVersion: input.taskVersion,
        taskStatus: "review",
      },
    );
    return { kind: "verified", write };
  }

  // AC8/AC9: verify failed — reuse PKG-300's retry-vs-blocked decision
  // verbatim, never a second version of this policy.
  const decision = decideRetryOrBlock({
    attemptsUsed: input.attemptsUsed,
    maxAttempts: input.maxAttempts,
  });

  if (decision.outcome === "retry") {
    const write = await deps.candidatesRepository.createCandidateAndAdvanceTask(
      {
        candidate,
        expectedTaskVersion: input.taskVersion,
        taskStatus: "ready",
      },
    );
    return { kind: "verify-failed-retry", retry: decision, write };
  }

  const write = await deps.candidatesRepository.createCandidateAndAdvanceTask({
    candidate,
    expectedTaskVersion: input.taskVersion,
    taskStatus: "blocked",
  });
  return {
    kind: "verify-failed-blocked",
    reasonCode: "attempts-exhausted",
    detail: decision.reason,
    write,
  };
}
