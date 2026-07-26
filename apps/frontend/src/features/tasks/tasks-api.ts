// Types the sprint/task board reads (PKG-203). Read-only listing for this
// package — no drag-reorder (later package, per the plan-decision-tasks
// spec's own scope note).

export interface SprintSummary {
  readonly id: string;
  readonly status: string;
  readonly decidedArtifactId: string;
}

export interface TaskSummary {
  readonly id: string;
  readonly sprintId: string;
  readonly title: string;
  readonly objective: string;
  readonly status: string;
  readonly position: number;
  readonly dependsOn: readonly string[];
}

export interface SprintBoardResponse {
  readonly sprint: SprintSummary;
  readonly tasks: readonly TaskSummary[];
}

// S2 (PKG-209): reads the sprint-board read endpoint the tasks module's HTTP
// plugin exposes. Returns null when no sprint has been materialized yet
// (404) rather than throwing — an unmaterialized project is a normal state,
// not an error.
export async function fetchSprintBoard(
  projectId: string,
): Promise<SprintBoardResponse | null> {
  const res = await fetch(`/api/projects/${projectId}/sprint-board`);
  if (res.status === 404) return null;
  if (!res.ok) {
    throw new Error(`Failed to fetch sprint board: ${res.status}`);
  }
  return res.json() as Promise<SprintBoardResponse>;
}
