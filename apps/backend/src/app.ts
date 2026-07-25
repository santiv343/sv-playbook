import type { FastifyInstance, FastifyBaseLogger } from "fastify";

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

// Composition root for the S0 slice (PKG-029): wires the integrated modules
// (identity PKG-020, projects PKG-021, event stream PKG-022, jobs PKG-101)
// onto the HTTP platform (PKG-010). main.ts resolves the environment and
// the database; tests inject fakes through the same deps. Only this file
// (and main.ts) registers feature plugins on the production app, and only
// this file starts the single worker loop (PKG-101-AC7).

// Auth wiring resolved from the environment by main.ts (contract §2: the
// bootstrap token is an environment secret reference — never argv, never
// the committed instance config file, never logged).
export interface AuthWiring {
  readonly bootstrapToken: string;
  readonly allowedOrigins: readonly string[];
  readonly secureCookies: boolean;
  readonly sessionTtlMs: number;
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
  readonly auth: AuthWiring;
}

export interface AuthorityModule {
  readonly service: AuthorityService;
  readonly registry: OperationRegistry;
}

// The real module wiring: Postgres repositories and services built from the
// integrated Database (no schema casts anywhere in the slice). The job
// engine registers exactly the effects this deployment supports — v1 ships
// the deterministic system.noop-v1 demo effect (PKG-101).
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
  const authority: AuthorityModule = {
    service: createAuthorityService({
      repository: createPostgresAuthorityRepository(database),
      runner: createPostgresAuthorityRunner(database),
      registry,
      handlers: createProjectOperationHandlers({
        repository: projectsRepository,
      }),
    }),
    registry,
  };
  const effectRegistry = createEffectRegistry();
  effectRegistry.register(createNoopEffect());
  const jobs = createJobEngine({
    repository: createPostgresJobsRepository(database),
    runner: createPostgresJobsMutationRunner(database),
    registry: effectRegistry,
  });
  return { database, identity, projects, authority, jobs, auth };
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
// capabilities arrive with PKG-104; S0 authorizes human sessions only, so
// the authorization header is intentionally not interpreted.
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
