import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SprintBoard } from "./SprintBoard.js";
import type { SprintSummary, TaskSummary } from "./tasks-api.js";

const SPRINT: SprintSummary = {
  id: "s1",
  status: "active",
  decidedArtifactId: "d1",
};

const TASKS: readonly TaskSummary[] = [
  {
    id: "task-2",
    sprintId: "s1",
    title: "t2",
    objective: "Second task",
    status: "planned",
    position: 1,
    dependsOn: ["task-1"],
  },
  {
    id: "task-1",
    sprintId: "s1",
    title: "t1",
    objective: "First task",
    status: "ready",
    position: 0,
    dependsOn: [],
  },
];

describe("PKG-203-AC8: sprint board renders tasks in authoritative position order", () => {
  it("renders tasks ordered by position, not by array order", () => {
    const html = renderToStaticMarkup(
      <SprintBoard sprint={SPRINT} tasks={TASKS} />,
    );
    const firstPos = html.indexOf('data-task-id="task-1"');
    const secondPos = html.indexOf('data-task-id="task-2"');
    expect(firstPos).toBeGreaterThanOrEqual(0);
    expect(secondPos).toBeGreaterThan(firstPos);
  });

  it("shows status distinctly for ready (no deps) vs planned (has deps)", () => {
    const html = renderToStaticMarkup(
      <SprintBoard sprint={SPRINT} tasks={TASKS} />,
    );
    expect(html).toContain('data-task-status="ready"');
    expect(html).toContain('data-task-status="planned"');
    expect(html).toContain('data-task-depends-on="task-1"');
  });
});
