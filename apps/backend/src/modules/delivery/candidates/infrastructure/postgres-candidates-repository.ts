import type { CandidateRecord } from "@sv-playbook/contracts/delivery/candidates";

import type {
  CandidateInsert,
  CandidatesRepository,
  CreateCandidateAndAdvanceTaskResult,
} from "../application/candidates-repository.js";
import type {
  CandidatesDatabase,
  CandidatesTable,
} from "./candidates-database.js";

function rowToCandidate(row: CandidatesTable): CandidateRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    attemptId: row.attempt_id,
    taskVersion: row.task_version,
    intentVersion: row.intent_version,
    intentDigest: row.intent_digest,
    planArtifactId: row.plan_artifact_id,
    baseSha: row.base_sha,
    expectedTargetSha: row.expected_target_sha,
    candidateSha: row.candidate_sha,
    diffDigest: row.diff_digest,
    workspaceRelativeRef: row.workspace_relative_ref,
    producerAttemptId: row.producer_attempt_id,
    producerSessionId: row.producer_session_id,
    status: row.status as CandidateRecord["status"],
    verifyReceipt: {
      command: row.verify_command,
      configDigest: row.verify_config_digest,
      candidateSha: row.candidate_sha,
      exitCode: row.verify_exit_code,
      startedAt: row.verify_started_at.toISOString(),
      finishedAt: row.verify_finished_at.toISOString(),
      outputRef: row.verify_output_ref,
      outputTruncated: row.verify_output_truncated,
    },
    createdAt: row.created_at.toISOString(),
  };
}

function insertValues(candidate: CandidateInsert) {
  return {
    id: candidate.id,
    task_id: candidate.taskId,
    attempt_id: candidate.attemptId,
    task_version: candidate.taskVersion,
    intent_version: candidate.intentVersion,
    intent_digest: candidate.intentDigest,
    plan_artifact_id: candidate.planArtifactId,
    base_sha: candidate.baseSha,
    expected_target_sha: candidate.expectedTargetSha,
    candidate_sha: candidate.candidateSha,
    diff_digest: candidate.diffDigest,
    workspace_relative_ref: candidate.workspaceRelativeRef,
    producer_attempt_id: candidate.producerAttemptId,
    producer_session_id: candidate.producerSessionId,
    status: candidate.status,
    verify_command: candidate.verifyCommand,
    verify_config_digest: candidate.verifyConfigDigest,
    verify_exit_code: candidate.verifyExitCode,
    verify_started_at: new Date(candidate.verifyStartedAt),
    verify_finished_at: new Date(candidate.verifyFinishedAt),
    verify_output_ref: candidate.verifyOutputRef,
    verify_output_truncated: candidate.verifyOutputTruncated,
    created_at: new Date(candidate.createdAt),
  };
}

export function createPostgresCandidatesRepository(
  db: CandidatesDatabase,
): CandidatesRepository {
  return {
    async createCandidateAndAdvanceTask(
      input,
    ): Promise<CreateCandidateAndAdvanceTaskResult> {
      try {
        return await db.transaction().execute(async (trx) => {
          const inserted = await trx
            .insertInto("candidates")
            .values(insertValues(input.candidate))
            .returningAll()
            .executeTakeFirstOrThrow();

          const updatedTask = await trx
            .updateTable("tasks")
            .set({
              status: input.taskStatus,
              version: (eb) => eb("version", "+", 1),
            })
            .where("id", "=", input.candidate.taskId)
            .where("version", "=", input.expectedTaskVersion)
            .where("status", "=", "running")
            .returningAll()
            .executeTakeFirst();

          if (!updatedTask) {
            // Rolling back also undoes the candidate insert above — the
            // whole point of AC7: no orphan candidate is ever left behind.
            throw new TaskVersionConflictError();
          }

          return {
            ok: true as const,
            candidate: rowToCandidate(inserted),
            taskStatus: input.taskStatus,
          };
        });
      } catch (error) {
        if (error instanceof TaskVersionConflictError) {
          return { ok: false, reason: "task-version-conflict" };
        }
        throw error;
      }
    },

    async getCandidate(candidateId) {
      const row = await db
        .selectFrom("candidates")
        .selectAll()
        .where("id", "=", candidateId)
        .executeTakeFirst();
      return row ? rowToCandidate(row) : null;
    },

    async listCandidatesForTask(taskId) {
      const rows = await db
        .selectFrom("candidates")
        .selectAll()
        .where("task_id", "=", taskId)
        .orderBy("created_at", "asc")
        .execute();
      return rows.map(rowToCandidate);
    },
  };
}

class TaskVersionConflictError extends Error {
  constructor() {
    super("task version conflict");
  }
}

// The VULNERABLE naive alternative the package spec's stop condition
// forbids: a plain two-step insert-then-update with NO shared transaction.
// Kept here only so a test can prove the exact failure mode (an orphan
// candidate row surviving a task-transition conflict) — never used by any
// production code path (same precedent as write-scope-checker.ts's
// `naiveCheckWriteScope`).
export function naiveCreateCandidateThenAdvanceTask(
  db: CandidatesDatabase,
): (input: {
  candidate: CandidateInsert;
  expectedTaskVersion: number;
  taskStatus: "review" | "ready" | "blocked";
}) => Promise<CreateCandidateAndAdvanceTaskResult> {
  return async (input) => {
    const inserted = await db
      .insertInto("candidates")
      .values(insertValues(input.candidate))
      .returningAll()
      .executeTakeFirstOrThrow();

    const updatedTask = await db
      .updateTable("tasks")
      .set({ status: input.taskStatus, version: (eb) => eb("version", "+", 1) })
      .where("id", "=", input.candidate.taskId)
      .where("version", "=", input.expectedTaskVersion)
      .where("status", "=", "running")
      .returningAll()
      .executeTakeFirst();

    if (!updatedTask) {
      // NOTE: the candidate row inserted above is NOT rolled back here —
      // this is the exact orphan-candidate defect AC7 exists to prevent.
      return { ok: false, reason: "task-version-conflict" };
    }
    return {
      ok: true,
      candidate: rowToCandidate(inserted),
      taskStatus: input.taskStatus,
    };
  };
}
