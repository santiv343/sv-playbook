import type {
  IntentVersionRecord,
  MutationAndEvent,
  MutationRunner,
  ProjectRecord,
  ProjectsRepository,
  ProjectSummaryRecord,
} from "./projects-service.js";

// In-memory adapters for the projects ports (PKG-021): fast unit tests of
// use-case semantics without Postgres. The runner records the events it
// would publish so tests can assert "no event on conflict"; the repository
// mirrors the CAS semantics of the Postgres adapter.

export function createInMemoryMutationRunner(): {
  runner: MutationRunner;
  events: MutationAndEvent[];
} {
  const events: MutationAndEvent[] = [];
  return {
    events,
    runner: {
      async run<T>(
        event: MutationAndEvent,
        mutate: (exec: unknown) => Promise<T>,
      ): Promise<T> {
        const result = await mutate(undefined);
        events.push(event);
        return result;
      },
    },
  };
}

export function createInMemoryProjectsRepository(): ProjectsRepository {
  const projects = new Map<string, ProjectRecord>();
  const intents = new Map<string, IntentVersionRecord[]>();

  return {
    async insertProjectWithInitialIntent(_exec, project, intent) {
      projects.set(project.id, project);
      intents.set(project.id, [intent]);
    },

    async listProjects(): Promise<ProjectSummaryRecord[]> {
      return [...projects.values()].map((project) => {
        const versions = intents.get(project.id) ?? [];
        const active = versions.find(
          (v) => v.version === project.activeIntentVersion,
        );
        return {
          id: project.id,
          name: project.name,
          createdAt: project.createdAt,
          activeIntentVersion: project.activeIntentVersion,
          activeIntentDigest: active?.digest ?? "",
        };
      });
    },

    async findProject(projectId) {
      return projects.get(projectId) ?? null;
    },

    async findActiveIntent(projectId) {
      const project = projects.get(projectId);
      if (!project) {
        return null;
      }
      const versions = intents.get(projectId) ?? [];
      return (
        versions.find((v) => v.version === project.activeIntentVersion) ?? null
      );
    },

    async activateIntentVersion(_exec, input) {
      const project = projects.get(input.projectId);
      if (!project || project.activeIntentVersion !== input.expectedVersion) {
        return false;
      }
      projects.set(input.projectId, {
        ...project,
        activeIntentVersion: input.newVersion,
      });
      return true;
    },

    async insertIntentVersion(_exec, intent) {
      const versions = intents.get(intent.projectId) ?? [];
      intents.set(intent.projectId, [...versions, intent]);
    },

    async listIntentVersions(projectId) {
      return [...(intents.get(projectId) ?? [])].sort(
        (a, b) => a.version - b.version,
      );
    },
  };
}
