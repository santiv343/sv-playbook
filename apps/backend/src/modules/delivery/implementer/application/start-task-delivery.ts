import { execFile } from "node:child_process";
import { promisify } from "node:util";

import type { GitWorkspacePort } from "../../workspaces/application/git-workspace-port.js";
import { resolveWorkspaceRelativeRef } from "../../workspaces/application/git-workspace-port.js";
import type {
  WorkspaceRecord,
  WorkspacesRepository,
} from "../../workspaces/application/workspaces-repository.js";
import {
  selectAndClaimNextReadyTask,
  type TaskSchedulerRepository,
} from "./task-scheduler.js";

const execFileAsync = promisify(execFile);

// startTaskDelivery (PKG-300, contract §15): SYSTEM-ONLY — the worker
// calls this automatically when no delivery is active and a ready task
// exists (AC8); there is no human button, no CLI trigger. It creates the
// job/attempt/workspace and moves the task `ready -> running`, all driven
// through the SAME job engine (PKG-101) — no second runtime.
//
// `delivery.maxConcurrent`/`delivery.maxAttempts` are read from the
// caller-supplied instance config, never hardcoded here (PRINCIPLE-011).

export interface DeliveryConfig {
  readonly maxConcurrent: number;
  readonly maxAttempts: number;
}

export interface JobCreationPort {
  createJob(input: {
    kind: string;
    input: unknown;
    steps: ReadonlyArray<{ kind: string; input: unknown }>;
  }): Promise<
    | { readonly ok: true; readonly job: { readonly id: string } }
    | { readonly ok: false; readonly reason: string }
  >;
  cancelJob(jobId: string): Promise<void>;
}

export interface ActiveDeliveryCounter {
  countActive(): Promise<number>;
}

export interface StartTaskDeliveryDeps {
  readonly scheduler: TaskSchedulerRepository;
  readonly workspaces: WorkspacesRepository;
  readonly gitWorkspacePort: GitWorkspacePort;
  readonly jobEngine: JobCreationPort;
  readonly activeDeliveries: ActiveDeliveryCounter;
  readonly projectRepoPath: string;
  readonly config: DeliveryConfig;
  readonly now?: () => Date;
  readonly newId?: () => string;
}

export type StartTaskDeliveryResult =
  | {
      readonly ok: true;
      readonly taskId: string;
      readonly workspaceId: string;
      readonly jobId: string;
      readonly relativeRef: string;
    }
  | { readonly ok: false; readonly reason: "delivery-active" }
  | { readonly ok: false; readonly reason: "no-ready-task" }
  | {
      readonly ok: false;
      readonly reason: "job-creation-failed";
      readonly detail: string;
    }
  | {
      readonly ok: false;
      readonly reason: "workspace-provisioning-failed";
      readonly detail: string;
    };

export async function getHeadSha(projectRepoPath: string): Promise<string> {
  const { stdout } = await execFileAsync("git", ["rev-parse", "HEAD"], {
    cwd: projectRepoPath,
  });
  return stdout.trim();
}

export async function startTaskDelivery(
  deps: StartTaskDeliveryDeps,
): Promise<StartTaskDeliveryResult> {
  const now = deps.now ?? (() => new Date());
  const newId = deps.newId ?? (() => crypto.randomUUID());

  // AC8/AC1: respect the configured single-active-delivery limit BEFORE
  // touching any task. No delivery is active and a ready task exists is
  // the ONLY condition that starts a new one.
  const activeCount = await deps.activeDeliveries.countActive();
  if (activeCount >= deps.config.maxConcurrent) {
    return { ok: false, reason: "delivery-active" };
  }

  // AC10: selection + CAS claim, in total order, dependencies satisfied.
  const claimed = await selectAndClaimNextReadyTask(deps.scheduler, undefined);
  if (!claimed) {
    return { ok: false, reason: "no-ready-task" };
  }

  const attemptId = newId();

  const jobResult = await deps.jobEngine.createJob({
    kind: "task-delivery",
    input: { taskId: claimed.id, attemptId },
    steps: [
      {
        kind: "delivery.implementer-turn-v1",
        input: { taskId: claimed.id, attemptId },
      },
    ],
  });
  if (!jobResult.ok) {
    // job creation failed AFTER the task was already CAS-claimed to
    // `running`. This is a deterministic-input failure (unknown effect
    // kind / invalid step input at deployment time), never a transient
    // one, so it is not silently retried here — it is a documented
    // residual risk (receipt): a genuine compensation path (reverting the
    // task to `ready`) is deferred to whichever package wires this into
    // the worker loop's composition root, since this package's write
    // scope does not include a tasks-module write API beyond the CAS
    // claim itself.
    return {
      ok: false,
      reason: "job-creation-failed",
      detail: jobResult.reason,
    };
  }

  const baseSha = await getHeadSha(deps.projectRepoPath);
  try {
    const provisioned = await deps.gitWorkspacePort.provision({
      projectRepoPath: deps.projectRepoPath,
      taskId: claimed.id,
      attemptId,
      baseSha,
    });

    const workspaceId = newId();
    const record: WorkspaceRecord = {
      id: workspaceId,
      taskId: claimed.id,
      attemptId,
      jobId: jobResult.job.id,
      relativeRef: provisioned.relativeRef,
      baseSha: provisioned.baseSha,
      targetSha: null,
      status: "active",
      version: 1,
      leaseOwner: null,
      leaseExpiresAt: null,
      cleanupEvidence: null,
      createdAt: now(),
      updatedAt: now(),
    };
    await deps.workspaces.insert(undefined, record);

    return {
      ok: true,
      taskId: claimed.id,
      workspaceId,
      jobId: jobResult.job.id,
      relativeRef: provisioned.relativeRef,
    };
  } catch (error) {
    await deps.jobEngine.cancelJob(jobResult.job.id);
    const message = error instanceof Error ? error.message : String(error);
    return {
      ok: false,
      reason: "workspace-provisioning-failed",
      detail: message,
    };
  }
}

export { resolveWorkspaceRelativeRef };
