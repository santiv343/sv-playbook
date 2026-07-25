import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { ProjectListView } from "./ProjectListView.js";
import type { ProjectsViewModel } from "./projects-view-model.js";

// Component tests for the project list (PKG-021), server-rendered: each
// project shows its name, active version and digest; empty/unavailable are
// distinct states; the create form asks for name + intent goal.

const noop = () => {};

const SUMMARY = {
  id: "11111111-1111-4111-8111-111111111111",
  name: "sv-playbook",
  createdAt: "2026-07-25T12:00:00.000Z",
  activeIntentVersion: 3,
  activeIntentDigest: "c".repeat(64),
};

function render(view: ProjectsViewModel) {
  return renderToStaticMarkup(
    <ProjectListView
      view={view}
      pending={false}
      errorMessage={null}
      onCreate={noop}
      onSelect={noop}
    />,
  );
}

describe("ProjectListView", () => {
  it("renders each project with name, active version and digest", () => {
    const html = render({ kind: "ready", projects: [SUMMARY] });
    expect(html).toContain('data-projects-state="ready"');
    expect(html).toContain("sv-playbook");
    expect(html).toContain('data-project-version="3"');
    expect(html).toContain("c".repeat(64));
  });

  it("renders the empty state distinctly", () => {
    const html = render({ kind: "empty" });
    expect(html).toContain('data-projects-state="empty"');
  });

  it("renders loading, unavailable and unauthenticated distinctly", () => {
    expect(render({ kind: "loading" })).toContain(
      'data-projects-state="loading"',
    );
    expect(render({ kind: "unavailable" })).toContain(
      'data-projects-state="unavailable"',
    );
    const unauthenticated = render({ kind: "unauthenticated" });
    expect(unauthenticated).toContain('data-projects-state="unauthenticated"');
    expect(unauthenticated).not.toContain('data-projects-state="ready"');
  });

  it("always offers the create form with name and intent goal", () => {
    const html = render({ kind: "empty" });
    expect(html).toContain('data-project-create="true"');
    expect(html).toContain('name="name"');
    expect(html).toContain('name="goal"');
  });
});
