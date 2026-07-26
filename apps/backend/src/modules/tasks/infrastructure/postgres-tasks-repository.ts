import type {
  MaterializedSprintRecord,
  MaterializedTaskRecord,
  TasksRepository,
} from "../application/tasks-service.js";
import type { TasksDatabase, TasksExecutor } from "./tasks-database.js";

// Postgres-backed tasks repository (PKG-203). insertSprintAndTasks writes
// sprint + tasks + task_dependencies in ONE call using the caller-provided
// executor — so a caller that is already inside the authority confirmation
// transaction (accept-plan-v1) passes that SAME transaction handle through,
// and the decided artifact + materialization commit or roll back together
// (AC3's "same transaction" requirement, no second ad-hoc write path).

function sprintRow(sprint: MaterializedSprintRecord) {
  return {
    id: sprint.id,
    project_id: sprint.projectId,
    decided_artifact_id: sprint.decidedArtifactId,
    status: sprint.status,
    intent_version: sprint.intentVersion,
    intent_digest: sprint.intentDigest,
    created_at: sprint.createdAt,
  };
}

function taskRowFromRecord(task: MaterializedTaskRecord) {
  return {
    id: task.id,
    sprint_id: task.sprintId,
    proposal_task_id: task.proposalTaskId,
    title: task.title,
    objective: task.objective,
    requirements: JSON.stringify(task.requirements),
    acceptance: task.acceptance,
    write_scope: JSON.stringify(task.writeScope),
    position: task.position,
    status: task.status,
    version: task.version,
    project_id: task.projectId,
    intent_version: task.intentVersion,
    intent_digest: task.intentDigest,
    decided_artifact_id: task.decidedArtifactId,
    created_at: task.createdAt,
  };
}

function rowToSprint(row: {
  id: string;
  project_id: string;
  decided_artifact_id: string;
  status: string;
  intent_version: number;
  intent_digest: string;
  created_at: Date;
}): MaterializedSprintRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    decidedArtifactId: row.decided_artifact_id,
    status: row.status,
    intentVersion: row.intent_version,
    intentDigest: row.intent_digest,
    createdAt: row.created_at,
  };
}

function rowToTask(
  row: {
    id: string;
    sprint_id: string;
    proposal_task_id: string;
    title: string;
    objective: string;
    requirements: unknown;
    acceptance: string;
    write_scope: unknown;
    position: number;
    status: string;
    version: number;
    project_id: string;
    intent_version: number;
    intent_digest: string;
    decided_artifact_id: string;
    created_at: Date;
  },
  dependsOnProposalTaskIds: readonly string[] = [],
): MaterializedTaskRecord {
  return {
    id: row.id,
    sprintId: row.sprint_id,
    proposalTaskId: row.proposal_task_id,
    // Dependency edges live in task_dependencies; findByDecidedArtifact only
    // needs to prove idempotency (same sprint/task ids), not reconstruct the
    // graph, so this is intentionally empty on read there. The board read
    // (findLatestSprintForProject) DOES reconstruct it (below).
    dependsOnProposalTaskIds,
    title: row.title,
    objective: row.objective,
    requirements: (row.requirements as string[]) ?? [],
    acceptance: row.acceptance,
    writeScope: (row.write_scope as string[]) ?? [],
    position: row.position,
    status: row.status as MaterializedTaskRecord["status"],
    version: row.version,
    projectId: row.project_id,
    intentVersion: row.intent_version,
    intentDigest: row.intent_digest,
    decidedArtifactId: row.decided_artifact_id,
    createdAt: row.created_at,
  };
}

export function createPostgresTasksRepository(
  db: TasksDatabase,
): TasksRepository {
  return {
    async findByDecidedArtifact(exec, decidedArtifactId) {
      const executor = (exec as TasksExecutor | undefined) ?? db;
      const sprintRowFound = await executor
        .selectFrom("sprints")
        .selectAll()
        .where("decided_artifact_id", "=", decidedArtifactId)
        .executeTakeFirst();
      if (!sprintRowFound) return null;
      const taskRows = await executor
        .selectFrom("tasks")
        .selectAll()
        .where("sprint_id", "=", sprintRowFound.id)
        .orderBy("position", "asc")
        .execute();
      return {
        sprint: rowToSprint(sprintRowFound),
        tasks: taskRows.map((row) => rowToTask(row)),
      };
    },

    async insertSprintAndTasks(exec, bundle) {
      const executor = (exec as TasksExecutor | undefined) ?? db;
      await executor
        .insertInto("sprints")
        .values(sprintRow(bundle.sprint))
        .execute();
      if (bundle.tasks.length > 0) {
        await executor
          .insertInto("tasks")
          .values(bundle.tasks.map(taskRowFromRecord))
          .execute();
      }
      const idByProposal = new Map(
        bundle.tasks.map((t) => [t.proposalTaskId, t.id]),
      );
      const dependencyRows: {
        task_id: string;
        depends_on_task_id: string;
        sprint_id: string;
      }[] = [];
      for (const task of bundle.tasks) {
        for (const depProposalId of task.dependsOnProposalTaskIds) {
          const dependsOnTaskId = idByProposal.get(depProposalId);
          if (!dependsOnTaskId) {
            // The dependency graph was already validated before this method
            // is called (AC4/AC8) — a missing mapping here is a programming
            // error, not a user input error.
            throw new Error(
              `dependency ${depProposalId} not found among materialized tasks`,
            );
          }
          dependencyRows.push({
            task_id: task.id,
            depends_on_task_id: dependsOnTaskId,
            sprint_id: bundle.sprint.id,
          });
        }
      }
      if (dependencyRows.length > 0) {
        await executor
          .insertInto("task_dependencies")
          .values(dependencyRows)
          .execute();
      }
    },

    async findLatestSprintForProject(projectId) {
      const sprintRowFound = await db
        .selectFrom("sprints")
        .selectAll()
        .where("project_id", "=", projectId)
        .orderBy("created_at", "desc")
        .executeTakeFirst();
      if (!sprintRowFound) return null;
      const taskRows = await db
        .selectFrom("tasks")
        .selectAll()
        .where("sprint_id", "=", sprintRowFound.id)
        .orderBy("position", "asc")
        .execute();
      const dependencyRows = await db
        .selectFrom("task_dependencies")
        .selectAll()
        .where("sprint_id", "=", sprintRowFound.id)
        .execute();
      const proposalIdByTaskId = new Map(
        taskRows.map((t) => [t.id, t.proposal_task_id]),
      );
      const dependsOnByTaskId = new Map<string, string[]>();
      for (const dep of dependencyRows) {
        const list = dependsOnByTaskId.get(dep.task_id) ?? [];
        const proposalId = proposalIdByTaskId.get(dep.depends_on_task_id);
        if (proposalId) list.push(proposalId);
        dependsOnByTaskId.set(dep.task_id, list);
      }
      return {
        sprint: rowToSprint(sprintRowFound),
        tasks: taskRows.map((row) =>
          rowToTask(row, dependsOnByTaskId.get(row.id) ?? []),
        ),
      };
    },
  };
}
