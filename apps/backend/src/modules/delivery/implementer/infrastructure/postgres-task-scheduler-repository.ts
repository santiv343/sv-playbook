import type {
  ReadyTaskCandidate,
  TaskSchedulerRepository,
} from "../application/task-scheduler.js";
import type {
  DeliveryTasksDatabase,
  DeliveryTasksExecutor,
} from "./delivery-tasks-database.js";

function rowToCandidate(row: {
  id: string;
  sprint_id: string;
  title: string;
  objective: string;
  requirements: unknown;
  acceptance: string;
  write_scope: unknown;
  position: number;
  version: number;
  project_id: string;
  intent_version: number;
  intent_digest: string;
  decided_artifact_id: string;
  created_at: Date;
}): ReadyTaskCandidate {
  return {
    id: row.id,
    sprintId: row.sprint_id,
    title: row.title,
    objective: row.objective,
    requirements: (row.requirements as string[]) ?? [],
    acceptance: row.acceptance,
    writeScope: (row.write_scope as string[]) ?? [],
    position: row.position,
    version: row.version,
    projectId: row.project_id,
    intentVersion: row.intent_version,
    intentDigest: row.intent_digest,
    decidedArtifactId: row.decided_artifact_id,
    createdAt: row.created_at,
  };
}

export function createPostgresTaskSchedulerRepository(
  db: DeliveryTasksDatabase,
): TaskSchedulerRepository {
  return {
    async listReadyCandidatesOrdered(exec) {
      const executor = (exec as DeliveryTasksExecutor | undefined) ?? db;
      const rows = await executor
        .selectFrom("tasks")
        .selectAll()
        .where("status", "=", "ready")
        .orderBy("position", "asc")
        .orderBy("created_at", "asc")
        .orderBy("id", "asc")
        .execute();
      return rows.map(rowToCandidate);
    },

    async dependsOnTaskIds(exec, taskId) {
      const executor = (exec as DeliveryTasksExecutor | undefined) ?? db;
      const rows = await executor
        .selectFrom("task_dependencies")
        .select("depends_on_task_id")
        .where("task_id", "=", taskId)
        .execute();
      return rows.map((row) => row.depends_on_task_id);
    },

    async getTaskStatus(exec, taskId) {
      const executor = (exec as DeliveryTasksExecutor | undefined) ?? db;
      const row = await executor
        .selectFrom("tasks")
        .select("status")
        .where("id", "=", taskId)
        .executeTakeFirst();
      return row?.status ?? null;
    },

    async claimTaskToRunning(exec, taskId, expectedVersion) {
      const executor = (exec as DeliveryTasksExecutor | undefined) ?? db;
      const row = await executor
        .updateTable("tasks")
        .set({
          status: "running",
          version: (eb) => eb("version", "+", 1),
        })
        .where("id", "=", taskId)
        .where("version", "=", expectedVersion)
        .where("status", "=", "ready")
        .returningAll()
        .executeTakeFirst();
      return row ? rowToCandidate(row) : null;
    },
  };
}
