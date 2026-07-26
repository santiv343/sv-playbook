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
