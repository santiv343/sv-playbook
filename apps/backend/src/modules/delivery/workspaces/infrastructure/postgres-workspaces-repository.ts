import type { ExpressionBuilder } from "kysely";

import type {
  WorkspaceRecord,
  WorkspacesRepository,
} from "../application/workspaces-repository.js";
import type {
  WorkspacesDatabase,
  WorkspacesDatabaseSchema,
  WorkspacesExecutor,
} from "./workspaces-database.js";

function rowToRecord(row: {
  id: string;
  task_id: string;
  attempt_id: string;
  job_id: string;
  relative_ref: string;
  base_sha: string;
  target_sha: string | null;
  status: string;
  version: number;
  lease_owner: string | null;
  lease_expires_at: Date | null;
  cleanup_evidence: unknown;
  created_at: Date;
  updated_at: Date;
}): WorkspaceRecord {
  return {
    id: row.id,
    taskId: row.task_id,
    attemptId: row.attempt_id,
    jobId: row.job_id,
    relativeRef: row.relative_ref,
    baseSha: row.base_sha,
    targetSha: row.target_sha,
    status: row.status as WorkspaceRecord["status"],
    version: row.version,
    leaseOwner: row.lease_owner,
    leaseExpiresAt: row.lease_expires_at,
    cleanupEvidence: row.cleanup_evidence,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createPostgresWorkspacesRepository(
  db: WorkspacesDatabase,
): WorkspacesRepository {
  return {
    async insert(exec, record) {
      const executor = (exec as WorkspacesExecutor | undefined) ?? db;
      await executor
        .insertInto("workspaces")
        .values({
          id: record.id,
          task_id: record.taskId,
          attempt_id: record.attemptId,
          job_id: record.jobId,
          relative_ref: record.relativeRef,
          base_sha: record.baseSha,
          target_sha: record.targetSha,
          status: record.status,
          version: record.version,
          lease_owner: record.leaseOwner,
          lease_expires_at: record.leaseExpiresAt,
          cleanup_evidence: record.cleanupEvidence
            ? JSON.stringify(record.cleanupEvidence)
            : null,
          created_at: record.createdAt,
          updated_at: record.updatedAt,
        })
        .execute();
    },

    async getById(id, exec) {
      const executor = (exec as WorkspacesExecutor | undefined) ?? db;
      const row = await executor
        .selectFrom("workspaces")
        .selectAll()
        .where("id", "=", id)
        .executeTakeFirst();
      return row ? rowToRecord(row) : null;
    },

    async getByTaskId(taskId, exec) {
      const executor = (exec as WorkspacesExecutor | undefined) ?? db;
      const row = await executor
        .selectFrom("workspaces")
        .selectAll()
        .where("task_id", "=", taskId)
        .orderBy("created_at", "desc")
        .executeTakeFirst();
      return row ? rowToRecord(row) : null;
    },

    async transitionStatus(exec, input) {
      const executor = (exec as WorkspacesExecutor | undefined) ?? db;
      const patch: Record<string, unknown> = {
        status: input.to,
        version: (
          eb: ExpressionBuilder<WorkspacesDatabaseSchema, "workspaces">,
        ) => eb("version", "+", 1),
        updated_at: new Date(),
      };
      if (input.patch?.targetSha !== undefined) {
        patch["target_sha"] = input.patch.targetSha;
      }
      if (input.patch?.leaseOwner !== undefined) {
        patch["lease_owner"] = input.patch.leaseOwner;
      }
      if (input.patch?.leaseExpiresAt !== undefined) {
        patch["lease_expires_at"] = input.patch.leaseExpiresAt;
      }
      if (input.patch?.cleanupEvidence !== undefined) {
        patch["cleanup_evidence"] = input.patch.cleanupEvidence
          ? JSON.stringify(input.patch.cleanupEvidence)
          : null;
      }
      const row = await executor
        .updateTable("workspaces")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .set(patch as any)
        .where("id", "=", input.id)
        .where("version", "=", input.expectedVersion)
        .returningAll()
        .executeTakeFirst();
      return row ? rowToRecord(row) : null;
    },
  };
}
