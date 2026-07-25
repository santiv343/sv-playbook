import type { FastifyInstance, FastifyBaseLogger } from "fastify";

import {
  createAgentTurnEffect,
  OpenCodeAgentExecutionPort,
} from "./modules/agent-execution/index.js";
import {
  createAuthorityPlugin,
  createAuthorityService,
  createInitialOperationDefinitions,
  createOperationRegistry,
  createPostgresAuthorityRepository,
  createPostgresAuthorityRunner,
  createProjectOperationHandlers,
  type AuthorityService,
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
  createPostgresMutationRunner,
  createPostgresProjectsRepository,
  createProjectsPlugin,
  createProjectsService,
  type ProjectsService,
} from "./modules/projects/index.js";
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
  const registry = createOperationRegistry(createInitialOperationDefinitions());
  const authorityService = createAuthorityService({
    repository: createPostgresAuthorityRepository(database),
    runner: createPostgresAuthorityRunner(database),
    registry,
    handlers: createProjectOperationHandlers({
      repository: projectsRepository,
    }),
  });
  const authority: AuthorityModule = {
    service: authorityService,
    registry,
  };

  const conversationsRepo = createPostgresConversationsRepository(database);
  const conversations = createConversationsService({
    repository: conversationsRepo,
    runner: createConversationsPostgresMutationRunner(database),
  });

  // Effect registry: Register all effects the deployment supports.
  const effectRegistry = createEffectRegistry();
  effectRegistry.register(createNoopEffect());
  // PKG-103: agent-turn-v1 effect wired to the real OpenCode adapter.
  // The binary is on PATH per environment; production deployments can set
  // OPENCODE_BINARY_PATH to override. The adapter uses a temp directory for
  // probe markers (AC4 crash recovery).
  const opencodeBinary = process.env.OPENCODE_BINARY_PATH ?? "opencode";
  const agentExecutionPort = new OpenCodeAgentExecutionPort({
    opencodeBinary,
  });
  effectRegistry.register(createAgentTurnEffect(agentExecutionPort));

  const jobs = createJobEngine({
    repository: createPostgresJobsRepository(database),
    runner: createPostgresJobsMutationRunner(database),
    registry: effectRegistry,
  });

  // PKG-104: MCP capability service uses the deployment signing key.
  const signingKey = new TextEncoder().encode(auth.mcpSigningKey);
  const mcpCapabilities = createCapabilityService(signingKey);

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
  // DB pool.
  const worker = createWorkerLoop({ engine: deps.modules.jobs });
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
