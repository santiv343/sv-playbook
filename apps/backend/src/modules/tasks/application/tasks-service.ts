import { randomUUID } from "node:crypto";

import {
  TASK_EVENT_TYPES,
  validateDependencyGraph,
  type MaterializationTaskProposal,
  type TaskStatus,
} from "@sv-playbook/contracts/tasks";

// Tasks application service (PKG-203). Owns ONE use case:
// materializeSprintAndTasks — system-only, idempotent keyed on the decided
// artifact id. AC3/AC8: a second call for the SAME decided artifact returns
// the prior receipt and never inserts twice. AC4: dependency validation runs
// BEFORE any write; no partial writes on rejection.

export interface MaterializedTaskRecord {
  readonly id: string;
  readonly sprintId: string;
  readonly proposalTaskId: string;
  readonly dependsOnProposalTaskIds: readonly string[];
  readonly title: string;
  readonly objective: string;
  readonly requirements: readonly string[];
  readonly acceptance: string;
  readonly writeScope: readonly string[];
  readonly position: number;
  readonly status: TaskStatus;
  readonly version: number;
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly decidedArtifactId: string;
  readonly createdAt: Date;
}

export interface MaterializedSprintRecord {
  readonly id: string;
  readonly projectId: string;
  readonly decidedArtifactId: string;
  readonly status: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly createdAt: Date;
}

export interface MaterializationBundle {
  readonly sprint: MaterializedSprintRecord;
  readonly tasks: readonly MaterializedTaskRecord[];
}

// Opaque at this layer, same convention as authority/projects: the Postgres
// adapter narrows it to a Kysely transaction handle; callers that already
// hold an authority transaction pass the SAME handle through (no second
// transaction, AC3's "same transaction" requirement).
export type TasksExecutorHandle = unknown;

export interface TasksRepository {
  findByDecidedArtifact(
    exec: TasksExecutorHandle,
    decidedArtifactId: string,
  ): Promise<MaterializationBundle | null>;
  insertSprintAndTasks(
    exec: TasksExecutorHandle,
    bundle: MaterializationBundle,
  ): Promise<void>;
  // S2 read (PKG-209): the board reads the most recently materialized
  // sprint for a project, with its tasks and their dependency edges. No
  // write path here — this is the SprintBoard's data source, read-only per
  // PKG-203's own scope note (no reorder/drag in v1).
  findLatestSprintForProject(
    projectId: string,
  ): Promise<MaterializationBundle | null>;
}

export interface MutationAndEvent {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

export interface MaterializeSprintAndTasksInput {
  readonly decidedArtifactId: string;
  readonly projectId: string;
  readonly intentVersion: number;
  readonly intentDigest: string;
  readonly taskProposals: readonly MaterializationTaskProposal[];
}

export type MaterializeSprintAndTasksResult =
  | {
      readonly ok: true;
      readonly alreadyMaterialized: boolean;
      readonly sprintId: string;
      readonly taskIds: readonly string[];
      readonly bundle: MaterializationBundle;
    }
  | {
      readonly ok: false;
      readonly reason: "invalid-dependency-graph";
      readonly errors: readonly string[];
    };

export interface TasksService {
  materializeSprintAndTasks(
    exec: TasksExecutorHandle,
    emit: (event: MutationAndEvent) => Promise<void>,
    input: MaterializeSprintAndTasksInput,
  ): Promise<MaterializeSprintAndTasksResult>;
  // S2 read (PKG-209): board data for a project's latest materialized sprint.
  getSprintBoard(projectId: string): Promise<MaterializationBundle | null>;
}

export interface TasksServiceDeps {
  readonly repository: TasksRepository;
  readonly now?: () => Date;
  readonly createId?: () => string;
}

export function createTasksService(deps: TasksServiceDeps): TasksService {
  const now = deps.now ?? (() => new Date());
  const createId = deps.createId ?? (() => randomUUID());
  const { repository } = deps;

  return {
    async materializeSprintAndTasks(exec, emit, input) {
      // AC3/AC8: idempotency check FIRST — same decided artifact never
      // inserts twice; returns the prior receipt.
      const existing = await repository.findByDecidedArtifact(
        exec,
        input.decidedArtifactId,
      );
      if (existing) {
        return {
          ok: true,
          alreadyMaterialized: true,
          sprintId: existing.sprint.id,
          taskIds: existing.tasks.map((t) => t.id),
          bundle: existing,
        };
      }

      // AC4/AC8: validate the WHOLE batch (unique taskId/position, known
      // dependsOn targets, acyclic) BEFORE any write.
      const graph = validateDependencyGraph(input.taskProposals);
      if (!graph.ok) {
        return {
          ok: false,
          reason: "invalid-dependency-graph",
          errors: graph.errors,
        };
      }

      const createdAt = now();
      const sprintId = createId();
      const proposalIdToTaskId = new Map<string, string>();
      for (const p of input.taskProposals) {
        proposalIdToTaskId.set(p.taskId, createId());
      }

      const tasks: MaterializedTaskRecord[] = input.taskProposals.map(
        (p, index) => {
          const status: TaskStatus =
            p.dependsOn.length === 0 ? "ready" : "planned";
          return {
            id: proposalIdToTaskId.get(p.taskId)!,
            sprintId,
            proposalTaskId: p.taskId,
            dependsOnProposalTaskIds: p.dependsOn,
            title: p.taskId,
            objective: p.description,
            requirements: [],
            acceptance: "",
            writeScope: [],
            position: index,
            status,
            version: 1,
            projectId: input.projectId,
            intentVersion: input.intentVersion,
            intentDigest: input.intentDigest,
            decidedArtifactId: input.decidedArtifactId,
            createdAt,
          };
        },
      );

      const bundle: MaterializationBundle = {
        sprint: {
          id: sprintId,
          projectId: input.projectId,
          decidedArtifactId: input.decidedArtifactId,
          status: "active",
          intentVersion: input.intentVersion,
          intentDigest: input.intentDigest,
          createdAt,
        },
        tasks,
      };

      await repository.insertSprintAndTasks(exec, bundle);

      await emit({
        eventType: TASK_EVENT_TYPES.sprintMaterialized,
        payload: {
          sprintId,
          projectId: input.projectId,
          decidedArtifactId: input.decidedArtifactId,
          taskCount: tasks.length,
        },
      });
      for (const task of tasks) {
        await emit({
          eventType: TASK_EVENT_TYPES.taskMaterialized,
          payload: {
            taskId: task.id,
            sprintId,
            proposalTaskId: task.proposalTaskId,
            position: task.position,
            status: task.status,
          },
        });
      }

      return {
        ok: true,
        alreadyMaterialized: false,
        sprintId,
        taskIds: tasks.map((t) => t.id),
        bundle,
      };
    },

    async getSprintBoard(projectId) {
      return repository.findLatestSprintForProject(projectId);
    },
  };
}
