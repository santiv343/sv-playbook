import type {
  CandidateRecord,
  CandidateStatus,
} from "@sv-playbook/contracts/delivery/candidates";

// CandidatesRepository (PKG-301, AC7): `createCandidateAndAdvanceTask`
// inserts the fully-populated (already-verified-or-failed) candidate row
// AND performs the task's status transition (`running -> review` on
// success, `running -> ready`/`running -> blocked` on a failed-but-decided
// verify) inside ONE database transaction, using the SAME CAS
// (compare-and-swap on `version`) pattern PKG-300's task scheduler uses —
// never a read-then-write sequence. If the CAS predicate does not match
// (task moved/version changed concurrently), the WHOLE transaction rolls
// back: no orphan candidate row is ever left behind, and the task is never
// observably in a new status without its candidate durably present.
export interface CandidateInsert {
  readonly id: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly taskVersion: number;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly planArtifactId: string;
  readonly baseSha: string;
  readonly expectedTargetSha: string | null;
  readonly candidateSha: string;
  readonly diffDigest: string;
  readonly workspaceRelativeRef: string;
  readonly producerAttemptId: string;
  readonly producerSessionId: string;
  readonly status: CandidateStatus;
  readonly verifyCommand: string;
  readonly verifyConfigDigest: string;
  readonly verifyExitCode: number;
  readonly verifyStartedAt: string;
  readonly verifyFinishedAt: string;
  readonly verifyOutputRef: string;
  readonly verifyOutputTruncated: boolean;
  readonly createdAt: string;
}

export type TaskAdvanceStatus = "review" | "ready" | "blocked";

export type CreateCandidateAndAdvanceTaskResult =
  | {
      readonly ok: true;
      readonly candidate: CandidateRecord;
      readonly taskStatus: TaskAdvanceStatus;
    }
  | { readonly ok: false; readonly reason: "task-version-conflict" };

export interface CandidatesRepository {
  createCandidateAndAdvanceTask(input: {
    readonly candidate: CandidateInsert;
    readonly expectedTaskVersion: number;
    readonly taskStatus: TaskAdvanceStatus;
  }): Promise<CreateCandidateAndAdvanceTaskResult>;

  getCandidate(candidateId: string): Promise<CandidateRecord | null>;

  listCandidatesForTask(taskId: string): Promise<readonly CandidateRecord[]>;
}
