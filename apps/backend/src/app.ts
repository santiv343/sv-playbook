import type { FastifyInstance, FastifyBaseLogger } from "fastify";

import {
  createAgentTurnEffect,
  OpenCodeAgentExecutionPort,
  ScriptedAgentExecutionPort,
} from "./modules/agent-execution/index.js";
import {
  createArtifactsService,
  createPostgresArtifactsRepository,
  planningPlugin,
  type ArtifactsService,
} from "./modules/artifacts/index.js";
import {
  createAuthorityPlugin,
  createAuthorityService,
  createInitialOperationDefinitions,
  createOperationRegistry,
  createPostgresAuthorityRepository,
  createPostgresAuthorityRunner,
  createProjectOperationHandlers,
  type AuthorityService,
  type OperationHandlers,
  type OperationRegistry,
} from "./modules/authority/index.js";
import {
  createConversationsPlugin,
  createConversationsService,
  createPostgresConversationsRepository,
  createPostgresMutationRunner as createConversationsPostgresMutationRunner,
  type ConversationsService,
} from "./modules/conversations/index.js";
import {
  createHumanInterfaceService,
  type HumanInterfaceService,
} from "./modules/human-interface/index.js";
import {
  createAuthPlugin,
  createIdentityService,
  createPostgresIdentityRepository,
  readSessionTokenFromCookieHeader,
  type IdentityService,
} from "./modules/identity/index.js";
import {
  createEffectRegistry,
  createJobEngine,
  createJobsPlugin,
  createNoopEffect,
  createPostgresJobsMutationRunner,
  createPostgresJobsRepository,
  type JobEngine,
} from "./modules/jobs/index.js";
import {
  createCapabilityService,
  createMcpPlugin,
} from "./modules/mcp/index.js";
import type { CapabilityService } from "./modules/mcp/index.js";
import {
  createDecisionHandlers,
  createDecisionOperationDefinitions,
  createDecisionPlugin,
  createPlanningTriggerPlugin,
} from "./modules/planning/decision/index.js";
import {
  createPlannerService,
  createRequestPlanningDefinition,
  createRequestPlanningHandler,
  type PlannerService,
} from "./modules/planning/planner/index.js";
import {
  createRefuterOperationDefinition,
  createRequestRefutationHandler,
  createStartRefutationDefinition,
  createStartRefutationHandler,
  REFUTER_OPERATION_IDS,
  START_REFUTATION_OPERATION_ID,
} from "./modules/planning/refuter/index.js";
import {
  createPostgresMutationRunner,
  createPostgresProjectsRepository,
  createProjectsPlugin,
  createProjectsService,
  type ProjectsService,
} from "./modules/projects/index.js";
import {
  createPostgresTasksRepository,
  createTasksPlugin,
  createTasksService,
  type TasksService,
} from "./modules/tasks/index.js";
import type { Environment } from "./platform/config/environment.js";
import type { InstanceConfigResult } from "./platform/config/instance.js";
import type { HumanSessionAuthorizer as EventStreamAuthorizer } from "./platform/events/authorizer.js";
import { registerEventStreamRoutes } from "./platform/events/event-stream-plugin.js";
import {
  buildHttpServer,
  type ReadinessProbes,
} from "./platform/http/server.js";
import type { Database } from "./platform/postgres/connection.js";
import { createWorkerLoop } from "./platform/worker/worker-loop.js";

// Composition root for the S1 slice (PKG-109): wires the integrated modules
// (identity PKG-020, projects PKG-021, event stream PKG-022, jobs PKG-101,
// authority PKG-100, conversations PKG-102, agent-turn PKG-103, MCP PKG-104)
// onto the HTTP platform (PKG-010). main.ts resolves the environment and the
// database; tests inject fakes through the same deps. Only this file (and
// main.ts) registers feature plugins on the production app, and only this
// file starts the single worker loop (PKG-101-AC7).

// Auth wiring resolved from the environment by main.ts (contract §2: the
// bootstrap token is an environment secret reference — never argv, never
// the committed instance config file, never logged).
export interface AuthWiring {
  readonly bootstrapToken: string;
  readonly allowedOrigins: readonly string[];
  readonly secureCookies: boolean;
  readonly sessionTtlMs: number;
  readonly mcpSigningKey: string;
  // Test knob: delay between bootstrap-provisioning attempts while Postgres
  // or migrations lag. Production default below.
  readonly provisionRetryMs?: number;
}

export interface AppModules {
  readonly database: Database;
  readonly identity: IdentityService;
  readonly projects: ProjectsService;
  // PKG-100: the operation registry + authority service (grants, human
  // proposals). One module object so the plugin and future MCP wiring share
  // the SAME registry instance.
  readonly authority: AuthorityModule;
  readonly jobs: JobEngine;
  // PKG-102: conversations service — shared between the HTTP plugin and the
  // human-interface orchestrator.
  readonly conversations: ConversationsService;
  // PKG-104: capability service for minting signed MCP bearer tokens.
  readonly mcpCapabilities: CapabilityService;
  // PKG-109: human-interface orchestrator.
  readonly humanInterface: HumanInterfaceService;
  // S2 (PKG-209): artifacts (PKG-200), planner (PKG-201), tasks/sprints
  // (PKG-203). The refuter (PKG-202) and decision (PKG-203) modules are
  // wired directly into the authority handlers/registry below — they have
  // no independent service object other modules need to hold.
  readonly artifacts: ArtifactsService;
  readonly planner: PlannerService;
  readonly tasks: TasksService;
  readonly auth: AuthWiring;
}

export interface AuthorityModule {
  readonly service: AuthorityService;
  readonly registry: OperationRegistry;
}

// The real module wiring: Postgres repositories and services built from the
// integrated Database (no schema casts anywhere in the slice). The job
// engine registers exactly the effects this deployment supports — v1 ships
// the deterministic system.noop-v1 demo effect (PKG-101) and the
// agent-turn-v1 effect (PKG-103) wired to OpenCode.
export function buildAppModules(
  database: Database,
  auth: AuthWiring,
): AppModules {
  const identity = createIdentityService({
    repository: createPostgresIdentityRepository(database),
    now: () => new Date(),
    sessionTtlMs: auth.sessionTtlMs,
  });
  const projectsRepository = createPostgresProjectsRepository(database);
  const projects = createProjectsService({
    repository: projectsRepository,
    runner: createPostgresMutationRunner(database),
  });

  // S2 (PKG-209): artifacts (PKG-200) and tasks (PKG-203) services, built
  // directly from the integrated Database — no schema casts, same
  // convention as every other module here.
  const artifacts = createArtifactsService({
    repository: createPostgresArtifactsRepository(
      database as unknown as Parameters<
        typeof createPostgresArtifactsRepository
      >[0],
    ),
  });
  const tasks = createTasksService({
    repository: createPostgresTasksRepository(
      database as unknown as Parameters<
        typeof createPostgresTasksRepository
      >[0],
    ),
  });

  const intentProvider = async (projectId: string) => {
    const intent = await projectsRepository.findActiveIntent(projectId);
    return intent
      ? {
          version: intent.version,
          digest: intent.digest,
          payload: intent.payload,
        }
      : null;
  };
  const projectNameProvider = async (projectId: string) => {
    const project = await projectsRepository.findProject(projectId);
    return project?.name ?? null;
  };

  // PKG-104: MCP capability service uses the deployment signing key.
  const signingKey = new TextEncoder().encode(auth.mcpSigningKey);
  const mcpCapabilities = createCapabilityService(signingKey);

  // The authority service does not exist yet at this point (its handlers
  // map is built from handlers that in turn need to call INTO it — e.g. the
  // refuter-turn trigger mints a delegation grant, and the E2E fixture's
  // scripted agent port below submits a refutation on the refuter's
  // behalf). A forwarding box closes the cycle: every consumer below only
  // calls these methods at REQUEST time, long after `authorityService` is
  // assigned further down.
  const authorityBox: { current?: AuthorityService } = {};
  const authorityForward: AuthorityService = new Proxy({} as AuthorityService, {
    get(_target, prop) {
      return (authorityBox.current as unknown as Record<string, unknown>)[
        prop as string
      ];
    },
  });

  // Job engine + effect registry moved ahead of planner/refuter wiring: both
  // need a real JobEngine reference at construction time (no forwarding box
  // needed here, unlike authorityService above, since nothing upstream of
  // the job engine needs to call back INTO planner/refuter).
  const effectRegistry = createEffectRegistry();
  effectRegistry.register(createNoopEffect());
  // PKG-103: agent-turn-v1 effect wired to the real OpenCode adapter by
  // default. PKG-209's S2 Playwright E2E fixture needs deterministic
  // planner/refuter output (stop condition: never assert on live model
  // wording) — SVP_FAKE_AGENT_EXECUTION=1 swaps in the scripted port
  // instead. Production never sets this flag.
  const agentExecutionPort =
    process.env.SVP_FAKE_AGENT_EXECUTION === "1"
      ? new ScriptedAgentExecutionPort({
          authorityService: authorityForward,
          capabilityService: mcpCapabilities,
        })
      : new OpenCodeAgentExecutionPort({
          opencodeBinary: process.env.OPENCODE_BINARY_PATH ?? "opencode",
        });
  effectRegistry.register(createAgentTurnEffect(agentExecutionPort));

  const jobs = createJobEngine({
    repository: createPostgresJobsRepository(database),
    runner: createPostgresJobsMutationRunner(database),
    registry: effectRegistry,
  });

  const planner = createPlannerService({
    jobs,
    artifacts,
    authority: authorityForward,
    projectNameProvider,
    intentProvider,
  });

  const registry = createOperationRegistry([
    ...createInitialOperationDefinitions(),
    createRequestPlanningDefinition(),
    createRefuterOperationDefinition(),
    createStartRefutationDefinition(),
    ...createDecisionOperationDefinitions(),
  ]);

  const handlers: OperationHandlers = new Map([
    ...createProjectOperationHandlers({ repository: projectsRepository }),
    ["planning.request-planning", createRequestPlanningHandler(planner)],
    [
      REFUTER_OPERATION_IDS.requestRefutation,
      createRequestRefutationHandler({ artifactsService: artifacts }),
    ],
    [
      START_REFUTATION_OPERATION_ID,
      createStartRefutationHandler({
        artifacts,
        authority: authorityForward,
        jobs,
        capabilityService: mcpCapabilities,
        intentProvider,
      }),
    ],
    ...createDecisionHandlers({
      projectsRepository: {
        findActiveIntent: (projectId) =>
          intentProvider(projectId).then((intent) =>
            intent ? { version: intent.version, digest: intent.digest } : null,
          ),
      },
      artifactsServiceForExec: (exec) =>
        createArtifactsService({
          repository: createPostgresArtifactsRepository(
            exec as Parameters<typeof createPostgresArtifactsRepository>[0],
          ),
        }),
      tasksServiceForExec: (exec) =>
        createTasksService({
          repository: createPostgresTasksRepository(
            exec as Parameters<typeof createPostgresTasksRepository>[0],
          ),
        }),
    }),
  ]);

  const authorityService = createAuthorityService({
    repository: createPostgresAuthorityRepository(database),
    runner: createPostgresAuthorityRunner(database),
    registry,
    handlers,
  });
  authorityBox.current = authorityService;
  const authority: AuthorityModule = {
    service: authorityService,
    registry,
  };

  const conversationsRepo = createPostgresConversationsRepository(database);
  const conversations = createConversationsService({
    repository: conversationsRepo,
    runner: createConversationsPostgresMutationRunner(database),
  });

  const humanInterface = createHumanInterfaceService({
    conversations,
    jobs,
    authority: authorityService,
    capabilityService: mcpCapabilities,
    projects,
  });

  return {
    database,
    identity,
    projects,
    authority,
    jobs,
    conversations,
    mcpCapabilities,
    humanInterface,
    artifacts,
    planner,
    tasks,
    auth,
  };
}

export interface AppDeps {
  environment: Environment;
  configResult: InstanceConfigResult;
  probes: ReadinessProbes;
  onShutdown: Array<() => Promise<void>>;
  modules: AppModules;
}

export interface BuiltApp {
  app: FastifyInstance;
  shutdown(): Promise<void>;
}

interface WorkerHandle {
  stop(): void;
}

const DEFAULT_PROVISION_RETRY_MS = 2000;

// Provisions the configured bootstrap token (hashed) into Postgres and
// retries while the database or migrations lag, so a degraded start
// self-heals instead of dead-ending (PRINCIPLE-010). The token value is
// never logged — only the lifecycle status. Returns a stop handle; the
// loop also stops on its own once provisioning succeeds.
function startBootstrapProvisioning(
  identity: IdentityService,
  auth: AuthWiring,
  log: FastifyBaseLogger,
): WorkerHandle {
  const retryMs = auth.provisionRetryMs ?? DEFAULT_PROVISION_RETRY_MS;
  let stopped = false;
  let timer: NodeJS.Timeout | undefined;

  async function attempt(): Promise<void> {
    if (stopped) return;
    try {
      const result = await identity.provisionBootstrapToken(
        auth.bootstrapToken,
      );
      if (result.ok) {
        log.info({ status: result.status }, "bootstrap credential ready");
        stopped = true;
        return;
      }
      log.error(
        { reason: result.reason },
        "bootstrap token rejected; fix SVP_BOOTSTRAP_TOKEN and restart",
      );
      // A weak configured token can never succeed: stop retrying, the
      // recovery action is a new token + restart, not a hot loop.
      stopped = true;
      return;
    } catch (error) {
      // Postgres down or migrations pending: readiness is already degraded;
      // retry until the store catches up.
      log.warn({ err: error }, "bootstrap provisioning deferred; retrying");
    }
    if (!stopped) {
      timer = setTimeout(() => void attempt(), retryMs);
      timer.unref();
    }
  }

  void attempt();
  return {
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
    },
  };
}

// Adapter from the event-stream authorizer port (raw headers in, typed
// decision out) to the real PKG-020 session service. Agent bearer
// capabilities arrive through the MCP plugin; this authorizer validates
// human sessions only.
function createEventStreamAuthorizer(
  identity: IdentityService,
): EventStreamAuthorizer {
  return {
    async authorizeSession(credentials) {
      const authorized = await identity.authorizeSessionToken(
        readSessionTokenFromCookieHeader(credentials.cookieHeader),
      );
      return authorized.ok
        ? { authorized: true, sessionId: authorized.session.id }
        : { authorized: false };
    },
  };
}

// AC5 restart boundary 1 recovery sweep (PKG-209). `listJobs` has no
// kind/status filter at v1 scale (tier budget: this deployment's job
// volume does not warrant one yet); filtering client-side is acceptable
// here since this runs once per process start, not per tick.
async function recoverSucceededPlanningJobs(
  jobs: JobEngine,
  planner: PlannerService,
): Promise<void> {
  const recent = await jobs.listJobs(500);
  const pending = recent.filter(
    (job) => job.kind === "planning-turn" && job.status === "succeeded",
  );
  for (const job of pending) {
    await planner.handlePlannerResult(job.id);
  }
}

export async function buildApp(deps: AppDeps): Promise<BuiltApp> {
  const app = await buildHttpServer({
    environment: deps.environment,
    configResult: deps.configResult,
    probes: deps.probes,
    sessionAuthorizer: deps.modules.identity,
  });

  await app.register(
    createAuthPlugin({
      service: deps.modules.identity,
      allowedOrigins: deps.modules.auth.allowedOrigins,
      secureCookies: deps.modules.auth.secureCookies,
    }),
  );
  await app.register(
    createProjectsPlugin({
      service: deps.modules.projects,
      authorizer: deps.modules.identity,
      allowedOrigins: deps.modules.auth.allowedOrigins,
    }),
  );
  await app.register(
    createAuthorityPlugin({
      service: deps.modules.authority.service,
      registry: deps.modules.authority.registry,
      authorizer: deps.modules.identity,
      allowedOrigins: deps.modules.auth.allowedOrigins,
    }),
  );
  await app.register(
    createJobsPlugin({
      engine: deps.modules.jobs,
      authorizer: deps.modules.identity,
    }),
  );
  // PKG-102: conversations HTTP routes.
  await app.register(
    createConversationsPlugin({
      service: deps.modules.conversations,
      authorizer: deps.modules.identity,
      allowedOrigins: deps.modules.auth.allowedOrigins,
    }),
  );
  // S2 (PKG-209): planning read routes (PKG-200), human decision routes
  // (PKG-203), sprint/task board read route (PKG-203).
  await app.register(planningPlugin, {
    artifactsService: deps.modules.artifacts,
  });
  await app.register(
    createDecisionPlugin({
      authority: deps.modules.authority.service,
      authorizer: deps.modules.identity,
      allowedOrigins: deps.modules.auth.allowedOrigins,
    }),
  );
  await app.register(
    createPlanningTriggerPlugin({
      authority: deps.modules.authority.service,
      authorizer: deps.modules.identity,
      allowedOrigins: deps.modules.auth.allowedOrigins,
    }),
  );
  await app.register(
    createTasksPlugin({
      service: deps.modules.tasks,
      authorizer: deps.modules.identity,
    }),
  );
  // PKG-104: MCP Streamable HTTP at /mcp (contract §11).
  await app.register(
    createMcpPlugin({
      registry: deps.modules.authority.registry,
      authorityService: deps.modules.authority.service,
      capabilityService: deps.modules.mcpCapabilities,
    }),
  );
  registerEventStreamRoutes(app, {
    db: deps.modules.database,
    authorizer: createEventStreamAuthorizer(deps.modules.identity),
  });

  const provisioning = startBootstrapProvisioning(
    deps.modules.identity,
    deps.modules.auth,
    app.log,
  );
  // The single Postgres worker loop (contract §12). It starts with the app
  // and stops inside the same graceful-shutdown invariant as HTTP and the
  // DB pool. S2 (PKG-209): a step-outcome observer turns a succeeded
  // planning-turn job into the `planned` artifact — system-only, idempotent
  // (planner-service's own listByProject check), so a restart replaying the
  // SAME job never duplicates it (AC5). This is the ONLY consumer of
  // `handlePlannerResult`; PKG-201's receipt flagged this exact wiring as
  // PKG-209's job.
  const worker = createWorkerLoop({
    engine: deps.modules.jobs,
    onStepOutcome: async (claimed, outcome) => {
      if (outcome.outcome !== "succeeded") return;
      if (claimed.job.kind !== "planning-turn") return;
      await deps.modules.planner.handlePlannerResult(claimed.job.id);
    },
  });
  // AC5 restart boundary 1 ("after planner completion, before artifact
  // creation"): a process that crashes between a planning-turn job
  // reaching `succeeded` and the onStepOutcome hook above running would,
  // on a plain restart, never see that job again — claiming the next
  // step only ever returns non-terminal steps, so nothing would
  // re-trigger handlePlannerResult. This one-time startup sweep closes
  // that gap:
  // `handlePlannerResult` is itself idempotent (producerAttemptId +
  // intentDigest match, PKG-201), so re-running it for an
  // already-consumed job is a safe no-op — this never risks a duplicate
  // artifact, it only guarantees a missed one gets created exactly once.
  try {
    await recoverSucceededPlanningJobs(deps.modules.jobs, deps.modules.planner);
  } catch (error) {
    // Degraded start (e.g. migrations still pending) must never dead-end
    // the app: readiness already reports the database state, and the next
    // successful worker/job-completion cycle keeps the system converging.
    // A skipped recovery sweep only delays consuming an already-succeeded
    // job — it never risks a duplicate (handlePlannerResult is idempotent).
    app.log.warn(
      { err: error },
      "S2 planning-completion recovery sweep skipped at startup",
    );
  }
  worker.start();

  let closed = false;
  async function shutdown(): Promise<void> {
    if (closed) return;
    closed = true;
    provisioning.stop();
    await worker.stop();
    await app.close();
    for (const hook of deps.onShutdown) {
      await hook();
    }
  }

  return { app, shutdown };
}
