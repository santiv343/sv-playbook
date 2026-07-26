import { describe, expect, it } from "vitest";

import { TASK_EVENT_TYPES } from "@sv-playbook/contracts/tasks";

import {
  createTasksService,
  type MaterializationBundle,
  type TasksRepository,
} from "../application/tasks-service.js";

function createFakeRepository(): TasksRepository & {
  readonly byDecidedArtifact: Map<string, MaterializationBundle>;
  insertCalls: number;
} {
  const byDecidedArtifact = new Map<string, MaterializationBundle>();
  return {
    byDecidedArtifact,
    insertCalls: 0,
    async findByDecidedArtifact(_exec, decidedArtifactId) {
      return byDecidedArtifact.get(decidedArtifactId) ?? null;
    },
    async insertSprintAndTasks(_exec, bundle) {
      this.insertCalls += 1;
      byDecidedArtifact.set(bundle.sprint.decidedArtifactId, bundle);
    },
    async findLatestSprintForProject(projectId) {
      for (const bundle of byDecidedArtifact.values()) {
        if (bundle.sprint.projectId === projectId) return bundle;
      }
      return null;
    },
  };
}

const BASE_INPUT = {
  decidedArtifactId: "d1111111-1111-4111-8111-111111111111",
  projectId: "p1111111-1111-4111-8111-111111111111",
  intentVersion: 1,
  intentDigest: "a".repeat(64),
};

describe("materializeSprintAndTasks", () => {
  it("PKG-203-AC8: tasks with no deps are ready; tasks with deps are planned; positions follow array order", async () => {
    const repo = createFakeRepository();
    const service = createTasksService({ repository: repo });
    const events: string[] = [];

    const result = await service.materializeSprintAndTasks(
      {},
      async (e) => {
        events.push(e.eventType);
      },
      {
        ...BASE_INPUT,
        taskProposals: [
          { taskId: "t1", description: "First", dependsOn: [] },
          { taskId: "t2", description: "Second", dependsOn: ["t1"] },
        ],
      },
    );

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.alreadyMaterialized).toBe(false);
    expect(result.bundle.tasks).toHaveLength(2);
    const t1 = result.bundle.tasks.find((t) => t.proposalTaskId === "t1")!;
    const t2 = result.bundle.tasks.find((t) => t.proposalTaskId === "t2")!;
    expect(t1.status).toBe("ready");
    expect(t1.position).toBe(0);
    expect(t2.status).toBe("planned");
    expect(t2.position).toBe(1);
    expect(events).toContain(TASK_EVENT_TYPES.sprintMaterialized);
    expect(
      events.filter((e) => e === TASK_EVENT_TYPES.taskMaterialized),
    ).toHaveLength(2);
  });

  it("PKG-203-AC3/AC8: a second call with the SAME decided artifact returns the prior receipt, never inserts twice", async () => {
    const repo = createFakeRepository();
    const service = createTasksService({ repository: repo });

    const input = {
      ...BASE_INPUT,
      taskProposals: [{ taskId: "t1", description: "First", dependsOn: [] }],
    };

    const first = await service.materializeSprintAndTasks(
      {},
      async () => {},
      input,
    );
    const second = await service.materializeSprintAndTasks(
      {},
      async () => {},
      input,
    );

    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    if (!first.ok || !second.ok) return;
    expect(second.alreadyMaterialized).toBe(true);
    expect(second.sprintId).toBe(first.sprintId);
    expect(second.taskIds).toEqual(first.taskIds);
    expect(repo.insertCalls).toBe(1);
  });

  it("PKG-203-AC4: rejects a cyclic batch BEFORE any write", async () => {
    const repo = createFakeRepository();
    const service = createTasksService({ repository: repo });

    const result = await service.materializeSprintAndTasks({}, async () => {}, {
      ...BASE_INPUT,
      taskProposals: [
        { taskId: "t1", description: "a", dependsOn: ["t2"] },
        { taskId: "t2", description: "b", dependsOn: ["t1"] },
      ],
    });

    expect(result.ok).toBe(false);
    expect(repo.insertCalls).toBe(0);
    expect(repo.byDecidedArtifact.size).toBe(0);
  });

  it("PKG-203-AC8: rejects a batch with an unknown dependency BEFORE any write", async () => {
    const repo = createFakeRepository();
    const service = createTasksService({ repository: repo });

    const result = await service.materializeSprintAndTasks({}, async () => {}, {
      ...BASE_INPUT,
      taskProposals: [{ taskId: "t1", description: "a", dependsOn: ["ghost"] }],
    });

    expect(result.ok).toBe(false);
    expect(repo.insertCalls).toBe(0);
  });

  it("PKG-203-AC8: rejects duplicate taskIds BEFORE any write", async () => {
    const repo = createFakeRepository();
    const service = createTasksService({ repository: repo });

    const result = await service.materializeSprintAndTasks({}, async () => {}, {
      ...BASE_INPUT,
      taskProposals: [
        { taskId: "t1", description: "a", dependsOn: [] },
        { taskId: "t1", description: "b", dependsOn: [] },
      ],
    });

    expect(result.ok).toBe(false);
    expect(repo.insertCalls).toBe(0);
  });
});
