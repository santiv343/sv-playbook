import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { ProjectListView } from "./ProjectListView.js";
import { createProject, fetchProjects } from "./projects-api.js";
import { deriveProjectsView } from "./projects-view-model.js";

// Projects list page (PKG-021). PKG-029 wires the route and hands
// onSelectProject (navigation); this page owns list data and creation.

export const PROJECTS_QUERY_KEY = ["projects", "list"] as const;

export interface ProjectsPageProps {
  readonly onSelectProject: (projectId: string) => void;
}

export function ProjectsPage({ onSelectProject }: ProjectsPageProps) {
  const queryClient = useQueryClient();
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const projects = useQuery({
    queryKey: PROJECTS_QUERY_KEY,
    queryFn: fetchProjects,
    retry: false,
  });

  const create = useMutation({
    mutationFn: createProject,
    onSuccess: (result) => {
      if (result.ok) {
        setErrorMessage(null);
        void queryClient.invalidateQueries({ queryKey: PROJECTS_QUERY_KEY });
      } else {
        setErrorMessage(
          result.reason === "unauthenticated"
            ? "A human session is required to create a project."
            : "Could not create the project.",
        );
      }
    },
  });

  const view = deriveProjectsView({
    status: projects.status,
    data: projects.data,
  });

  return (
    <ProjectListView
      view={view}
      pending={create.isPending}
      errorMessage={errorMessage}
      onCreate={(input) =>
        create.mutate({
          name: input.name,
          intent: {
            goal: input.goal,
            ...(input.context.trim().length > 0
              ? { context: input.context }
              : {}),
          },
        })
      }
      onSelect={onSelectProject}
    />
  );
}
