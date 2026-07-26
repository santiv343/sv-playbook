import type { WorkspaceStatus } from "@sv-playbook/contracts/delivery/workspaces";

// Opaque at this layer, same convention as jobs' JobsExecutor (contract §3:
// no Kysely import outside infrastructure).
export type WorkspacesExecutorHandle = unknown;

export interface WorkspaceRecord {
  readonly id: string;
  readonly taskId: string;
  readonly attemptId: string;
  readonly jobId: string;
  readonly relativeRef: string;
  readonly baseSha: string;
  readonly targetSha: string | null;
  readonly status: WorkspaceStatus;
  readonly version: number;
  readonly leaseOwner: string | null;
  readonly leaseExpiresAt: Date | null;
  readonly cleanupEvidence: unknown;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export interface WorkspacesRepository {
  insert(
    exec: WorkspacesExecutorHandle,
    record: WorkspaceRecord,
  ): Promise<void>;
  getById(
    id: string,
    exec?: WorkspacesExecutorHandle,
  ): Promise<WorkspaceRecord | null>;
  getByTaskId(
    taskId: string,
    exec?: WorkspacesExecutorHandle,
  ): Promise<WorkspaceRecord | null>;
  // CAS transition, mirroring jobs' transitionStep pattern: fails silently
  // (returns null) on a stale version/status so the caller can decide
  // whether that is a genuine race or a stale read.
  transitionStatus(
    exec: WorkspacesExecutorHandle,
    input: {
      id: string;
      expectedVersion: number;
      to: WorkspaceStatus;
      patch?: {
        targetSha?: string | null;
        leaseOwner?: string | null;
        leaseExpiresAt?: Date | null;
        cleanupEvidence?: unknown;
      };
    },
  ): Promise<WorkspaceRecord | null>;
}
