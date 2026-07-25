import { randomUUID } from "node:crypto";

import {
  PROJECT_EVENT_TYPES,
  type IntentPayload,
} from "@sv-playbook/contracts/projects";

import { digestIntentPayload } from "../domain/intent.js";

// Projects application service (PKG-021). Owns the use cases: create/list/
// resume project, get intent, amend intent (REQ-005, contract §8). Depends
// on the repository and mutation-runner ports only; Postgres, the event
// store and HTTP are adapters on either side.
//
// Invariants enforced here and at the storage layer:
// - intent versions are append-only (never updated, never deleted);
// - every version carries parent, human author, canonical payload digest and
//   reason;
// - activation is a CAS on expectedVersion — a stale expectation is a typed
//   conflict with the winning version, never a silent overwrite;
// - mutation and event commit or roll back together (PKG-022 helper).
//
// S0 note: the human calls amendIntent directly with their session. S1
// reuses THIS SAME use case behind HumanProposal; no parallel route exists.

export interface ProjectRecord {
  readonly id: string;
  readonly name: string;
  readonly createdAt: Date;
  readonly activeIntentVersion: number;
}

export interface IntentVersionRecord {
  readonly projectId: string;
  readonly version: number;
  readonly parentVersion: number | null;
  readonly authorSessionId: string;
  readonly digest: string;
  readonly reason: string;
  readonly payload: IntentPayload;
  readonly createdAt: Date;
}

export interface ProjectSummaryRecord {
  readonly id: string;
  readonly name: string;
  readonly createdAt: Date;
  readonly activeIntentVersion: number;
  readonly activeIntentDigest: string;
}

// Opaque at this layer: the Postgres adapter narrows it to its Kysely
// transaction; the in-memory adapter ignores it. Application code never
// interprets it (contract §3: no Kysely import in application).
export type ProjectsExecutor = unknown;

export interface ProjectsRepository {
  insertProjectWithInitialIntent(
    exec: ProjectsExecutor,
    project: ProjectRecord,
    intent: IntentVersionRecord,
  ): Promise<void>;

  listProjects(): Promise<ProjectSummaryRecord[]>;

  findProject(projectId: string): Promise<ProjectRecord | null>;

  findActiveIntent(projectId: string): Promise<IntentVersionRecord | null>;

  // The CAS: flip active_intent_version only if it still equals
  // expectedVersion. Returns false when the row moved (or is missing), so
  // exactly one concurrent amendment can win.
  activateIntentVersion(
    exec: ProjectsExecutor,
    input: {
      projectId: string;
      expectedVersion: number;
      newVersion: number;
    },
  ): Promise<boolean>;

  insertIntentVersion(
    exec: ProjectsExecutor,
    intent: IntentVersionRecord,
  ): Promise<void>;

  listIntentVersions(projectId: string): Promise<IntentVersionRecord[]>;
}

export interface MutationAndEvent {
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
}

// The mutation+event transaction boundary (PKG-022's withMutationAndEvent
// in production; an in-memory recorder in unit tests). Both the mutation and
// the event commit or neither does.
export interface MutationRunner {
  run<T>(
    event: MutationAndEvent,
    mutate: (exec: ProjectsExecutor) => Promise<T>,
  ): Promise<T>;
}

export const INITIAL_INTENT_REASON = "Project created";

export interface CreateProjectInput {
  readonly name: string;
  readonly intent: IntentPayload;
  readonly reason?: string | undefined;
  readonly authorSessionId: string;
}

export interface ProjectWithIntent {
  readonly project: ProjectRecord;
  readonly intent: IntentVersionRecord;
}

export interface AmendIntentInput {
  readonly projectId: string;
  readonly expectedVersion: number;
  readonly payload: IntentPayload;
  readonly reason: string;
  readonly authorSessionId: string;
}

export type AmendIntentResult =
  | {
      readonly ok: true;
      readonly previous: IntentVersionRecord;
      readonly current: IntentVersionRecord;
    }
  | { readonly ok: false; readonly reason: "not-found" }
  | {
      readonly ok: false;
      readonly reason: "conflict";
      readonly currentVersion: number;
      readonly currentDigest: string;
      readonly currentPayload: IntentPayload;
    };

// Internal control-flow signal: thrown inside the transaction when the CAS
// loses, so the appended intent row AND the IntentAmended event roll back
// with it. Caught at the boundary and converted to the typed conflict.
class IntentVersionConflictError extends Error {
  constructor() {
    super("intent version conflict");
    this.name = "IntentVersionConflictError";
  }
}

export interface ProjectsService {
  createProject(input: CreateProjectInput): Promise<ProjectWithIntent>;
  listProjects(): Promise<ProjectSummaryRecord[]>;
  resumeProject(projectId: string): Promise<ProjectWithIntent | null>;
  getIntent(projectId: string): Promise<IntentVersionRecord | null>;
  amendIntent(input: AmendIntentInput): Promise<AmendIntentResult>;
}

export interface ProjectsServiceDeps {
  readonly repository: ProjectsRepository;
  readonly runner: MutationRunner;
  readonly now?: () => Date;
  readonly createId?: () => string;
}

export function createProjectsService(
  deps: ProjectsServiceDeps,
): ProjectsService {
  const now = deps.now ?? (() => new Date());
  const createId = deps.createId ?? (() => randomUUID());
  const { repository, runner } = deps;

  return {
    async createProject(input) {
      const createdAt = now();
      const project: ProjectRecord = {
        id: createId(),
        name: input.name,
        createdAt,
        activeIntentVersion: 1,
      };
      const intent: IntentVersionRecord = {
        projectId: project.id,
        version: 1,
        parentVersion: null,
        authorSessionId: input.authorSessionId,
        digest: digestIntentPayload(input.intent),
        reason: input.reason ?? INITIAL_INTENT_REASON,
        payload: input.intent,
        createdAt,
      };
      return runner.run(
        {
          eventType: PROJECT_EVENT_TYPES.projectCreated,
          payload: {
            projectId: project.id,
            name: project.name,
            intentVersion: 1,
            digest: intent.digest,
          },
        },
        async (exec) => {
          await repository.insertProjectWithInitialIntent(
            exec,
            project,
            intent,
          );
          return { project, intent };
        },
      );
    },

    async listProjects() {
      return repository.listProjects();
    },

    async resumeProject(projectId) {
      const project = await repository.findProject(projectId);
      if (!project) {
        return null;
      }
      const intent = await repository.findActiveIntent(projectId);
      if (!intent) {
        return null;
      }
      return { project, intent };
    },

    async getIntent(projectId) {
      return repository.findActiveIntent(projectId);
    },

    async amendIntent(input) {
      const project = await repository.findProject(input.projectId);
      if (!project) {
        return { ok: false, reason: "not-found" };
      }
      const previous = await repository.findActiveIntent(input.projectId);
      if (!previous) {
        // A project without an active intent violates the contract §8
        // invariant; refuse honestly instead of improvising.
        return { ok: false, reason: "not-found" };
      }

      const current: IntentVersionRecord = {
        projectId: input.projectId,
        version: input.expectedVersion + 1,
        parentVersion: input.expectedVersion,
        authorSessionId: input.authorSessionId,
        digest: digestIntentPayload(input.payload),
        reason: input.reason,
        payload: input.payload,
        createdAt: now(),
      };

      try {
        const inserted = await runner.run(
          {
            eventType: PROJECT_EVENT_TYPES.intentAmended,
            payload: {
              projectId: input.projectId,
              version: current.version,
              parentVersion: current.parentVersion!,
              digest: current.digest,
              reason: current.reason,
            },
          },
          async (exec) => {
            // CAS first: the conditional UPDATE row-locks the project, so a
            // concurrent amendment blocks and then loses on re-evaluation.
            const won = await repository.activateIntentVersion(exec, {
              projectId: input.projectId,
              expectedVersion: input.expectedVersion,
              newVersion: current.version,
            });
            if (!won) {
              throw new IntentVersionConflictError();
            }
            await repository.insertIntentVersion(exec, current);
            return current;
          },
        );
        return { ok: true, previous, current: inserted };
      } catch (error) {
        if (!(error instanceof IntentVersionConflictError)) {
          throw error;
        }
      }

      const winner = await repository.findActiveIntent(input.projectId);
      if (!winner) {
        throw new Error("intent conflict but no active intent remains");
      }
      return {
        ok: false,
        reason: "conflict",
        currentVersion: winner.version,
        currentDigest: winner.digest,
        currentPayload: winner.payload,
      };
    },
  };
}
