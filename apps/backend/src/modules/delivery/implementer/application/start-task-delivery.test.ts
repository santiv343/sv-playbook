import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  WorkspaceRecord,
  WorkspacesRepository,
} from "../../workspaces/application/workspaces-repository.js";
import type { GitWorkspacePort } from "../../workspaces/application/git-workspace-port.js";
import { resolveWorkspaceRelativeRef } from "../../workspaces/application/git-workspace-port.js";
import type {
  ReadyTaskCandidate,
  TaskSchedulerRepository,
} from "./task-scheduler.js";
import { startTaskDelivery } from "./start-task-delivery.js";

const execFileAsync = promisify(execFile);
async function git(cwd: string, args: string[]): Promise<string> {
  const { stdout } = await execFileAsync("git", args, { cwd });
  return stdout.trim();
}

function fakeCandidate(
  overrides: Partial<ReadyTaskCandidate> = {},
): ReadyTaskCandidate {
  return {
    id: "task-1",
    sprintId: "sprint-1",
    title: "t",
    objective: "o",
    requirements: [],
    acceptance: "a",
    writeScope: ["apps/backend"],
    position: 1,
    version: 1,
    projectId: "project-1",
    intentVersion: 1,
    intentDigest: "a".repeat(64),
    decidedArtifactId: "artifact-1",
    createdAt: new Date("2026-07-25T00:00:00.000Z"),
    ...overrides,
  };
}

function fakeScheduler(
  candidate: ReadyTaskCandidate | null,
): TaskSchedulerRepository {
  return {
    async listReadyCandidatesOrdered() {
      return candidate ? [candidate] : [];
    },
    async dependsOnTaskIds() {
      return [];
    },
    async getTaskStatus() {
      return "completed";
    },
    async claimTaskToRunning() {
      return candidate;
    },
  };
}

function fakeWorkspacesRepo(): WorkspacesRepository & {
  inserted: WorkspaceRecord[];
} {
  const inserted: WorkspaceRecord[] = [];
  return {
    inserted,
    async insert(_exec, record) {
      inserted.push(record);
    },
    async getById() {
      return null;
    },
    async getByTaskId() {
      return null;
    },
    async transitionStatus() {
      return null;
    },
  };
}

describe("startTaskDelivery", () => {
  let projectRepoPath: string;

  beforeEach(async () => {
    projectRepoPath = await fs.mkdtemp(
      path.join(os.tmpdir(), "svp-pkg300-start-delivery-"),
    );
    await git(projectRepoPath, ["init", "-q"]);
    await git(projectRepoPath, ["config", "user.email", "test@example.com"]);
    await git(projectRepoPath, ["config", "user.name", "Test"]);
    await fs.writeFile(path.join(projectRepoPath, "README.md"), "hi\n", "utf8");
    await git(projectRepoPath, ["add", "."]);
    await git(projectRepoPath, ["commit", "-q", "-m", "initial"]);
  });

  afterEach(async () => {
    await fs.rm(projectRepoPath, { recursive: true, force: true });
  });

  it("AC8: starts a delivery automatically when no delivery is active and a ready task exists", async () => {
    const candidate = fakeCandidate();
    const workspaces = fakeWorkspacesRepo();
    const gitPort: GitWorkspacePort = {
      async provision(input) {
        return {
          relativeRef: resolveWorkspaceRelativeRef(
            input.taskId,
            input.attemptId,
          ),
          baseSha: input.baseSha,
          absolutePath: path.join(
            input.projectRepoPath,
            input.taskId,
            input.attemptId,
          ),
        };
      },
      async getStatus() {
        return { exists: true, currentSha: null };
      },
      async preserve() {
        return { removed: false, detail: "n/a", at: new Date().toISOString() };
      },
      async cleanup() {
        return { removed: true, detail: "n/a", at: new Date().toISOString() };
      },
    };
    const createJob = vi
      .fn()
      .mockResolvedValue({ ok: true, job: { id: "job-1" } });
    const cancelJob = vi.fn();

    const result = await startTaskDelivery({
      scheduler: fakeScheduler(candidate),
      workspaces,
      gitWorkspacePort: gitPort,
      jobEngine: { createJob, cancelJob },
      activeDeliveries: { countActive: async () => 0 },
      projectRepoPath,
      config: { maxConcurrent: 1, maxAttempts: 3 },
    });

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.taskId).toBe("task-1");
      expect(result.relativeRef).toBe(
        ".worktrees/task-1/" + workspaces.inserted[0]!.attemptId,
      );
    }
    expect(createJob).toHaveBeenCalledOnce();
    expect(workspaces.inserted).toHaveLength(1);
    expect(workspaces.inserted[0]?.status).toBe("active");
  });

  it("AC1/AC8: does not start a second delivery when one is already active", async () => {
    const workspaces = fakeWorkspacesRepo();
    const createJob = vi.fn();
    const result = await startTaskDelivery({
      scheduler: fakeScheduler(fakeCandidate()),
      workspaces,
      gitWorkspacePort: {} as GitWorkspacePort,
      jobEngine: { createJob, cancelJob: vi.fn() },
      activeDeliveries: { countActive: async () => 1 },
      projectRepoPath,
      config: { maxConcurrent: 1, maxAttempts: 3 },
    });

    expect(result).toEqual({ ok: false, reason: "delivery-active" });
    expect(createJob).not.toHaveBeenCalled();
  });

  it("returns no-ready-task when there is nothing to claim", async () => {
    const result = await startTaskDelivery({
      scheduler: fakeScheduler(null),
      workspaces: fakeWorkspacesRepo(),
      gitWorkspacePort: {} as GitWorkspacePort,
      jobEngine: { createJob: vi.fn(), cancelJob: vi.fn() },
      activeDeliveries: { countActive: async () => 0 },
      projectRepoPath,
      config: { maxConcurrent: 1, maxAttempts: 3 },
    });
    expect(result).toEqual({ ok: false, reason: "no-ready-task" });
  });

  it("AC9: honors a maxConcurrent > 1 read from config, not a hardcoded literal", async () => {
    const result = await startTaskDelivery({
      scheduler: fakeScheduler(fakeCandidate()),
      workspaces: fakeWorkspacesRepo(),
      gitWorkspacePort: {} as GitWorkspacePort,
      jobEngine: {
        createJob: vi.fn().mockResolvedValue({ ok: false, reason: "no-steps" }),
        cancelJob: vi.fn(),
      },
      activeDeliveries: { countActive: async () => 1 },
      projectRepoPath,
      config: { maxConcurrent: 2, maxAttempts: 3 },
    });
    // With maxConcurrent=2 and 1 active, a new delivery IS allowed to
    // proceed to the claim/job-creation step (this test's fake job engine
    // then fails deterministically, proving config — not a hardcoded 1 —
    // gated the decision).
    expect(result).toEqual({
      ok: false,
      reason: "job-creation-failed",
      detail: "no-steps",
    });
  });

  it("cancels the job and reports failure when workspace provisioning throws", async () => {
    const cancelJob = vi.fn();
    const gitPort: GitWorkspacePort = {
      async provision() {
        throw new Error("git worktree add failed");
      },
      async getStatus() {
        return { exists: false, currentSha: null };
      },
      async preserve() {
        return { removed: false, detail: "n/a", at: new Date().toISOString() };
      },
      async cleanup() {
        return { removed: true, detail: "n/a", at: new Date().toISOString() };
      },
    };
    const result = await startTaskDelivery({
      scheduler: fakeScheduler(fakeCandidate()),
      workspaces: fakeWorkspacesRepo(),
      gitWorkspacePort: gitPort,
      jobEngine: {
        createJob: vi
          .fn()
          .mockResolvedValue({ ok: true, job: { id: "job-9" } }),
        cancelJob,
      },
      activeDeliveries: { countActive: async () => 0 },
      projectRepoPath,
      config: { maxConcurrent: 1, maxAttempts: 3 },
    });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.reason).toBe("workspace-provisioning-failed");
    }
    expect(cancelJob).toHaveBeenCalledWith("job-9");
  });
});
