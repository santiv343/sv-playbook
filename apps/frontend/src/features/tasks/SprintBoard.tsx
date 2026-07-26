import type { SprintSummary, TaskSummary } from "./tasks-api.js";

export interface SprintBoardProps {
  readonly sprint: SprintSummary;
  readonly tasks: readonly TaskSummary[];
}

// Read-only sprint/task board (PKG-203). Tasks are shown in `position`
// order — the authoritative order the accepted plan assigned (contract
// §15) — with their status and dependencies. No reorder/drag here (out of
// scope for this package).
export function SprintBoard({ sprint, tasks }: SprintBoardProps) {
  const ordered = [...tasks].sort((a, b) => a.position - b.position);

  return (
    <div
      className="sprint-board"
      data-sprint-board
      data-sprint-id={sprint.id}
      data-sprint-status={sprint.status}
    >
      <h3>Sprint</h3>
      <ol data-task-list>
        {ordered.map((task) => (
          <li
            key={task.id}
            data-task-id={task.id}
            data-task-status={task.status}
            data-task-position={task.position}
          >
            <span data-task-title>{task.title}</span>
            <span data-task-objective>{task.objective}</span>
            {task.dependsOn.length > 0 && (
              <span data-task-depends-on={task.dependsOn.join(",")} />
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
