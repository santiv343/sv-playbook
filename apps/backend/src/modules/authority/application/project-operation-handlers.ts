import {
  createProjectsService,
  type IntentVersionRecord,
  type ProjectRecord,
  type ProjectsExecutor,
  type ProjectsRepository,
  type ProjectSummaryRecord,
} from "../../projects/index.js";
import type { AmendIntentOperationInput } from "./initial-operations.js";
import type {
  OperationExecutionOutcome,
  OperationHandlers,
} from "./authority-service.js";

// Project operation handlers (PKG-100): the bridge from the authority
// registry/executor ports to the projects use cases. The amend handler runs
// the SAME projects service — with its mutation runner bound to the
// authority transaction — so the amend mutation, its IntentAmended event,
// the proposal decision and the confirmation receipt commit in ONE
// transaction. No amend logic is duplicated here (stop condition guard).

function toProjectView(project: ProjectRecord) {
  return {
    id: project.id,
    name: project.name,
    createdAt: project.createdAt.toISOString(),
    activeIntentVersion: project.activeIntentVersion,
  };
}

function toSummaryView(project: ProjectSummaryRecord) {
  return {
    ...toProjectView(project),
    activeIntentDigest: project.activeIntentDigest,
  };
}

function toIntentView(intent: IntentVersionRecord) {
  return {
    projectId: intent.projectId,
    version: intent.version,
    parentVersion: intent.parentVersion,
    authorSessionId: intent.authorSessionId,
    digest: intent.digest,
    reason: intent.reason,
    payload: intent.payload,
    createdAt: intent.createdAt.toISOString(),
  };
}

export interface ProjectOperationHandlersDeps {
  readonly repository: ProjectsRepository;
}

export function createProjectOperationHandlers(
  deps: ProjectOperationHandlersDeps,
): OperationHandlers {
  const { repository } = deps;

  return new Map([
    [
      "projects.list",
      {
        async execute(): Promise<OperationExecutionOutcome> {
          const projects = await repository.listProjects();
          return {
            ok: true,
            output: { projects: projects.map(toSummaryView) },
          };
        },
      },
    ],
    [
      "projects.resume",
      {
        async execute(ctx): Promise<OperationExecutionOutcome> {
          const { projectId } = ctx.input as { projectId: string };
          const project = await repository.findProject(projectId);
          if (!project) {
            return { ok: false, reason: "not-found" };
          }
          const intent = await repository.findActiveIntent(projectId);
          if (!intent) {
            return { ok: false, reason: "not-found" };
          }
          return {
            ok: true,
            output: {
              project: toProjectView(project),
              intent: toIntentView(intent),
            },
          };
        },
      },
    ],
    [
      "projects.intent.get",
      {
        async execute(ctx): Promise<OperationExecutionOutcome> {
          const { projectId } = ctx.input as { projectId: string };
          const intent = await repository.findActiveIntent(projectId);
          if (!intent) {
            return { ok: false, reason: "not-found" };
          }
          return { ok: true, output: { intent: toIntentView(intent) } };
        },
      },
    ],
    [
      "projects.intent.amend",
      {
        async execute(ctx): Promise<OperationExecutionOutcome> {
          const input = ctx.input as AmendIntentOperationInput;
          // The runner binds to the authority transaction: the amend
          // mutation and its event join the confirmation commit. Only a
          // human principal ever reaches this handler (the authority service
          // routes agents to proposals), so the session is always present.
          const service = createProjectsService({
            repository,
            runner: {
              run: async (event, mutate) => {
                const result = await mutate(ctx.exec as ProjectsExecutor);
                await ctx.emit(event);
                return result;
              },
            },
          });
          const amended = await service.amendIntent({
            projectId: input.projectId,
            expectedVersion: input.expectedVersion,
            payload: input.payload,
            reason: input.reason,
            authorSessionId: ctx.humanSessionId!,
          });
          if (!amended.ok && amended.reason === "not-found") {
            return { ok: false, reason: "not-found" };
          }
          if (!amended.ok) {
            return {
              ok: false,
              reason: "stale",
              currentVersion: amended.currentVersion,
              currentDigest: amended.currentDigest,
            };
          }
          return {
            ok: true,
            output: {
              previous: toIntentView(amended.previous),
              current: toIntentView(amended.current),
            },
          };
        },
        async readCurrentState(input) {
          const { projectId } = input as { projectId: string };
          const intent = await repository.findActiveIntent(projectId);
          return intent
            ? { version: intent.version, document: intent.payload }
            : null;
        },
      },
    ],
  ]);
}
