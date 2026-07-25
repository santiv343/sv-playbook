import type { FormEvent } from "react";

import type { ProjectsViewModel } from "./projects-view-model.js";

// Project list view (PKG-021). Presentational: ProjectsPage owns the data.
// Every project shows its name, active intent version and digest; empty,
// loading, unavailable and unauthenticated are distinct states (never
// rendered as data). The create form asks for the project name and the
// intent goal.

export interface ProjectListViewProps {
  readonly view: ProjectsViewModel;
  readonly pending: boolean;
  readonly errorMessage: string | null;
  readonly onCreate: (input: {
    name: string;
    goal: string;
    context: string;
  }) => void;
  readonly onSelect: (projectId: string) => void;
}

export function ProjectListView({
  view,
  pending,
  errorMessage,
  onCreate,
  onSelect,
}: ProjectListViewProps) {
  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onCreate({
      name: String(data.get("name") ?? ""),
      goal: String(data.get("goal") ?? ""),
      context: String(data.get("context") ?? ""),
    });
  }

  return (
    <section data-projects-state={view.kind}>
      <h1>Projects</h1>

      {view.kind === "loading" && <p>Loading projects…</p>}
      {view.kind === "unavailable" && (
        <p role="alert">The project list is unavailable right now.</p>
      )}
      {view.kind === "unauthenticated" && (
        <p role="alert">A human session is required to see projects.</p>
      )}
      {view.kind === "empty" && <p>No projects yet. Create the first one.</p>}
      {view.kind === "ready" && (
        <ul>
          {view.projects.map((project) => (
            <li key={project.id} data-project-item={project.id}>
              <button type="button" onClick={() => onSelect(project.id)}>
                {project.name}
              </button>{" "}
              active intent version{" "}
              <span data-project-version={project.activeIntentVersion}>
                {project.activeIntentVersion}
              </span>{" "}
              digest <code>{project.activeIntentDigest}</code>
            </li>
          ))}
        </ul>
      )}

      <form data-project-create="true" onSubmit={handleSubmit}>
        <h2>New project</h2>
        <label>
          Name
          <input name="name" required disabled={pending} />
        </label>
        <label>
          Intent goal
          <textarea name="goal" required disabled={pending} />
        </label>
        <label>
          Context (optional)
          <textarea name="context" disabled={pending} />
        </label>
        <button type="submit" disabled={pending}>
          Create project
        </button>
        {errorMessage && <p role="alert">{errorMessage}</p>}
      </form>
    </section>
  );
}
